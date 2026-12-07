import httpx
from pydantic import BaseModel, ConfigDict, Field, HttpUrl, ValidationError


class Source(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    url: HttpUrl
    title: str = Field(min_length=1, max_length=300)
    summary: str = Field(min_length=1, max_length=4000)


class SearchUnavailable(RuntimeError):
    pass


async def search_web(api_key: str, query: str) -> list[Source]:
    if not api_key:
        raise SearchUnavailable("Web search is not configured.")
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(15, connect=5)) as client:
            response = await client.post(
                "https://api.tavily.com/search",
                headers={"Authorization": f"Bearer {api_key}"},
                json={"query": query, "max_results": 5, "search_depth": "basic"},
            )
            response.raise_for_status()
            results = response.json()["results"]
        if not isinstance(results, list):
            raise TypeError("Expected a list of search results.")
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        raise SearchUnavailable("Web search is temporarily unavailable.") from None

    sources = {}
    for item in results[:5]:
        try:
            source = Source.model_validate({
                "url": item["url"],
                "title": item["title"].strip()[:300],
                "summary": item["content"].strip()[:4000],
            })
        except (ValidationError, KeyError, TypeError, AttributeError):
            continue
        sources.setdefault(str(source.url), source)
    return list(sources.values())
