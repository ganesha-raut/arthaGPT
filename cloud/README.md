# Artha Cloud

The original Vite client can still run by itself. A cloud login inserts the authenticated account id into the initial HTML, switches the client to same-origin FastAPI endpoints and uses a separate IndexedDB per account. The cloud build needs Node 24 and Python 3.12. No Netlify deployment or mobile runtime is required.

## Deployment phases

1. Start an isolated deployment and check `/healthz`. Keep the existing site and DNS unchanged.
2. Create an account, sign out, and sign in again. Use separate accounts to check isolation.
3. Verify the model list, streaming chat, Cloud Files and server checks. Test a background draft, close the tab and sign back in. Verify a second account cannot see the report.
4. Export browser files from the previous origin and import selected ZIPs in the new workspace. Chats stay in the browser. Saved memory facts and cloud files persist on the server. Existing data from a different origin is never uploaded automatically.
5. Back up the database and any object storage before switching DNS. Test restore on a separate database. Roll back by restoring the previous DNS target. Keep both origins until the owner verifies data migration.

## Oracle Linux or Ubuntu VPS

Use a provisioned host with Docker Engine and Compose v2. Use an existing free allocation only after checking availability, quotas and associated storage and network pricing. Point a hostname to its public IP. Allow HTTPS and HTTP to Caddy, restrict administrative SSH and leave database and queue ports private.

From the checked-out repository, create an untracked file outside the checkout with mode 600. Set ARTHA_HOST to the hostname without a scheme, DB_PASSWORD to a random hex password, and ARTHA_API_KEY and GROQ_API_KEY to provider credentials. Use fresh secrets. An example command for generating each random string is `openssl rand -hex 32`.

```sh
docker compose --env-file "$HOME/.artha-cloud" config --quiet
docker compose --env-file "$HOME/.artha-cloud" up -d --build
docker compose --env-file "$HOME/.artha-cloud" ps
```

Caddy handles TLS. PostgreSQL with pgvector and Redis use named volumes. A single Celery worker with embedded Beat sweeps the queue for interrupted jobs. Keep one scheduler if increasing worker count. Always retain volumes when stopping the stack. Use `pg_dump` and back up any private R2 bucket separately. The web and worker must use the same database and storage credentials.

## Alternative Render account

Only use an approved, unused workspace. Create a Blueprint from this branch with `render.yaml`. Check the plan before approval. Set the two provider variables in the dashboard. The blueprint uses a single web service with an embedded job runner and a separate free PostgreSQL database. Free web services can sleep, so continuous execution is not guaranteed. Free PostgreSQL expires after 30 days. Export before expiry. Do not use this free configuration as permanent storage. Set REDIS_URL only when a separate Celery worker and scheduler are running.

## Scope and limits

- Public registration with username and password. Every registered account can use the server’s configured AI providers. Sessions expire after seven days. Account-specific storage, 64 MB per workspace and 16 MB per request by default. Limit accounts according to total database capacity. Set WORKSPACE_BYTES to change the per-user limit.
- Cloud tasks support research, drafts and inventory audits. The Python LangGraph worker collects evidence, composes a response and checks reference numbers. It does not prove that a claim follows from the source. Cancellation prevents publication and stops at the next stage. An already running provider request may incur usage. Interrupted work may retry.
- Interactive tool orchestration still runs in the browser. The server runs fixed Linux utilities and Node/Python syntax checks on selected data via stdin. Other supported shell operations use the browser sandbox. Never expose a raw host shell or mount the Docker socket. Offline script execution is optional and requires the private supervisor below. Package installation is unavailable.
- PostgreSQL vector recall uses token hashing, not a neural embedding model. Chat transcripts stay on-device. Optional private R2 file storage requires R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY. Keep those credentials when reading existing files. Monitor orphan objects after failed operations.
- Image generation requires IMAGE_API_URL returning an HTTPS image URL. The existing optional CrewAI reviewer can be configured with CREW_REVIEW_URL and CREW_REVIEW_TOKEN in both processes. Keep it on a separate service with adequate RAM.

## Local development

Install dependencies with `npm ci`, run `npm run build`, create a Python 3.12 virtual environment and install `pip install -r cloud/requirements.lock pytest`. Set provider keys in the server environment. Use `uvicorn cloud.app:app --host 127.0.0.1` for local tests. Without DATABASE_URL the local app uses SQLite. Use `python -m pytest cloud/test_cloud.py` for isolated tests, optionally setting ARTHA_TEST_DB to a dedicated disposable PostgreSQL database with pgvector available. Never use a production database in tests.

## Optional local code execution

Use a separate, trusted Linux development machine with rootless Docker, working cgroup limits and Python 3.12. Containers share a kernel. For hostile multi-tenant workloads use a dedicated hardened isolation boundary before making this public. Only the supervisor should have daemon access. Keep the socket directory private. Never pass provider credentials to the supervisor or give the web service Docker access.

