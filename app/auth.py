import hashlib
import hmac
import secrets
from dataclasses import dataclass
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.security import APIKeyHeader

from app.pool import get_pool

LEGACY_USER = "legacy"
router = APIRouter(prefix="/auth", tags=["API keys"])
api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)


@dataclass(frozen=True)
class Principal:
    user_id: str
    key_hash: bytes | None = None

    @property
    def is_admin(self) -> bool:
        return self.user_id == LEGACY_USER


async def migrate_auth(conn) -> None:
    await conn.execute("""
        CREATE TABLE IF NOT EXISTS research_users (
            id UUID PRIMARY KEY,
            key_hash BYTEA,
            CHECK (key_hash IS NULL OR octet_length(key_hash) = 32)
        )
    """)


def _digest(user_id: UUID, token: str) -> bytes:
    # The random user ID salts the hash of the 256-bit random credential.
    return hashlib.sha256(user_id.bytes + token.encode("ascii")).digest()


def _new_key(user_id: UUID) -> tuple[str, bytes]:
    token = secrets.token_urlsafe(32)
    return f"srp_{user_id.hex}.{token}", _digest(user_id, token)


async def require_api_key(
    request: Request, key: Annotated[str | None, Depends(api_key_header)],
) -> Principal:
    if key and len(key) <= 512:
        admin_key = request.app.state.config.api_key
        if admin_key and hmac.compare_digest(key.encode(), admin_key.encode()):
            return Principal(LEGACY_USER)
        identifier, separator, token = key.partition(".")
        if separator and identifier.startswith("srp_") and len(identifier) == 36 and len(token) == 43 and token.isascii():
            try:
                user_id = UUID(hex=identifier[4:])
            except ValueError:
                pass
            else:
                digest = _digest(user_id, token)
                stored = await get_pool().fetchval("SELECT key_hash FROM research_users WHERE id = $1", user_id)
                if stored is not None and hmac.compare_digest(stored, digest):
                    return Principal(str(user_id), digest)
    raise HTTPException(status_code=401, detail="Invalid or missing API key.")


Authenticated = Annotated[Principal, Depends(require_api_key)]


async def require_admin(principal: Authenticated) -> Principal:
    if not principal.is_admin:
        raise HTTPException(status_code=403, detail="Administrator key required.")
    return principal


def _check_owner(user_id: UUID, principal: Principal) -> None:
    if not principal.is_admin and str(user_id) != principal.user_id:
        raise HTTPException(status_code=404, detail="User key not found.")


@router.post("/users", status_code=201, dependencies=[Depends(require_admin)])
async def create_key(response: Response):
    user_id = uuid4()
    key, digest = _new_key(user_id)
    await get_pool().execute("INSERT INTO research_users (id, key_hash) VALUES ($1, $2)", user_id, digest)
    response.headers["Cache-Control"] = "no-store"
    return {"user_id": str(user_id), "api_key": key}


@router.get("/me")
async def verify_key(principal: Authenticated):
    return {"user_id": principal.user_id}


@router.post("/users/{user_id}/rotate")
async def rotate_key(user_id: UUID, principal: Authenticated, response: Response):
    _check_owner(user_id, principal)
    key, digest = _new_key(user_id)
    updated = await get_pool().fetchval("""
        UPDATE research_users SET key_hash = $2
        WHERE id = $1 AND ($3::bytea IS NULL OR key_hash = $3)
        RETURNING id
    """, user_id, digest, principal.key_hash)
    if updated is None:
        raise HTTPException(status_code=404, detail="User key not found.")
    response.headers["Cache-Control"] = "no-store"
    return {"user_id": str(user_id), "api_key": key}


@router.post("/users/{user_id}/revoke", status_code=204, response_class=Response)
async def revoke_key(user_id: UUID, principal: Authenticated):
    _check_owner(user_id, principal)
    updated = await get_pool().fetchval("""
        UPDATE research_users SET key_hash = NULL
        WHERE id = $1 AND ($2::bytea IS NULL OR key_hash = $2)
        RETURNING id
    """, user_id, principal.key_hash)
    if updated is None:
        raise HTTPException(status_code=404, detail="User key not found.")
    return Response(status_code=204)
