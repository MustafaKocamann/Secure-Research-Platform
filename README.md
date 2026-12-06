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

For frontend development, run `npm --prefix pyrit_dashboard/frontend run dev`. Open `/research.html` for Research and `/` for the Security console. Vite proxies the corresponding API calls to the local ports in the table.

## Operator workflows

- **Research.** Enter a topic, choose an output format, and optionally reuse a session ID. The workspace tracks the returned job ID. Keep the ID to reopen the job from another tab while its result remains in Redis.
- **Reports.** Open a report by job ID, export it, compare stored versions, or request the Research API’s report quality evaluation. Automatic checks pause after a bounded interval. The API uses the same pending status for an unfinished, unknown, or expired job.
- **Sessions.** Load recent context by session ID and explicitly select it for a follow-up. Redis limits session retention and the number of messages stored.
- **API access.** On deployments with an API key, use **API access** over HTTPS or localhost. The key lives in the current tab’s memory and is sent in `X-API-Key` to the Research API.
- **Security console.** Review the latest captured assessment and its recorded runner scores. Configure the existing dashboard listener for authorized operators, including access to its legacy API routes.

## Checks

```sh
npm --prefix pyrit_dashboard/frontend run type-check
npm --prefix pyrit_dashboard/frontend run lint
npm --prefix pyrit_dashboard/frontend test
python -m unittest discover -s tests
python -m unittest discover -s pyrit_dashboard/tests
```
