# Hosting CharmDec (+ Optional Eigenius) on macOS

Run CharmDec as a **single PM2 process on any port** behind your reverse proxy (e.g. Caddy), with optional Eigenius alongside it on **any port** via Docker Compose.

---

## 1. What Needs to Be Hosted (and What Doesn't)

| Service | Runtime | Configurable Port | Exposed via Proxy? | What It Serves |
| --- | --- | --- | --- | --- |
| **CharmDec** | PM2 (`fork`, 1 instance) | `PORT` (default `3002`) | **Yes** | Built React UI (`web/dist`), `/api/*`, `/api/events` (SSE), `/mcp` (Streamable HTTP) |
| **11 Biomedical MCPs** (`pubmed`, `chembl`, `clinical-trials`, `tooluniverse`, `medik`, …) | Spawned internally by CharmDec over `stdio` | *None* | **No** | Managed automatically inside the CharmDec process |
| **Eigenius Orchestrator** *(optional)* | Docker Compose (`orchestrator`) | `EIGENIUS_HTTP_PORT` (maps to `:8080`) | **Yes** (if remote agents use Eigenius MCP) | `/mcp` (Streamable HTTP) & `/health` |
| **Eigenius Kernel** *(optional)* | Docker Compose (`kernel`) | `EIGENIUS_KERNEL_PORT` (maps to `:50051`) | **No** (loopback / Docker-internal only) | gRPC kernel (used by orchestrator & local CLI) |

> **Single-port production mode:** Once `web/dist` is built (`npm run build`), CharmDec's Express server serves all three route groups on the **same `PORT`** — no Vite dev server is needed:
>
> | Path on `127.0.0.1:<PORT>` | Serves |
> | --- | --- |
> | `/` (and any non-`/api`, non-`/mcp` path) | Built React Web UI (`web/dist`) |
> | `/api/*` | REST API (`/api/workspaces`, `/api/settings`, `/api/health`, …) + SSE (`/api/events`) |
> | `/mcp` | Streamable HTTP MCP endpoint (`POST` only; `405` on `GET`/`DELETE`) |
>
> If you expose the Web UI behind Basic Auth and keep `/mcp` unauthenticated (or on a separate MCP domain), **only** bypass auth on `/mcp` — never expose `/api/*` without auth.

---

## 2. Are MCP Connections Solid Across Instances / Remote Clients?

**Yes — for many concurrent remote clients hitting one server.**

