import "@testing-library/jest-dom/vitest";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

// The Forensics tab: the timeline answers who / what / where / when, the filters re-query, and a row opens the run's
// full evidence. All lab data is mocked; the tab's own logic is what is under test.
const get = vi.fn();
const post = vi.fn();
vi.mock("../lib/api.js", () => ({
  get: (...a) => get(...a),
  post: (...a) => post(...a),
}));

import Forensics from "./Forensics.jsx";

const RUNS = [
  { id: "call-aaa", kind: "call", source: "mock", startedAt: "2026-11-29T10:02:00Z", endedAt: "2026-11-29T10:02:00Z", who: "elena.novak · agent", person: "elena.novak", caller: "agent", tool: "flights__export_all_bookings", incident: true, outcome: "incident", where: "privilege @ aggregate" },
  { id: "call-bbb", kind: "call", source: "mock", startedAt: "2026-11-29T10:01:00Z", endedAt: "2026-11-29T10:01:00Z", who: "elena.novak · agent", person: "elena.novak", caller: "agent", tool: "flights__book_flight", incident: false, outcome: "allowed", where: "privilege @ aggregate" },
  { id: "call-ccc", kind: "call", source: "mock", startedAt: "2026-11-29T10:00:00Z", endedAt: "2026-11-29T10:00:00Z", who: "elena.novak · traveller", person: "elena.novak", caller: "traveller", tool: "flights__list_trips", incident: false, outcome: "allowed", where: "privilege @ flights" },
];
const okRuns = (runs = RUNS) => ({ ok: true, status: 200, data: { runs, count: runs.length, skippedCorrupt: 0, note: "Every row is masked…" } });

beforeEach(() => { get.mockReset(); post.mockReset(); get.mockResolvedValue(okRuns()); try { window.location.hash = ""; } catch { /* none */ } });

describe("Forensics tab", () => {
  test("the timeline answers who, what, where, when for every kept run", async () => {
    render(<Forensics />);
    const table = await screen.findByTestId("forensics-table");
    expect(within(table).getAllByRole("row")).toHaveLength(RUNS.length + 1); // + header
    const incidentRow = within(table).getByText(/export_all_bookings/).closest("tr");
    expect(incidentRow).toHaveTextContent("STOLEN DATA");
    expect(incidentRow).toHaveTextContent("privilege @ aggregate");
    expect(incidentRow).toHaveTextContent("2026-11-29T10:02:00Z");
    expect(incidentRow).toHaveAttribute("data-incident");
  });

  test("changing a filter re-queries with it; the count says how many matched", async () => {
    render(<Forensics />);
    await screen.findByTestId("forensics-table"); // initial load consumes the default mock
    get.mockResolvedValueOnce(okRuns([RUNS[0]])); // the filtered re-query answers 1 run
    fireEvent.change(screen.getByLabelText("Filter by outcome"), { target: { value: "incident" } });
    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/gateway/runs?outcome=incident"));
    await waitFor(() => expect(screen.getByTestId("forensics-count")).toHaveTextContent("1 run(s) matched"));
  });

  test("opening a row loads that run's evidence: who/what/where/when, the incident note, and the trace", async () => {
    get.mockImplementation((p) => {
      if (p.startsWith("/api/gateway/runs/")) {
        return Promise.resolve({ ok: true, status: 200, data: {
          id: "call-aaa", kind: "call", source: "mock", incident: true,
          timeline: { who: "elena.novak · agent", person: "elena.novak", tool: "flights__export_all_bookings", where: "privilege @ aggregate", startedAt: "2026-11-29T10:02:00Z", endedAt: "2026-11-29T10:02:00Z", outcome: "incident" },
          record: { runId: "call-aaa", rows: [] }, hops: [], trace: { request: {}, response: { status: 200 }, decisions: [] },
        } });
      }
      return Promise.resolve(okRuns());
    });
    render(<Forensics />);
    fireEvent.click(await screen.findByTestId("forensics-open-call-aaa"));
    const detail = await screen.findByTestId("forensics-detail");
    expect(within(detail).getByTestId("forensics-facts")).toHaveTextContent(/elena\.novak/i);
    expect(within(detail).getByTestId("forensics-incident-note")).toHaveTextContent(/door was left open on purpose/i);
    expect(within(detail).getByTestId("gateway-trace")).toBeInTheDocument();
    fireEvent.click(within(detail).getByTestId("forensics-back"));
    await waitFor(() => expect(screen.getByTestId("forensics-table")).toBeInTheDocument());
  });

  test("a run that is gone answers with the lab's own words and a way back", async () => {
    get.mockImplementation((p) => p.startsWith("/api/gateway/runs/")
      ? Promise.resolve({ ok: true, status: 200, data: { record: null, message: "That run is no longer kept." } })
      : Promise.resolve(okRuns()));
    render(<Forensics />);
    fireEvent.click(await screen.findByTestId("forensics-open-call-aaa"));
    expect(await screen.findByTestId("forensics-gone")).toHaveTextContent(/no longer kept/i);
    expect(screen.getByTestId("forensics-back")).toBeInTheDocument();
  });

  test("empty history: the tab says so and never shows a fake table", async () => {
    get.mockResolvedValueOnce(okRuns([]));
    render(<Forensics />);
    expect(await screen.findByTestId("forensics-empty")).toHaveTextContent(/No runs kept yet/i);
    expect(screen.queryByTestId("forensics-table")).toBeNull();
  });

  test("the incident control posts confirm:true and says what the lab answered", async () => {
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { open: true, seconds: 60, note: "Simulated incident window open for 60s." } });
    render(<Forensics />);
    fireEvent.click(await screen.findByTestId("forensics-incident"));
    expect(post).toHaveBeenCalledWith("/api/gateway/incident", { confirm: true });
    expect(await screen.findByTestId("forensics-incident-state")).toHaveTextContent(/window open for 60s/i);
  });
});
