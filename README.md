# Secure Research Platform

The Research workspace submits guardrailed research jobs, opens reports by job ID, and reuses recent session context. The Security console displays the latest PyRIT snapshot, review candidates, test results, and runner status. Each interface calls the API on its own service origin.

| Service | Web interface | API |
| --- | --- | --- |
| Research API (8000) | Research workspace at `/` | Swagger at `/docs` |
| PyRIT dashboard (8001) | Security console at `/` | Snapshot at `GET /api/console` |

## Build and run

Use Node.js 24 or later to build both React entry points. The existing container builds serve the appropriate entry point from FastAPI.

```sh
npm --prefix pyrit_dashboard/frontend ci
npm --prefix pyrit_dashboard/frontend run build
docker build -f app/Dockerfile -t secure-research-app .
docker build -f pyrit_dashboard/Dockerfile -t secure-research-pyrit .
```

The Research API needs the existing AWS Secrets Manager configuration (`research-agent/config`), Redis, PostgreSQL with pgvector, and access to TensorZero and Bedrock. With these dependencies configured, run `python -m uvicorn app.main:app --port 8000`. See the [PyRIT dashboard README](pyrit_dashboard/README.md) for the second service. The Research API redirects to `/docs` if the frontend build is absent.

For local web search, add `TAVILY_API_KEY` to the ignored root `.env` using `.env.example` as a template. The process environment takes precedence over the local file. Set `TF_VAR_tavily_api_key` and `TF_VAR_api_key` for Terraform-managed secrets. When editing the deployed `research-agent/config` secret directly, roll the Research ECS tasks after saving so startup reads the new values.

## Research API keys and usage

Research endpoints require an `X-API-Key`. The existing `API_KEY` in Secrets Manager is the administrator key. Use it to provision individual keys through `POST /auth/users`. The response contains the new `user_id` and the API key. `GET /auth/me` verifies a key and returns its user ID.

- The owner or administrator can use `POST /auth/users/{user_id}/rotate` to issue a replacement and invalidate the old key, or `POST /auth/users/{user_id}/revoke` to disable it. Rotation keeps the user's reports, sessions, and usage history. The administrator can rotate a revoked key to restore access.
- `POST /research` accepts an optional `language` code such as `tr` or `de`. The default is `en`. Completed results include Tavily sources and the claim review. The verification score is the fraction of reviewed claims supported by the retrieved excerpts.
- When both model routes are unavailable for writing, a completed result can contain source excerpts with `sources_only: true`. The response reports the actual language and the requested language. Verification outages are marked `unavailable`.
- `GET /usage` returns totals for the authenticated user. Add `?session_id=...` to limit the totals to one session. TensorZero inference requests carry user, session, job, and stage tags. Totals are based on the gateway response. `known_cost_usd` is a decimal string for reported USD costs or `null` when no cost is reported, with a separate count of inferences missing cost.
- Existing reports and unexpired sessions remain available with the administrator key. New research jobs use a separate Redis stream. Let the old worker finish its queued jobs before an image-only rollout.

For frontend development, run `npm --prefix pyrit_dashboard/frontend run dev`. Open `/research.html` for Research and `/` for the Security console. Vite proxies the corresponding API calls to the local ports in the table.

## Operator workflows

- **Research.** Enter a topic, choose an output format, and optionally reuse a session ID. The workspace tracks the returned job ID. Keep the ID to reopen the job from another tab while its result remains in Redis.
- **Reports.** Open a report by job ID, export it, compare stored versions, or request the Research API’s report quality evaluation. Automatic checks pause after a bounded interval. The API uses the same pending status for an unfinished, unknown, or expired job.
- **Sessions.** Load recent context by session ID and explicitly select it for a follow-up. Redis limits session retention and the number of messages stored.
- **API access.** Use **API access** over HTTPS or localhost. The key lives in the current tab’s memory and is sent in `X-API-Key` to the Research API.
- **Security console.** Review the latest captured assessment and its recorded runner scores. Configure the existing dashboard listener for authorized operators, including access to its legacy API routes.

## Checks

```sh
npm --prefix pyrit_dashboard/frontend run type-check
npm --prefix pyrit_dashboard/frontend run lint
npm --prefix pyrit_dashboard/frontend test
python -m unittest discover -s tests
python -m unittest discover -s pyrit_dashboard/tests
```