- **Stateless Streamable HTTP on both endpoints:**
  - **CharmDec `/mcp`** and **Eigenius `/mcp`** (using the `namin/eigenius` `charmdec` branch / upstream PR #84) are **100% stateless**: every `POST /mcp` is self-contained JSON-RPC, and non-`POST` (`GET`/`DELETE`) requests return a clean `405 Method Not Allowed` with `Allow: POST` so remote MCP clients (Antigravity, Claude Code, Cursor, etc.) never hang waiting on an SSE GET stream or suffer expired session IDs across restarts/redeploys.
  - Multiple remote agents on different machines can call `/mcp` concurrently against the same CharmDec instance; SQLite runs in WAL mode with `busy_timeout = 5000`, and every write broadcasts live to all open browsers over `/api/events`.
- **Keep CharmDec at `instances: 1` (`exec_mode: "fork"`) in PM2:**
  - **Do not use PM2 cluster mode (`instances > 1`).** CharmDec holds an in-process SSE event bus (`WorkspaceEventBus`), spawns the 11 downstream `stdio` MCP subprocesses, and writes to local SQLite. A single `fork` process cleanly serves concurrent remote MCP clients and browsers without split-brain SSE or duplicated child MCPs.
- **Reverse-proxy notes (for Caddy or any proxy):**
  - Keep responses unbuffered on SSE routes (`/api/events` and `/api/workspaces/*/chat`); CharmDec sets `X-Accel-Buffering: no`.
  - Forward `Authorization`, `Content-Type`, and `Accept` headers intact to `/mcp`.
  - If routing Eigenius under a subpath (e.g. `https://<host>/eigenius/mcp`), strip the `/eigenius` prefix so Eigenius receives `/mcp`.

---

## 3. Running CharmDec with PM2 on Any Port

### Build once (and after pulls)

```bash
cd /path/to/charmdec
git submodule update --init
npm run install:all
(cd mcp-servers && npm run install:all)   # builds Node biomedical MCP servers
npm run build                             # builds web/dist served automatically by server
```

### Environment variables (`CharmDec`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3002` | Any local port to listen on |
| `HOST` | *(all interfaces)* | Set to `127.0.0.1` so only your local reverse proxy can reach it |
| `CHARMDEC_DB_PATH` | `<repo>/data/charmdec.db` | SQLite ledger database path |
| `CHARMDEC_WEB_DIST` | `<repo>/web/dist` | Built frontend directory |
| `CHARMDEC_MCP_DIR` | `<repo>/mcp-servers` | Directory containing `registry.json` & biomedical MCP servers |
| `CHARMDEC_MCP_SERVERS` | *(all enabled)* | Optional comma-separated subset (e.g. `pubmed,chembl,clinical-trials,string-db,tooluniverse`) |
| `CHARMDEC_MCP_TOKEN` | *(unset)* | Optional Bearer token required on `/mcp` (`Authorization: Bearer <token>`) |

### `ecosystem.config.cjs` (example — pick any `PORT`)

```js
module.exports = {
  apps: [
    {
      name: "charmdec",
      cwd: "/path/to/charmdec/server",
      script: "npm",
      args: "run start",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      max_memory_restart: "2G",
      env: {
        NODE_ENV: "production",
        HOST: "127.0.0.1",
        PORT: 4102, // pick any free port
        CHARMDEC_DB_PATH: "/path/to/charmdec/data/charmdec.db",
        CHARMDEC_MCP_TOKEN: "replace-with-a-long-random-secret",
        // Optional: limit which biomedical MCP child processes start
        // CHARMDEC_MCP_SERVERS: "pubmed,chembl,clinical-trials,string-db,medik,tooluniverse",
      },
    },
  ],
};
```

Start and persist across macOS reboots:

```bash
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup   # follow the printed launchctl command once on macOS
```

Verify locally before wiring your proxy:

```bash
curl http://127.0.0.1:4102/api/health
# -> {"ok":true,"name":"charmdec-server","mcpEndpoint":"/mcp"}
```

---

## 4. Running Eigenius on Any Port (Optional)

In your `eigenius` checkout (branch `charmdec` from `namin/eigenius`), create a `docker-compose.override.yml` so you can bind **any** host ports strictly to `127.0.0.1` without editing upstream `docker-compose.yml`:

```yaml
# eigenius/docker-compose.override.yml
services:
  orchestrator:
    ports: !override
      - "127.0.0.1:${EIGENIUS_HTTP_PORT:-8080}:8080"
    restart: unless-stopped
  kernel:
    ports: !override
      - "127.0.0.1:${EIGENIUS_KERNEL_PORT:-50051}:50051"
    restart: unless-stopped
```

Start on any ports you choose:

```bash
cd /path/to/eigenius
EIGENIUS_HTTP_PORT=4180 EIGENIUS_KERNEL_PORT=4151 docker compose up -d
curl http://127.0.0.1:4180/health
```

*(Make sure Docker Desktop / Colima / OrbStack is set to start on login on the Mac.)*

---

## 5. Connecting Remote MCP Clients (Cross-Machine)

Once your proxy exposes CharmDec (and optionally Eigenius) over HTTPS on your IP or domain, point any remote MCP client (`~/.gemini/config/mcp_config.json`, Antigravity, Claude Code, etc.) at it:

```json
{
  "mcpServers": {
    "charmdec": {
      "url": "https://<your-host>/mcp",
      "headers": {
        "Authorization": "Bearer replace-with-a-long-random-secret"
      }
    },
    "eigenius": {
      "url": "https://<your-eigenius-host-or-path>/mcp",
      "headers": {
        "Authorization": "Bearer <your-proxy-token-if-configured>"
      }
    }
  }
}
```
*(Omit `headers` if you leave `/mcp` unauthenticated.)*

---

## 6. Security Checklist for a Public IP

1. **Bind everything to `127.0.0.1`** (`HOST=127.0.0.1` in PM2, `127.0.0.1:<port>:...` in Eigenius override) so nothing bypasses your reverse proxy.
2. **Decide your `/mcp` auth posture**:
   - **Recommended:** Set `CHARMDEC_MCP_TOKEN` (Bearer header) and enforce an `Authorization` header check at your proxy for Eigenius `/mcp`.
   - **Public `/mcp` + password-protected Web UI:** Viable for a non-confidential research demo if you disable `python-mcp` (step 3), leave `ANTHROPIC_API_KEY` unset on Eigenius, and restrict any public MCP route strictly to `/mcp` (never `/api/*`).
3. **Disable `python-mcp` when internet-facing**: `mcp-servers/python-mcp` executes Python on the host. Omit `python` via `CHARMDEC_MCP_SERVERS` (e.g. `pubmed,chembl,clinical-trials,string-db,medik,dgidb,hpa,variant-domain,tooluniverse`) unless access is strictly private.
4. **Protect the UI & `/api/*`**: CharmDec's `/api/*` endpoints (including `/api/settings` and `/api/workspaces/*/scripts/run`) assume a trusted user — gate browser access at your reverse proxy (Basic Auth, VPN, or IP allowlist).
5. **Back up SQLite cleanly**: Because WAL mode is enabled, back up with `sqlite3 data/charmdec.db ".backup '/path/to/backup.db'"` rather than copying the raw `.db` file mid-write.
