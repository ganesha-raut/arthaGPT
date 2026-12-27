# Artha Cloud

The original Vite client can still run by itself. A cloud login inserts the authenticated account id into the initial HTML, switches the client to same-origin FastAPI endpoints and uses a separate IndexedDB per account. The cloud build needs Node 24 and Python 3.12. No Netlify deployment or mobile runtime is required.

## Deployment phases

1. Start an isolated deployment and check `/healthz`. Keep the existing site and DNS unchanged.
2. Sign up using the private invite, then sign in again. Use separate accounts to check isolation. Rotate the invite after onboarding.
3. Verify the model list, streaming chat, Cloud Files and server checks. Test a background draft, close the tab and sign back in. Verify a second account cannot see the report.
4. Export browser files from the previous origin and import selected ZIPs in the new workspace. Chats stay in the browser. Saved memory facts and cloud files persist on the server. Existing data from a different origin is never uploaded automatically.
5. Back up the database and any object storage before switching DNS. Test restore on a separate database. Roll back by restoring the previous DNS target. Keep both origins until the owner verifies data migration.

## Oracle Linux or Ubuntu VPS

Use a provisioned host with Docker Engine and Compose v2. Use an existing free allocation only after checking availability, quotas and associated storage and network pricing. Point a hostname to its public IP. Allow HTTPS and HTTP to Caddy, restrict administrative SSH and leave database and queue ports private.

From the checked-out repository, create an untracked file outside the checkout with mode 600. Set ARTHA_HOST to the hostname without a scheme, DB_PASSWORD to a random hex password, ARTHA_INVITE to a private random string, and ARTHA_API_KEY and GROQ_API_KEY to provider credentials. Use fresh secrets. An example command for generating each random string is `openssl rand -hex 32`.

```sh
docker compose --env-file "$HOME/.artha-cloud" config --quiet
docker compose --env-file "$HOME/.artha-cloud" up -d --build
docker compose --env-file "$HOME/.artha-cloud" ps
```

Caddy handles TLS. PostgreSQL with pgvector and Redis use named volumes. A single Celery worker with embedded Beat sweeps the queue for interrupted jobs. Keep one scheduler if increasing worker count. Always retain volumes when stopping the stack. Use `pg_dump` and back up any private R2 bucket separately. The web and worker must use the same database and storage credentials.

## Alternative Render account

Only use an approved, unused workspace. Create a Blueprint from this branch with `render.yaml`. Check the plan before approval. Set the two provider variables in the dashboard and retrieve the generated ARTHA_INVITE securely there. The blueprint uses a single web service with an embedded job runner and a separate free PostgreSQL database. Free web services can sleep, so continuous execution is not guaranteed. Free PostgreSQL expires after 30 days. Export before expiry. Do not use this free configuration as permanent storage. Set REDIS_URL only when a separate Celery worker and scheduler are running.

## Scope and limits

- Invite-only registration. Sessions expire after seven days. Account-specific storage, 64 MB per workspace and 16 MB per request by default. Limit accounts according to total database capacity. Set WORKSPACE_BYTES to change the per-user limit.
- Cloud tasks support research, drafts and inventory audits. The Python LangGraph worker collects evidence, composes a response and checks reference numbers. It does not prove that a claim follows from the source. Cancellation prevents publication and stops at the next stage. An already running provider request may incur usage. Interrupted work may retry.
- Interactive tool orchestration still runs in the browser. The server runs fixed Linux utilities and Node/Python syntax checks on selected data via stdin. Other supported shell operations use the browser sandbox. Never expose a raw host shell or mount the Docker socket. Arbitrary project execution and package installation need a separate sandbox service.
- PostgreSQL vector recall uses token hashing, not a neural embedding model. Chat transcripts stay on-device. Optional private R2 file storage requires R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY. Keep those credentials when reading existing files. Monitor orphan objects after failed operations.
- Image generation requires IMAGE_API_URL returning an HTTPS image URL. The existing optional CrewAI reviewer can be configured with CREW_REVIEW_URL and CREW_REVIEW_TOKEN in both processes. Keep it on a separate service with adequate RAM.

## Local development

Install dependencies with `npm ci`, run `npm run build`, create a Python 3.12 virtual environment and install `pip install -r cloud/requirements.lock pytest`. Set ARTHA_INVITE and provider keys in the server environment. Use `uvicorn cloud.app:app --host 127.0.0.1` for local tests. Without DATABASE_URL the local app uses SQLite. Use `python -m pytest cloud/test_cloud.py` for isolated tests, optionally setting ARTHA_TEST_DB to a dedicated disposable PostgreSQL database with pgvector available. Never use a production database in tests.
