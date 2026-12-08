# Console run-data preparation spec

**Status:** built; Console wiring blocked (2026-12-07)  **Owner:** curtismu7

## Goal
Prepare the existing Agent run's API response for the future shared `ConsoleViews`, keeping today's Details view unchanged. The ship-room contract is `AI-DEMO-Standalone/docs/HANDOFF-2026-12-07-console-view.md` section 2B and `docs/specs/2026-12-07-console-first-standard.md`.

## Acceptance criteria
1. `consolePrompts()` returns the four existing prompt cases verbatim, split into the existing "What to type" and "Try a case that stops" groupings; the latter retains its DENY intent.
2. For a Mock call, `consoleDataOf(response)` uses the same `hops` array the response supplied to Details; it derives its mode from the recorded trace, and its trace is the recorded exchange in the existing `GatewayTrace` shape. Its `run` carries the run id, run key, mode and those hops for `ConsoleViews`.
3. A denial projects the reported deny hop and its recorded reasons, not an invented policy name.
4. A Real call made against a stub gateway demonstrates the same data source, refusal and scrubbed credential evidence as the existing route, and never marks Real inferred evidence as checked.
5. The run has no JWT. `tokens` is empty and `tokensEmpty` says so plainly for Mock and Real; a gateway agent-key marker is never treated as a token.
6. A missing run or missing exchange produces empty data, not a fabricated trace.
7. Each runs against Node 26 using `node --test`; the package test script arrives at zero failures in the server, web and script tests. Mock browser checks demonstrate the untouched Details path.

## Unhappy paths
- A refusal is a completed run, including its HTTP 403 response, deny hops and run id.
- Real upstream has an injected refusal that echoes a synthetic key; no raw key may survive the projection.
- A trace carrying no request or response has no displayed exchange.
- An empty run has no hops, tokens or run id.
- Console cannot be wired while a coordinator-named committed `ConsoleViews` is unavailable: **BLOCKED: kit, ConsoleViews not published**.

## Out of scope
- Console JSX or CSS, a view switch, view persistence, a hand-built Console, vendoring the unfinished kit, re-pinning existing kits, or changing Details rendering.
- Live tenant/gateway/Real calls; dependencies or lockfile upgrades; existing unrelated standards drift; deployment or a submodule pin.

## Protected / must not break
The existing four cases' text, callers, tools, arguments and natural-language matching; Details' hops, trace, refusal and RunObs lookup; scrubbed agent keys; Mock default with no environment file.

## Verification plan
Focused Mock and stubbed Real tests, actual Real route coverage, the full package tests, build, doctor, pins, secret scans and the agent-standard report; Docker build/file-free Mock boot; Details-only Mock browser checks in light/dark and 1600/375px. Air unavailable: run heavy checks locally one at a time and disclose that. Independent exact-diff reviewer, then an unmerged PR. Console view-switch and 29.1–29.9 browser checks remain blocked with the kit. Owner go is required before any deployment.
