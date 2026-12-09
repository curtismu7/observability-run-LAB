# Console-first integration spec

**Status:** draft, **Tier 2**  **Owner:** curtismu7 (start approved 2026-12-08; publication and merging of the two candidate PRs authorized in the task checkpoint; no deployment or submodule pin)

## Goal
Open Larkspur Air's agent journey on the published shared `ConsoleViews`, with **Show details** opening the existing Agent + Evidence page on the same mounted agent, conversation and run. Mock evidence stays simulated; Real remains the existing gateway call, fully stub-tested here.

## Acceptance criteria (each has a runnable check)
1. Console renders the lab's title/explanation, four steps, API guide, request-flow diagram, four existing prompts, Chat, Agent activity and shared Active Tokens. Prompts fill then send exactly once; typed text needs Send. No run fabricates a token or trace.
2. Show details and Console view preserve the agent component, draft, turns and run; no switch calls the API. Details retains all five Evidence views, Decision, GatewayTrace and RunObs.
3. The existing Mock/Real control, theme, font size, Present and Talk track remain available in both views; desktop and phone Reset perform the shared Start over and clear the conversation and evidence without replaying a run.
4. Before a run, after Start over and after a mode change, the diagram shows the actual actors and neutral future route, never an empty text box or invented verdict/token/hop. The current merged kit must gain that behavior canonically first.
5. Kit files are copied byte-for-byte from the final reconciled AI-DEMO-Standalone candidate (base `7b3036899d48992fde0a201fb37f1a0e9fbbf03b` plus the reviewed passport-evidence and pin corrections), with every required pin regenerated and tested. The required shared Story dependency takes `web/src/story/`; the lab's unchanged talk-track implementation moves to `web/src/talk-track/`. No Story mode is enabled in Console. Existing evidence, trace and observability provenance, redaction and mode rules remain intact.
6. A 403 refusal still displays its reported deny hop/reasons. Parse failures and text the interpreter cannot read begin no run. Concurrent Send/preset attempts cannot start duplicate runs. A failing Real stub surfaces its actual message and does not invent success.
7. Full server/web/script tests, build, doctor, pins, security and content gates pass on Node 26. A fresh throwaway Docker image boots in isolated Mock; Chromium verifies Console/Details continuity, forms, activity disclosures, collapse/resize, Reset, empty/error/refusal, desktop/phone light/dark at 1600 and 375px with no horizontal overflow or runtime errors. Independent exact-diff review precedes a ready, green, unmerged lab PR.

## Unhappy paths
- No run, missing recorded exchange, and Real with no token: honest empty evidence, not fabricated evidence.
- An upstream refusal, invalid response or text that cannot be interpreted never becomes an unrelated tool call.
- Rapid repeated submissions are busy-locked; a switch or Reset invalidates stale evidence rather than replaying anything.
- Blocked browser storage still permits Console/Details navigation.

## Out of scope
No hand-built Console or token viewer; no live tenant/gateway/model calls, tenant objects, credentials, unrelated layout changes, deployment or AI-DEMO-Standalone submodule pin. Merging is limited to the two authorized candidate PRs after exact-head review and green CI.

## Protected / must not break
The four use cases and interpreter; existing gateway trace and per-layer observability evidence; Mock default and unavailable-Real refusal; non-agent pages and persistent lab shell controls. No vendored copy is hand-edited.

## Verification plan
Tests first. Run focused then complete local checks sequentially because the Air is unreachable and local load is high. Use only Mock and in-process/loopback Real stubs. Inspect captured browser screenshots. Save immutable diffs for independent review of the shared repair and lab integration. Owner authorization is separately required for publication beyond draft PRs, deployment or pinning.
