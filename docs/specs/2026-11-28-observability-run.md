# observability-run-LAB spec

**Status:** draft → agreed when owner approves   **Owner:** cmuir

## Goal
A standalone Demo-tier lab, airline-themed (Ping Air persona, no real tenants), with one job: you run an agent (type a traveller request or pick a chip, then Send) and see **what each layer logged for that run** — agent, gateway, authorize, resource — in one honest pane. It is the observability-focused companion to appfire-agent-governance-LAB, stripped to "run → see the logs".

## Shape
- New repo `curtismu7/observability-run-LAB`, Demo tier, port **7848**, Mock + Real.
- Mock: simulated agent run; the lab's own mock computes each layer's log lines, decisions and tokens (labelled simulated).
- Real: when PingOne env settings are configured (worker client, agent gateway URL/audience/scope), the run goes through the real gateway and the pane shows the real per-layer records with the lab's honesty rules (information is not a pass; nothing invented).
- One screen: left = agent column (guided chips + a free-text tool call box + Call), right = evidence pane with the per-layer log table, chain and tokens. (Amended 2026-11-28 during the build: the request surface is the tool call, not a chat box — the run's evidence is per-tool-call either way.) Same visual language as the family (shell bar, simulation banner, cards).

## Acceptance criteria (runnable checks)
1. `GET /api/health` returns `demo-health/1`.
2. Mock run: POST a traveller request → response contains per-layer log entries (agent, gateway, authorize, resource) each with a decision (ALLOW/STEP_UP/DENY) and the raw line; UI renders them in the Logs tab.
3. Every page shows the simulation banner first; Mock-issued tokens are labelled simulated.
4. Mode toggle visible on the page; with no Real settings, Real is offered as "configure these env vars" (never a fake).
5. `npm run doctor` passes; `node --test test/*.test.js` green on Node 26 with real counts pasted.
6. Conformance gate: `node ~/Development/demo-kit-base/scripts/conformance.mjs <repo> --new --tier=Demo` → no FAIL.
7. Browser proof via the proxy URL: run a chip, see logs, screenshot at desktop and 375px.

## Unhappy paths
- Empty input → 400 fixed-shape error, UI inline message, no run.
- Hostile/oversized input (long string, HTML) → rejected/escaped, no injection into the log pane.
- Real mode with missing/invalid settings → mode stays mock with an honest "not configured" status; never a fake success.
- Gateway down/slow in Real → fail-closed with a visible error; the run is not logged as a success.
- Reset → clears the run history and returns to the empty state.

## Out of scope
- No story mode, no A2A, no HITL approval phone, no use-case catalog beyond a small airline chip set.
- No SIEM/Loki export (that is observability-LAB's job).

## Protected / must not break
- Loopback-only bind, Host check, same-origin writes; Docker publishes 127.0.0.1:7848 only.
- No real outbound calls in Mock (netguard with self-test); tokens shown raw but labelled; secrets write-only.
- Theme tokens only, no purple, usable at 375px; no AI attribution anywhere.

## Verification plan
1. Unit/integration: `node --test` (server) + vitest (web) green.
2. Conformance gate clean.
3. Playwright browser drive through the lab-proxy URL, screenshots reviewed.
4. Owner says go before any release/shelf publish.