```sh
docker pull python:3.12-alpine
docker pull node:24-alpine
install -d -m 700 "$HOME/.artha-runner"
python -m cloud.runner "$HOME/.artha-runner/run.sock"
```

In the separate application terminal and any separate worker set this before starting the processes.

```sh
export ARTHA_RUNNER="$HOME/.artha-runner/run.sock"
```

- Open Artha OS → Cloud → Documents, save a Python, JS or shell file and select **Run file**. The editor runs the saved file alone. In chat, select Cloud and ask Artha to run the script with any required helper files. Review the command and file list before accepting. Only selected UTF-8 text is copied, up to eight files and 1 MB total. Use relative paths from the workspace root.
- Cloud tasks → Python or Node.js → **Build & run** authorizes generating and executing a self-contained script with one possible repair. A failed script's diagnostics can go back to the model. Review output and source before saving. An exit code of zero only indicates successful process termination.
- Each run uses a fresh container with networking disabled, a read-only root, a temporary 16 MB working directory, 128 MB of memory, 32 processes and half a CPU. The script timeout is eight seconds. Output is limited to 16,000 bytes per stream. Files created inside the container disappear on exit. No runner means no script execution.
- Run `python -m pytest -q cloud` with ARTHA_RUNNER set to include real isolation and output checks. Without it the Docker test is skipped.

## Supabase PostgreSQL

Set server-only `SUPABASE_DB_URL` to the project's **Session pooler** PostgreSQL URI (port 5432). Use a URL-encoded database password. The HTTPS project URL, API keys and JWKS endpoint cannot authenticate a PostgreSQL connection. Do not use the transaction pooler because the app uses session settings.

Enable vector in the extensions schema and give the app role ownership of an empty private schema named artha_private with usage on extensions. A provisioning role with sufficient privileges can create both during startup. Keep artha_private out of the Data API exposed schemas. Use the same URI on any separate worker. The app retains its own invite login and requires TLS to Supabase.

This setting takes precedence over DATABASE_URL. Switching does not copy existing rows. Before switching an active service, stop writes, back up and migrate users, sessions, entries, jobs and memories and verify row counts. Keep the original database until verified. Removing the override returns to the old database while it exists.

Run tests against a fresh disposable PostgreSQL database with vector in extensions using ARTHA_TEST_PRIVATE=1 and ARTHA_TEST_DB. Tests ignore SUPABASE_DB_URL.

## Interactive web projects

The model chooses a tool from the shared registry. Both the JSON gateway router and native tool-calling path expose `build_app` for new web projects and `test_app` for existing HTML entries. The LangGraph task loop asks for workspace permission. A second approval covers a new project and sandboxed browser checks.

- The builder requests one complete HTML document or a default React component plus a JSON test plan. It runs the plan against disposable data in a script-enabled, opaque-origin iframe at 390 and 1280 CSS pixels. A test must exercise a click, change visible text and check an expected result. The checks also flag blank screens, overflow and uncaught errors. They do not certify every control or visual detail.
- Build and interaction failures go back to the model for up to two repair rounds. Failed checks are reported as incomplete. On success the builder saves source, tests and a standalone index.html, reads files back and runs a native Node syntax check in Cloud. Open app loads the saved entry. Preview data uses a separate browser storage key per account, root name and entry path. It does not sync between devices.
- The Cloud compiler bundles the installed React and React DOM packages using esbuild. App.jsx can import React hooks. Project code runs in the preview frame. The server does not run generated install scripts. For a trusted React export, review the files, run `npm install` then `npm run build` in its folder to recreate index.html. Editing App.jsx alone does not update a previously exported bundle.
- For existing HTML work use search, lines, patch and test_app. Supply the HTML path and a JSON string of steps. Simple sibling JS and CSS references are supported. Network resources, arbitrary npm dependencies and external navigation flows are outside the preview test contract.

## Agent terminal and task reports

Each interactive run has its own terminal session in the client. The session dispatches structured commands to the selected workspace, browser checks, web reader or Cloud process. It records outcomes, durations and unresolved checks for that run. It never splices model text into the host shell. On first workspace approval it lists the root and supplies a limited inventory to the gateway router. Existing approval boundaries still apply to mutations and execution.

Cloud curl supports one public HTTPS GET. Credentials, uploads, arbitrary flags and private addresses are excluded. Every redirect gets a new URL and address check. Direct connections use a pinned address. An administrator-provided HTTPS proxy must independently enforce public-only egress. The browser-only client uses its HTTPS reader instead. Generic shell commands operate on selected file copies, and only the fixed Cloud checks or approved isolated scripts can execute on server infrastructure.

For troubleshooting, open the relevant conversation in the browser profile that created it. Expand Task report below the reply header and choose Copy task report. The text includes that prompt, saved activity and answer. Review it for sensitive content before sharing. No chat history is uploaded by copying the report.
