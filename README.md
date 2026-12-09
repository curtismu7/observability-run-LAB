# Larkspur Air observability run LAB

Tier: Demo

Repo: https://github.com/curtismu7/observability-run-LAB

One page, one job: you run an agent (type a traveller request or pick a chip) and see **what each layer logged for that run** — agent, gateway, authorize, resource — in one honest pane. Airline-themed (the lab's own invented Larkspur Air persona, no real tenants).

- **Mock** simulates the agent run in this process (nothing leaves your computer). The lab's own simulation computes each layer's log lines, decisions and tokens, every row labelled simulated.
- **Real** (header toggle) asks the gateway named in your `OBSRUN_*` settings. Not configured: the button says how to configure it and the server answers 409 — never a fake success.
- The header Mock / Real toggle works on the page without a restart.

## What is on the page

1. Left: the agent column — airline chips ("show my upcoming trips", "book a business seat to Denver for $380", "what is the status of my flight to Toronto", "change my seat to 12A") and free text with Send.
2. Right: the evidence pane, tabs **Logs** (per-layer log entries, each with a decision ALLOW / STEP_UP / DENY / INFO and the raw line, all labelled simulated in Mock), **Chain** (the per-hop gateway trace) and **Tokens** (the mock-issued token, raw and labelled).
3. The header Mock / Real mode badge, presenter mode and the talk track.

## Run it

Run from a clone of https://github.com/curtismu7/observability-run-LAB (Node 26 or newer):

```
npm install
npm run doctor
npm run build
npm start          # http://127.0.0.1:7848
```

`PORT` changes the port. There is no dev server (so no second port): rebuild with `npm run build` after a web change.

Docker (OrbStack):

```
HOST_PORT=7848 docker compose up --build -d     # http://127.0.0.1:7848 (published on loopback only)
```

Reached by domain through the family's lab proxy: the container accepts the names in `LAB_ALLOWED_HOSTS` (the default is set in `docker-compose.yml`). `GET /api/health` answers `demo-health/1` for the shelf.

### What to do if the port is taken

The lab uses one port, 7848, registered in the demo shelf's registry. If something else holds it, `npm run doctor` says so; stop that process, or run on another port with `PORT=<free port> npm start` (Docker: `HOST_PORT=<free port> docker compose up --build -d`). Do not pick a port another lab uses: `npm run ports` in demo-shelf-LAB lists them.

### Real mode settings

Read from the process environment, then `STANDALONE_ENV`, then `~/Development/.env`:

| Name | What |
| --- | --- |
| `OBSRUN_GW_URL` | The gateway origin (https, or http on loopback). |
| `OBSRUN_GW_APPS` | Comma-separated gateway app names to ask. |
| `OBSRUN_GW_VERSION` | Optional label for the gateway image you are measuring. |
| `OBSRUN_GW_KEY_<NAME>` | One agent access key per caller. `NAME` becomes the caller's label. Write-only: never returned, shown or logged. |

For Docker, put the same names in the environment of `docker compose` (the compose file passes `OBSRUN_GW_URL`, `OBSRUN_GW_APPS`, `OBSRUN_GW_VERSION` and the keys `_ANALYST`, `_OPERATOR`, `_GUEST` and `_LAB_AGENT`). Real is owner-run: agents use the Mock.

## What each layer logged for this run (rule 27)

Under the chain the page shows the shared run-observability panel for ONE run: the traveller request the page just made. Six layers, each row with its time, an outcome and an origin tag; ids and addresses are masked. The panel is the shared one, vendored byte for byte and pinned by a hash; this lab's own mapping is the one file `server/src/runObs.js`.

- **A run is one request.** Each send is its own run with its own id. The server keeps the last 12 of each kind per mode in memory; a run still being made is never dropped. A request the lab did not accept (empty input, an oversized or hostile string) begins no run and the answer says so.
- **Time = when the lab recorded it.** In Mock the simulation answers in one instant, so the rows of one request share one time (their order is kept). In Real a row is stamped with the time of the reply. A run that is partial says so on the page.
- **Where this lab's run leaves logs.** On the container's stdout, one line per row: `<time> observability-run-lab decision step=... layer=... actor=<caller name> result=passed|stopped|unclear|no-reply cause=... run=<id>`. The time on the line is the row's time. A line never holds an agent key, a tool name or a gateway address.
- **Where they can stream.** Nowhere today: the family log collector reads a fixed list of containers and this lab's is not on it, so it would need an entry first. A SIEM (Splunk, Elastic, Sentinel or the family's own collector) is where these lines would land in a real deployment.
- **Reset.** `POST /api/reset` (`npm run reset`) puts the mode back to its default and clears the run records. The page's own Reset button clears the run history and returns the page to its empty state.
- **Visitors.** The run records are shared by everyone who reaches the container: the last 12 per kind and mode are kept, so another visitor's burst of requests can push yours out ("no longer kept").
- **Not verified.** Nothing here was run against a real gateway: Real is owner-run and the tests use an in-process stub on loopback. The shared client does not say which of its requests got a status or a JSON-RPC error (the opening handshake or the call itself), so a row says "while the lab was opening or making" the call and never "answered" for a call that failed. The shared client also drops the error code, so a failure that carries exactly its "unreachable" or "timed out" words is read as no connection; a gateway refusal that used those exact words could, in rare cases, be read this way. It is never shown as allowed.

## Test

`npm test` runs the server (`node --test`), web (vitest), the forbidden-strings gate test and the pin tests of the vendored `GatewayTrace`, run-observability and shared Story dependency files. `npm run build`, `npm run content-pack` and `npm run doctor` are the other checks. The CI also runs the forbidden-strings gate, gitleaks and the attribution check. Run `scripts/check-ui-standard.sh` after touching the vendored stylesheet.

## Security rules

See [docs/security.md](docs/security.md): loopback only, Host and Origin checks, an agent key never leaves the server, Mock opens no socket, hostile input is bounded.

## Docs

- [docs/talk-track.md](docs/talk-track.md): the presenter steps
- [docs/api.md](docs/api.md), [docs/architecture.md](docs/security.md), [docs/security.md](docs/security.md)
- [docs/scanner.md](docs/scanner.md), [docs/scan-rules.md](docs/scan-rules.md), [docs/scan-report.schema.json](docs/scan-report.schema.json)
- `docs/shelf-entry.json` registers the app on the demo shelf; `content-pack.json` is its Learning Hub pack.

## Where the code came from

Fork of [curtismu7/aggregate-entitlement-LAB](https://github.com/curtismu7/aggregate-entitlement-LAB) (itself a fork of [curtismu7/mcp-tools-LAB](https://github.com/curtismu7/mcp-tools-LAB)), restyled and refocused: one observability page (run an agent, see what each layer logged) on the family's shared run-observability and gateway-trace panels; the entitlement scanner pages, the analyst/operator/guest roles and the aggregate policy editor were removed; settings renamed `OBSRUN_*`; own id, port (7848), shelf entry (catalog id D128) and content pack.
