# Console-first integration spec

**Status:** candidate in final verification, **Tier 2**  **Owner:** curtismu7 (start approved 2026-12-08; commit/push/PR/merge authorized 2026-12-10 after verification; no deploy or submodule pin)

## Goal
Open Ping Air's agent journey on the published shared `ConsoleViews`, with **Show details** opening the existing Agent + Evidence page on the same mounted agent, conversation and run. Mock evidence stays simulated; Real remains the existing gateway call, fully stub-tested here.

## Acceptance criteria (each has a runnable check)
1. Console renders the lab's title/explanation, four steps, API guide, request-flow diagram, four existing prompts, Chat, Agent activity and shared Active Tokens. As corrected by the 2026-12-09 Console standard, ordinary mounted presets fill visibly and then use the composer's existing Send once; they do not bypass it through a separate engine. Editing during the fill completes the requested preset and cancels automatic Send, leaving the completed prompt for an explicit edited Send. Successful presets retain their used state; an exact restored failed draft stays selected until edited. No run fabricates a token or trace.
2. Show details and Console view preserve the agent component, draft, turns and run; no switch calls the API. Details retains all five Evidence views, Decision, GatewayTrace and RunObs. In Console, the starter or Conversation occupies Chat's growing scroll region and the prompt, Step and Send stay in the dock at Chat's bottom edge on desktop and phone. Browser geometry—not only the working-row dimensions—must prove this.
3. The existing Mock/Real control, theme, font size, Present and Talk track remain available in both views; desktop and phone Reset perform the shared Start over and clear the conversation and evidence without replaying a run.
4. Before a run, after Start over and after a mode change, the diagram shows the actual actors and neutral future route, never an empty text box or invented verdict/token/hop. The current merged kit must gain that behavior canonically first.
5. Kit files must remain copied byte-for-byte from the reconciled AI-DEMO-Standalone `fix/console-final-current` candidate in this coordinated change, with required pins regenerated after the files are final. These are coordinated repairs to the shared kit and its consumer, published only after fresh independent exact-diff reviews and green exact-head CI in both repositories. The byte-synchronized candidate supplies compact desktop and phone geometry, the neutral pre-run graph and browser-faithful fitting. The required shared Story dependency takes `web/src/story/`; the lab's unchanged talk-track implementation moves to `web/src/talk-track/`. No Story mode is enabled in Console. Existing evidence, trace and observability provenance, redaction and mode rules remain intact.
6. A 403 refusal still displays its reported deny hop/reasons. Real's `export every booking on file` preset first opens a separate confirmation dialog explaining the no-arguments `tools/call`; Cancel, Escape and Reset send nothing and preserve (or, for Reset, clear) the draft. Only explicit confirmation sends it. A Real preset other than `flights__export_all_bookings` is refused locally with ERROR in the conversation, Details and replay: no confirmation, gateway request, run id or call hop is invented. A confirmed export whose listing contains its name retains the completed `tools/list` evidence and the explicit unsent-call ERROR, never an extra call hop. Reset or a subsequent run clears that terminal outcome. Parse failures and text the interpreter cannot read begin no run. Concurrent Send/preset attempts cannot start duplicate runs. A failing Real stub surfaces its actual message and does not invent success.
7. Full server/web/script tests, build, doctor, pins, security and content gates pass on Node 26. A fresh throwaway Docker image boots in isolated Mock; Chromium verifies Console/Details continuity, forms, activity disclosures, collapse/resize, Reset, empty/error/refusal, desktop/phone light/dark at 1600 and 375px with no horizontal overflow or runtime errors. Independent exact-diff reviews precede both ready PRs; the owner authorized merging only after the verified exact heads are green.

## Unhappy paths
- No run, missing recorded exchange, and Real with no token: honest empty evidence, not fabricated evidence.
- An upstream refusal, invalid response or text that cannot be interpreted never becomes an unrelated tool call.
- Rapid repeated submissions are busy-locked; a switch or Reset invalidates stale evidence rather than replaying anything.
- Blocked browser storage still permits Console/Details navigation.

## Out of scope
No hand-built Console or token viewer; no live tenant/gateway/model calls, tenant objects, credentials, unrelated layout changes, deployment or AI-DEMO-Standalone submodule pin. Publication stays scoped to the verified commits in both worktrees and follows the owner's 2026-12-10 commit/push/PR/merge authorization; unrelated PR #14 remains untouched.

## Protected / must not break
The four use cases and interpreter; existing gateway trace and per-layer observability evidence; Mock default and unavailable-Real refusal; non-agent pages and persistent lab shell controls. No vendored copy is hand-edited.

## Verification plan
Tests first. Run focused then complete suites and builds on the Air when its load guard permits; a declined job may use the documented local fallback, with that disclosed. Use only Mock and in-process/loopback Real stubs. Inspect captured browser screenshots. Save immutable diffs for independent review of the shared repair and lab integration. The owner authorized commit/push/PR/merge on 2026-12-10 after green verification; deployment and submodule pinning remain separate approvals.
