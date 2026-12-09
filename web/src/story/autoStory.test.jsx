// useAutoStory (vitest + Testing Library + jsdom; runs where shared/story is vendored, web/src/story/). The hook the kit calls: the Demo | Story control,
// the walk on a page that implements the view interface, Exit back to the starting view, and no run started by a view switch.
import { render, screen, act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useState } from "react";
import useAutoStory from "./useAutoStory";

const SITE = { story: { header: "Fixture Air: an agent that books trips", lead: "Ask the assistant and see which systems decide." } };
const PROMPTS = [{ id: "p1", text: "What is my balance?", outcome: "allowed" }];
const visible = (el) => !el.closest("[hidden]");

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); vi.spyOn(window, "scrollBy").mockImplementation(() => {}); });
afterEach(() => { document.getElementById("story-style")?.remove(); document.querySelectorAll(".story-hl,.story-bub,.story-slide,.story-rail,.story-proof").forEach((e) => e.remove()); vi.restoreAllMocks(); });

function Lab({ start = "site", log, modeKnown = true, mode = "mock", noMode = false }) {
  const [view, setView] = useState(start);
  const [busy] = useState(false);
  const api = { view, setView: (v) => { log.views.push(v); setView(v); }, sendPrompt: (t) => log.sent.push(t), answerHold: () => {}, runHops: () => [], busy, held: false, mode: noMode ? undefined : mode, modeKnown };
  const auto = useAutoStory({ labId: "fixture", site: SITE, prompts: PROMPTS, api, overrides: null, isVisible: visible });
  return (
    <div>
      <header className="shell-bar">
        <button type="button" data-testid="story-on" onClick={() => auto.demoStory.onChange("story")}>Story</button>
        <span data-testid="story-value">{auto.demoStory.value}</span>
      </header>
      <span data-testid="view">{view}</span>
      <button type="button" data-testid="go-details" onClick={() => setView("details")}>details</button>
      <div data-testid="site-panel" hidden={view === "details"}><textarea data-testid="composer-input" /><button type="button" data-testid="composer-send">Send</button></div>
      {auto.bar}
    </div>
  );
}

test("Story starts from top-menu T2's value, walks from the opening slide, and Exit returns to the starting view without running anything", async () => {
  const log = { views: [], sent: [] };
  render(<Lab log={log} />);
  expect(screen.getByTestId("story-value")).toHaveTextContent("demo");
  expect(screen.queryByTestId("story-bar")).toBeNull();
  await act(async () => { screen.getByTestId("story-on").click(); });
  await waitFor(() => expect(screen.getByTestId("story-bar")).toBeInTheDocument());
  expect(screen.getByTestId("story-simulated")).toBeInTheDocument();
  expect(document.querySelector(".story-slide .header")).toHaveTextContent("Fixture Air: an agent that books trips");
  await act(async () => { screen.getByTestId("story-next").click(); });
  await waitFor(() => expect(document.querySelector(".story-slide h1")).toHaveTextContent("A guided walk-through"));
  // the visitor moves to details while Story runs; Exit puts them back where they started
  await act(async () => { screen.getByTestId("go-details").click(); });
  expect(screen.getByTestId("view")).toHaveTextContent("details");
  await act(async () => { screen.getByTestId("story-exit").click(); });
  await waitFor(() => expect(screen.getByTestId("story-value")).toHaveTextContent("demo"));
  expect(screen.queryByTestId("story-bar")).toBeNull();
  expect(screen.getByTestId("view")).toHaveTextContent("site");
  expect(log.views).toEqual(["site"]);
  expect(log.sent).toEqual([]);
});

test("?story=1 starts it, and the question is filled in on the consumer view for the viewer to send", async () => {
  window.history.replaceState(null, "", "/?story=1");
  const log = { views: [], sent: [] };
  render(<Lab log={log} />);
  await waitFor(() => expect(screen.getByTestId("story-bar")).toBeInTheDocument());
  for (let i = 0; i < 3; i += 1) await act(async () => { screen.getByTestId("story-next").click(); });
  await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("What is my balance?"));
  expect(log.sent).toEqual([]);
  window.history.replaceState(null, "", "/");
});

test("Story never starts before the lab knows its mode (a remembered Story on a Real lab waits for /api/info)", async () => {
  window.history.replaceState(null, "", "/?story=1");
  const log = { views: [], sent: [] };
  const { rerender } = render(<Lab log={log} modeKnown={false} noMode />);
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  expect(screen.queryByTestId("story-bar")).toBeNull();
  rerender(<Lab log={log} modeKnown mode="real" />);
  await waitFor(() => expect(screen.getByTestId("story-bar")).toBeInTheDocument());
  expect(screen.queryByTestId("story-simulated")).toBeNull();   // started in Real: no simulated slide
  window.history.replaceState(null, "", "/");
});

test("Story refuses a mode it was never told: modeKnown with no mode (or an unknown one) does not start it", async () => {
  window.history.replaceState(null, "", "/?story=1");
  const log = { views: [], sent: [] };
  for (const mode of ["none", null, "", "demo"]) {
    const { unmount } = render(<Lab log={log} modeKnown mode={mode} noMode={mode === "none"} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screen.queryByTestId("story-bar")).toBeNull();
    unmount();
  }
  window.history.replaceState(null, "", "/");
});
