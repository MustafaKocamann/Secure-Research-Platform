# Secure Research Platform

Secure Research Platform turns a topic into a source-backed research report. The Research workspace queues jobs, reviews claims against web excerpts, and exports reports. The Security console shows the latest recorded PyRIT assessment, review candidates, and Research API reachability.

[Architecture](#architecture) · [Research workflow](#research-workflow) · [Repository layout](#repository-layout) · [Local development](#local-development) · [API](#api) · [Deployment](#deployment)

![Animated research workflow showing submission, source collection, claim review, and export.](docs/assets/research-workflow.gif)

## Architecture

The two React entry points share a Vite project. Each FastAPI service serves its own interface and same-origin API.

| Service | Local interface | API entry point |
| --- | --- | --- |
| Research workspace | `http://127.0.0.1:8000/` | Swagger UI at `/docs` |
| Security console | `http://127.0.0.1:8001/` | Snapshot at `GET /api/console` |

```mermaid
flowchart LR
    Analyst[Research workspace] --> Research[FastAPI Research API]
    Operator[Security console] --> Console[FastAPI PyRIT dashboard]
    Research -->|Enqueue jobs| Redis[(Redis)]
    Redis -->|Consume jobs| Worker[Background worker in Research API]
    Research -->|Read results and sessions| Redis
    Worker -->|Store results, sessions and cache| Redis
    Worker -->|Look up and store report context| DB[(PostgreSQL and pgvector)]
    Research -->|User keys and usage totals| DB
    Research -->|Read startup configuration| Secrets[AWS Secrets Manager]
    Research -->|Check input| Guardrails[Amazon Bedrock Guardrails]
    Worker -->|Check output| Guardrails
    Worker -->|Find web excerpts| Tavily[Tavily]
    Worker -->|Translate, write, verify and evaluate| Gateway[TensorZero gateway]
    Gateway -->|Primary| Evren[Evren]
    Gateway -->|Fallback| OpenRouter[OpenRouter]
    Console -->|Read latest assessment| Redis
    Console -->|Check reachability| Research
```

## Research workflow

```mermaid
flowchart TD
    Submit[Submit topic with an API key] --> Input{Input guardrail}
    Input -->|Blocked| Rejected[Reject submission]
    Input -->|Allowed| Queue[Queue job and return job and session IDs]
    Queue --> Context[Load recent session and prior report context]
    Context --> Search[Fetch Tavily sources]
    Search -->|Unavailable or empty| Failed[Store error status]
    Search -->|Sources available| Prep[Translate and summarize excerpts]
    Prep --> Write[Write report with TensorZero]
    Write -->|Report available| Translate[Translate report if requested]
    Translate --> Review[Review claims against original excerpts]
    Review -->|Review complete and revision allowed| Write
    Review -->|Review finished| Output{Output guardrail}
    Write -->|No report generated| Excerpts[Return source excerpts as fallback]
    Excerpts --> Output
    Output -->|Blocked| Blocked[Store blocked status]
    Output -->|Allowed| Done[Store result for polling and export]
```

- **Evidence and language.** The verification score is the fraction of reviewed claims supported by retrieved excerpts. If verification fails to run, its status is `unavailable`. The result records both the actual and requested language. A source-only result has `sources_only: true` when neither model route produces a report.
- **Reports and sessions.** Reopen reports by job ID while their Redis results are retained. The default result lifetime is one hour. Reuse a session ID to continue with recent context. Sessions expire after 30 minutes by default and retain up to five messages. PostgreSQL stores generated report versions for comparison.
- **Evaluation and usage.** TensorZero evaluates report quality and tags inferences by user, session, job, and stage. The usage endpoint totals reported tokens and costs for the authenticated user and counts inferences missing cost information.
- **Assessment snapshots.** The Security console projects the latest recorded assessment and its runner scores. The stored snapshot expires after seven days. See the [dashboard README](pyrit_dashboard/README.md) for how to interpret assessment data.

## Repository layout

| Path | Responsibility |
| --- | --- |
| [`app/`](app/) | Research API, authentication, Redis queue and worker, LangGraph pipeline, memory, usage, and text, PDF, and JSON output |
| [`pyrit_dashboard/`](pyrit_dashboard/) | Security console API, snapshot projection, and Python tests |
| [`pyrit_dashboard/frontend/`](pyrit_dashboard/frontend/) | Shared React and TypeScript code for the Research workspace and Security console |
| [`tensorzero/`](tensorzero/) | Model routing, inference functions, and prompt templates |
| [`terraform/`](terraform/) | AWS networking, ECS, data stores, IAM, and Research HTTPS ingress |
| [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) | Build service images and deploy to ECS |
| [`tests/`](tests/) | Research API authentication, pipeline, and output tests |

## Local development

Use Python 3.13, `uv`, and Node.js 24 or later. Run the commands from the repository root.

```sh
uv sync --frozen
npm --prefix pyrit_dashboard/frontend ci
npm --prefix pyrit_dashboard/frontend run build
```

Before starting Research, configure AWS credentials with access to the `research-agent/config` secret and Amazon Bedrock Guardrails. The secret must point to reachable Redis, PostgreSQL with `pgvector`, and TensorZero services. For live search, provide `TAVILY_API_KEY` through the process environment, the ignored root `.env`, or the AWS secret, in that order. Use [`.env.example`](.env.example) for local configuration and [`app/config.py`](app/config.py) for the full setting list.

```sh
uv run --frozen python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

The Research API redirects `/` to `/docs` when the frontend build is absent. For the second service, follow the [dashboard setup](pyrit_dashboard/README.md#run-locally).

To work on either interface with hot reload, start the corresponding API and run Vite in another terminal. Open `/research.html` for Research and `/` for the Security console on the URL printed by Vite. The [proxy configuration](pyrit_dashboard/frontend/vite.config.ts) routes requests to the local services.

```sh
npm --prefix pyrit_dashboard/frontend run dev
```

### Checks

```sh
uv run --frozen python -m unittest discover -s tests
npm --prefix pyrit_dashboard/frontend run type-check
npm --prefix pyrit_dashboard/frontend run lint
npm --prefix pyrit_dashboard/frontend test
```

Run `python -m unittest discover -s pyrit_dashboard/tests` with the dashboard Python environment active.

## API

Use `X-API-Key` for authenticated Research endpoints. In the workspace, enter the key from **API access** over HTTPS or localhost. The workspace keeps the key in the current tab’s memory.

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | Check the Research service’s Redis connectivity |
| `POST /auth/users` | Provision a user key using the administrator key |
| `GET /auth/me` | Verify credentials and return the user ID |
| `POST /auth/users/{user_id}/rotate` | Replace the user key and keep existing reports, sessions, and usage |
| `POST /auth/users/{user_id}/revoke` | Disable the user key |
| `POST /research` | Submit `topic` with optional `session_id`, `output_format` (`text`, `pdf`, `json`) and `language` (default `en`) |
| `GET /result/{job_id}` | Poll a job for its result, including sources and claim review |
| `GET /result/{job_id}/pdf` | Download the completed report as PDF |
| `GET /session/{session_id}` | Load recent session context |
| `GET /diff?topic=...` | Compare stored report versions |
| `GET /evaluate/{job_id}` | Evaluate a completed report |
| `GET /usage` | Read the user’s inference totals, optionally filtered by `session_id` |

Save the `job_id` and `session_id` returned by `POST /research`. `GET /result/{job_id}` returns `pending` while a result is unavailable, including unknown and expired job IDs. The owner or administrator can rotate or revoke a key. An administrator can rotate a revoked key to restore access.

## Deployment

Build the service images from the repository root. The Research and dashboard Dockerfiles build both frontend entry points before copying the assets into their runtime images.

```sh
docker build -f app/Dockerfile -t secure-research-app .
docker build -f pyrit_dashboard/Dockerfile -t secure-research-pyrit .
docker build -f tensorzero/Dockerfile -t secure-research-tensorzero .
```

[Terraform](terraform/) defines ECS Fargate, ECR, ElastiCache Redis, RDS PostgreSQL, Secrets Manager, Bedrock Guardrails, and the Research HTTPS endpoint through API Gateway and an internal Application Load Balancer. The [deployment workflow](.github/workflows/deploy.yml) builds and pushes all three images on pushes to `main` and updates the ECS services. Scope the dashboard listener to authorized operators.

Set `TF_VAR_api_key` and `TF_VAR_tavily_api_key` for Terraform-managed credentials. After updating the Research secret directly, replace the running Research tasks so they read the new values at startup. For a migration from the legacy job stream, let the old worker drain that queue first. The administrator key can still access legacy reports and unexpired sessions.
