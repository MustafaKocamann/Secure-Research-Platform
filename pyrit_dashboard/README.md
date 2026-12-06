# Red Team Operations Console

The console reads the latest PyRIT assessment snapshot and the research service's reachability. React, TypeScript, Vite and TanStack Query handle rendering and refresh. Lucide supplies icons and shared CSS tokens style the responsive interface.

## Run locally

Use Node.js 24 or later and install the Python requirements into a separate Python 3.13 environment for the dashboard. Run these commands from the repository root with that environment active.

```sh
python -m pip install -r pyrit_dashboard/requirements.txt
npm --prefix pyrit_dashboard/frontend ci
npm --prefix pyrit_dashboard/frontend run build
python -m uvicorn pyrit_dashboard.main:app --port 8001
```

Open http://127.0.0.1:8001. During frontend development, run `npm --prefix pyrit_dashboard/frontend run dev` in another terminal. Vite proxies the console API to FastAPI on port 8001. Set `REDIS_URL` for stored snapshots and `TARGET_URL` to the research API base URL for the reachability check.

```sh
npm --prefix pyrit_dashboard/frontend run lint
npm --prefix pyrit_dashboard/frontend run type-check
npm --prefix pyrit_dashboard/frontend test
python -m unittest discover -s pyrit_dashboard/tests
docker build -f pyrit_dashboard/Dockerfile -t secure-research-pyrit .
```

The container builds the shared frontend and serves the Security console from FastAPI at the existing root and port. The browser calls the same-origin `GET /api/console` projection for test categories, recorded outcomes, risk scores, timings, runner state and research API reachability. Keep listener access scoped to authorized operators because the original API routes still expose their existing contracts.

## What the data represents

- **Overview and results** show the most recent snapshot stored in Redis. The service replaces the snapshot on each completed run and sets a seven-day expiry.
- **Findings review** prioritizes tests marked as not blocked. An elevated-risk candidate has a runner score of at least 6. Confirmation and severity assessment depend on separate review.
- **Recorded block rate** is the share of test rows marked blocked by the runner. It can include request errors and short responses. Bedrock input or output attribution would require structured decisions from the research API. The research pipeline's LangSmith quality scores are separate.
- **Execution** shows the current process state. Campaigns, trends, regression and historical runs need persistent run IDs, timestamps and baseline metadata. The weekly EventBridge rule targets the dashboard ECS task, whose container command starts Uvicorn. Scheduled-run status needs execution records from the scheduler.

