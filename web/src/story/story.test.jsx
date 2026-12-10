// Story overlay, toggle and bar (vitest + Testing Library + jsdom). Run where the folder is vendored (web/src/story/).
import { render, screen, fireEvent, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import StoryToggle, { readView, storyKey, useStoryView } from "./StoryToggle";
import StoryBar from "./StoryBar";
import { createOverlay } from "./overlay";

beforeEach(() => { localStorage.clear(); vi.spyOn(window, "scrollBy").mockImplementation(() => {}); document.documentElement.style.cssText = ""; document.body.innerHTML = ""; document.querySelectorAll(".story-hl,.story-bub,.story-slide,.story-rail,.story-proof").forEach((e) => e.remove()); });
const made = [];
const mk = (opts) => { const o = createOverlay(opts); made.push(o); return o; };   // every overlay is destroyed after its test: a live one keeps listening for resize
afterEach(() => { made.splice(0).forEach((o) => o.destroy()); document.getElementById("story-style")?.remove(); vi.restoreAllMocks(); });

describe("createOverlay: run receipt slide", () => {
  const base = { title: "What this run left behind", lead: "From the logs.", verdict: "Excerpt.", style: "receipt" };
  test("both columns become time-ordered rows with an origin tag and a total that counts the tags", () => {
    const o = mk();
    o.slide({ ...base,
      colA: { heading: "Allowed", lines: ["14:02:07.100  gateway  [logged]  permit book_flight", "14:03:15  approval  [reply]  approved"] },
      colB: { heading: "Refused", lines: ["14:02:11.500  gateway  [logged]  refused: budget cap", "14:02:40  partner  [simulated]  hop run by the mock"] } });
    const rows = [...document.querySelectorAll(".receipt tbody tr")];
    expect(rows.map((r) => r.querySelector("td.t").textContent)).toEqual(["14:02:07.100", "14:02:11.500", "14:02:40", "14:03:15"]);
    expect(rows.map((r) => r.querySelector(".tag").textContent)).toEqual(["Logged", "Logged", "Simulated", "Reply"]);
    expect(document.querySelector(".receipt tfoot").textContent).toBe("2 logged · 1 simulated · 1 reply · 0 not logged");
    expect(document.querySelector(".receipt caption").textContent).toBe("Run receipt");
    expect(document.querySelector(".cols")).toBeNull();
  });
  test("an unparsed row between timed rows does not break the time order (it keeps its own place)", () => {
    const o = mk();
    o.slide({ ...base, colA: { heading: "A", lines: ["14:05:00  gateway  [logged]  a", "No allowed row was recorded for this run."] }, colB: { heading: "B", lines: ["14:01:00  gateway  [logged]  b", "14:03:00  gateway  [logged]  c"] } });
    const rows = [...document.querySelectorAll(".receipt tbody tr")];
    expect(rows.map((r) => r.querySelector("td.t").textContent)).toEqual(["14:01:00", "", "14:03:00", "14:05:00"]);
  });
  test("a line that does not parse stays as a plain row with no tag, and is never dropped", () => {
    const o = mk();
    o.slide({ ...base, colA: { heading: "A", lines: ["No allowed row was recorded for this run."] }, colB: { heading: "B", lines: ["14:00:00  gateway  [logged]  x"] } });
    const rows = [...document.querySelectorAll(".receipt tbody tr")];
    expect(rows).toHaveLength(2);
    expect(rows.some((r) => r.textContent.includes("No allowed row") && !r.querySelector(".tag"))).toBe(true);
  });
  test("text goes in as text: markup in a log line is not parsed", () => {
    const o = mk();
    o.slide({ ...base, colA: { heading: "A", lines: ["14:00:00  gateway  [logged]  <img src=x onerror=alert(1)>"] }, colB: { heading: "B", lines: ["14:00:01  gateway  [logged]  ok"] } });
    expect(document.querySelector(".receipt img")).toBeNull();
    expect(document.querySelector(".receipt").textContent).toContain("<img src=x");
  });
  test("a slide with no style is still the two columns", () => {
    const o = mk();
    o.slide({ title: "t", lead: "l", verdict: "v", colA: { heading: "A", lines: ["a"] }, colB: { heading: "B", lines: ["b"] } });
    expect(document.querySelectorAll(".cols .col")).toHaveLength(2); expect(document.querySelector(".receipt")).toBeNull();
  });
});

describe("createOverlay: chapter rail", () => {
  const scenes = [{ key: "ma1", label: "Front door", weight: 2 }, { key: "ma2", label: "Booking" }, { key: "ma3", label: "Tool list", weight: 3 }];
  test("done scenes are full, the current one fills by step, later ones are empty, and the current scene is named with the elapsed time", () => {
    const o = mk(); o.rail({ scenes, index: 1, step: 1, steps: 4, elapsed: "04:12" });
    const fills = [...document.querySelectorAll(".story-rail .story-rail-seg i")].map((i) => i.style.transform);
    expect(fills).toEqual(["scaleX(1)", "scaleX(0.25)", "scaleX(0)"]);
    expect(document.querySelector(".story-rail .story-rail-now").textContent).toBe("Scene 2 of 3 · Booking04:12");
    expect(document.querySelectorAll(".story-rail .story-rail-seg")[1].getAttribute("aria-current")).toBe("step");
    expect(document.querySelectorAll(".story-rail .story-rail-seg")[0].style.flex).toBe("2 1 0px");
  });
  test("it survives a caption, a slide and a clear, and is removed by rail() with no scenes", () => {
    const o = mk(); o.rail({ scenes, index: 0, step: 0, steps: 1 });
    o.cap({ n: 1, total: 1, title: "t", text: "x" }); o.clear();
    expect(document.querySelector(".story-rail")).not.toBeNull();
    o.slide({ title: "t", lead: "l", verdict: "v", colA: { heading: "A", lines: ["a"] }, colB: { heading: "B", lines: ["b"] } }); o.clear();
    expect(document.querySelector(".story-rail")).toBeNull();
    o.rail(null); expect(document.querySelector(".story-rail")).toBeNull();
  });
  test("redrawing replaces the rail rather than stacking; an out-of-range index and a zero step total are clamped; destroy removes it", () => {
    const o = mk(); o.rail({ scenes, index: 0, step: 0, steps: 0 }); o.rail({ scenes, index: 99, step: 9, steps: 3 });
    expect(document.querySelectorAll(".story-rail")).toHaveLength(1);
    expect(document.querySelector(".story-rail .story-rail-now").textContent).toContain("Scene 3 of 3");
    expect(document.querySelectorAll(".story-rail .story-rail-seg i")[2].style.transform).toBe("scaleX(1)");
    o.destroy(); expect(document.querySelector(".story-rail")).toBeNull();
  });
  test("the red box and the bubble stop at the rail's top edge, never under it", () => {
    document.body.innerHTML = '<div id="t"></div>';
    const t = document.getElementById("t"); t.getBoundingClientRect = () => ({ left: 100, top: 100, width: 300, height: 700, right: 400, bottom: 800 });
    const o = mk(); o.rail({ scenes, index: 0, step: 0, steps: 1 });
    document.querySelector(".story-rail").getBoundingClientRect = () => ({ height: 70 });
    o.cap({ n: 1, total: 1, title: "t", text: "x", target: "#t" });
    // jsdom's window is 768 high: the box ends at 768 - 70 (+5 ring) = 703, not 773
    expect(parseFloat(document.querySelector(".story-hl").style.top) + parseFloat(document.querySelector(".story-hl").style.height)).toBe(703);
  });
  test("a target wholly under the rail has no highlight, and scroll margins are put back", () => {
    document.body.innerHTML = '<div id="t"></div>';
    const t = document.getElementById("t"); t.getBoundingClientRect = () => ({ left: 100, top: 740, width: 300, height: 60, right: 400, bottom: 800 });
    const o = mk(); o.rail({ scenes, index: 0, step: 0, steps: 1 });
    document.querySelector(".story-rail").getBoundingClientRect = () => ({ height: 70 });
    o.cap({ n: 1, total: 1, title: "t", text: "x", target: "#t" });
    expect(document.querySelector(".story-hl")).toBeNull();
    expect(t.style.scrollMarginBottom).toBe(""); expect(t.style.scrollMarginTop).toBe("");
  });
  test("a label is text, not markup", () => {
    const o = mk(); o.rail({ scenes: [{ key: "x", label: "<b>x</b>" }], index: 0, step: 0, steps: 1 });
    expect(document.querySelector(".story-rail b")).toBeNull();
  });
  test("a live rail lifts the Story bar and page dock, hides under slides, and restores html exactly when removed", async () => {
    document.documentElement.style.paddingBottom = "7px";
    const o = mk(); o.rail({ scenes, index: 0, step: 1, steps: 2 });
    let railHeight = 0; document.querySelector(".story-rail").getBoundingClientRect = () => ({ height: railHeight });
    railHeight = 70; window.dispatchEvent(new Event("resize")); await new Promise((r) => setTimeout(r, 40));
    expect(document.documentElement.style.getPropertyValue("--story-rail-h")).toBe("70px");
    expect(document.documentElement.style.paddingBottom).toBe("calc(7px + var(--story-rail-h))");
    expect(document.getElementById("story-style").textContent).toMatch(/@media \(prefers-reduced-motion:reduce\)\{\.story-rail \.story-rail-seg i\{transition:none/);
    o.slide({ title: "t", lead: "l", verdict: "v", colA: { heading: "A", lines: ["a"] }, colB: { heading: "B", lines: ["b"] } });
    expect(document.querySelector(".story-rail")).toBeNull();
    o.rail({ scenes, index: 0, step: 1, steps: 2 }); o.cap({ n: 1, total: 1, title: "t", text: "x" }); expect(document.querySelector(".story-rail")).not.toBeNull();
    o.rail(null); expect(document.documentElement.style.getPropertyValue("--story-rail-h")).toBe(""); expect(document.documentElement.style.paddingBottom).toBe("7px");
  });
  test("rail removal restores original inline shorthand, longhands, priorities and custom property exactly", () => {
    const html = document.documentElement;
    html.style.cssText = "padding: 1px 2px 7px !important; --story-rail-h: 3px !important";
    const before = ["padding", "padding-top", "padding-right", "padding-bottom", "padding-left", "--story-rail-h"].map((name) => [name, html.style.getPropertyValue(name), html.style.getPropertyPriority(name)]);
    const o = mk(); o.rail({ scenes, index: 0, step: 1, steps: 2 });
    expect(html.style.paddingBottom).toContain("var(--story-rail-h)"); o.rail(null);
    expect(before.map(([name]) => [name, html.style.getPropertyValue(name), html.style.getPropertyPriority(name)])).toEqual(before);
    html.style.cssText = "";
    const plain = mk(); plain.rail({ scenes, index: 0, step: 1, steps: 2 }); plain.rail(null); expect(html.style.cssText).toBe("");
  });
  test("a recorded rail returns on the first caption after a slide without drawing rail again", () => {
    const o = mk({ follow: false });
    o.rail({ scenes, index: 0, step: 1, steps: 2 });
    expect(document.querySelector(".story-rail")).not.toBeNull();
    o.slide({ title: "t", lead: "l", verdict: "v", colA: { heading: "A", lines: ["a"] }, colB: { heading: "B", lines: ["b"] } });
    expect(document.querySelector(".story-rail")).toBeNull();
    o.cap({ n: 1, total: 1, title: "t", text: "x" });
    expect(document.querySelector(".story-rail")).not.toBeNull();
    expect(document.querySelector(".story-rail .story-rail-now").textContent).toBe("Scene 1 of 3 · Front door");
  });
  test("a recorded rail leaves the page dock and rail-height property exactly alone", () => {
    const html = document.documentElement;
    html.style.cssText = "padding: 1px 2px 7px !important; --story-rail-h: 3px !important";
    const before = html.style.cssText;
    const o = mk({ follow: false });
    o.rail({ scenes, index: 0, step: 1, steps: 2 });
    document.querySelector(".story-rail").getBoundingClientRect = () => ({ height: 70 });
    o.cap({ n: 1, total: 1, title: "t", text: "x" });
    expect(html.style.cssText).toBe(before);
    o.rail(null); o.destroy();
    expect(html.style.cssText).toBe(before);
  });
  test("redraws do not compound inherited CSS bottom padding", async () => {
    const style = document.createElement("style"); style.textContent = "html { padding-bottom: 9px !important; }"; document.head.append(style);
    try {
      const o = mk();
      const drawRail = () => { o.rail({ scenes, index: 0, step: 1, steps: 2 }); document.querySelector(".story-rail").getBoundingClientRect = () => ({ height: 70 }); o.cap({ n: 1, total: 1, title: "t", text: "x" }); };
      drawRail(); expect(document.documentElement.style.paddingBottom).toBe("calc(9px + var(--story-rail-h))");
      drawRail(); expect(document.documentElement.style.paddingBottom).toBe("calc(9px + var(--story-rail-h))");
      window.dispatchEvent(new Event("resize")); await new Promise((r) => setTimeout(r, 40));
      expect(document.documentElement.style.paddingBottom).toBe("calc(9px + var(--story-rail-h))");
      expect(document.documentElement.style.getPropertyPriority("padding-bottom")).toBe("");
      o.rail(null); expect(document.documentElement.style.cssText).toBe("");
    } finally { style.remove(); }
  });
  test("rail internals do not inherit generic shell seg or now classes", () => {
    mk().rail({ scenes, index: 0, step: 1, steps: 2 });
    expect(document.querySelector(".story-rail .seg")).toBeNull(); expect(document.querySelector(".story-rail .now")).toBeNull();
    expect(document.querySelectorAll(".story-rail .story-rail-seg")).toHaveLength(3);
    expect(document.querySelector(".story-rail .story-rail-now")).not.toBeNull();
  });
  test("a slide followed by clear still leaves its chapter rail hidden until the next bubble redraws it", () => {
    const o = mk(); o.rail({ scenes, index: 0, step: 1, steps: 2 });
    o.slide({ title: "t", lead: "l", verdict: "v", colA: { heading: "A", lines: ["a"] }, colB: { heading: "B", lines: ["b"] } });
    o.clear(); expect(document.querySelector(".story-rail")).toBeNull(); expect(document.documentElement.style.getPropertyValue("--story-rail-h")).toBe("");
    document.documentElement.style.setProperty("--story-rail-h", "3px"); const p = mk(); p.rail({ scenes, index: 0, step: 1, steps: 2 });
    p.slide({ title: "t", lead: "l", verdict: "v", colA: { heading: "A", lines: ["a"] }, colB: { heading: "B", lines: ["b"] } });
    expect(document.documentElement.style.getPropertyValue("--story-rail-h")).toBe("3px");
    p.cap({ n: 1, total: 1, title: "t", text: "x" }); p.rail(null); expect(document.documentElement.style.getPropertyValue("--story-rail-h")).toBe("3px");
  });
});

describe("createOverlay: spotlight (opt-in)", () => {
  // jsdom has no layout: the target's box is computed from the body's transform the way a browser would (scale about the origin, then translate)
  const place = (base) => {
    document.body.innerHTML = '<div id="t"></div>'; document.body.style.transform = ""; document.body.style.transformOrigin = "";
    const t = document.getElementById("t");
    t.getBoundingClientRect = () => {
      const tf = document.body.style.transform || ""; const k = Number((/scale\(([\d.]+)\)/.exec(tf) || [0, 1])[1]);
      const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(tf); const dx = m ? Number(m[1]) : 0; const dy = m ? Number(m[2]) : 0;
      const [ox, oy] = (document.body.style.transformOrigin || "0px 0px").split(" ").map(parseFloat);
      const f = (v, o, d) => o + (v - o) * k + d;
      return { left: f(base.l, ox, dx), right: f(base.l + base.w, ox, dx), top: f(base.t, oy, dy), bottom: f(base.t + base.h, oy, dy), width: base.w * k, height: base.h * k };
    };
  };
  const cap = (o, extra) => o.cap({ n: 1, total: 1, title: "t", text: "x", target: "#t", ...extra });
  test("a spot caption dims harder and magnifies the target, and clear() puts the page back", () => {
    place({ l: 300, t: 300, w: 200, h: 40 }); const o = mk({ follow: false }); cap(o, { spot: true });
    expect(document.querySelector(".story-hl").classList.contains("spot")).toBe(true);
    expect(document.body.style.transform).toContain("scale(1.7)");
    expect(document.body.style.transform).not.toContain("translate(0px, 0px)");
    expect(parseFloat(document.querySelector(".story-hl").style.height)).toBeCloseTo(40 * 1.7 + 10, 0);   // the red box wraps the MAGNIFIED target
    expect(document.documentElement.style.overflow).toBe("hidden");
    o.clear(); expect(document.body.style.transform).toBe(""); expect(document.documentElement.style.overflow).toBe("");
  });
  test("video spotlight restores values and priorities, and replaces a protected overflow while magnified", () => {
    place({ l: 300, t: 300, w: 200, h: 40 });
    document.body.style.setProperty("transform", "translate(2px)", "important");
    document.body.style.setProperty("transform-origin", "1px 2px", "important");
    document.documentElement.style.setProperty("overflow", "auto", "important");
    const o = mk({ follow: false }); cap(o, { spot: true });
    expect(document.documentElement.style.getPropertyPriority("overflow")).toBe("");
    expect(document.documentElement.style.overflow).toBe("hidden");
    o.clear();
    expect(document.body.style.getPropertyPriority("transform")).toBe("important");
    expect(document.body.style.getPropertyPriority("transform-origin")).toBe("important");
    expect(document.documentElement.style.getPropertyPriority("overflow")).toBe("important");
    expect(document.body.style.transform).toBe("translate(2px)"); expect(document.body.style.transformOrigin).toBe("1px 2px"); expect(document.documentElement.style.overflow).toBe("auto");
  });
  test("without spot nothing changes: no zoom, no spot class (live Story is untouched)", () => {
    place({ l: 300, t: 300, w: 200, h: 40 }); const o = mk(); cap(o);
    expect(document.body.style.transform).toBe(""); expect(document.querySelector(".story-hl").classList.contains("spot")).toBe(false);
  });
  test("a number sets the largest video zoom, and a target that already fills the screen is not zoomed", () => {
    place({ l: 300, t: 300, w: 200, h: 40 }); const o = mk({ follow: false }); cap(o, { spot: 1.3 }); expect(document.body.style.transform).toContain("scale(1.3)");
    place({ l: 20, t: 20, w: 900, h: 600 }); cap(o, { spot: true }); expect(document.body.style.transform).toBe("");
  });
  test("a video target near an edge is moved back on screen after the zoom, and a second caption starts from the unzoomed page", () => {
    place({ l: 4, t: 300, w: 200, h: 40 }); const o = mk({ follow: false }); cap(o, { spot: true });
    const r = document.getElementById("t").getBoundingClientRect(); expect(r.left).toBeGreaterThanOrEqual(24 - 0.01);
    place({ l: 300, t: 300, w: 200, h: 40 }); cap(o, { spot: true }); cap(o, { spot: true });
    expect(document.body.style.transform).toMatch(/^scale\(1\.7\)$/);   // not scale(1.7) twice
  });
  test("video oversize clamping stays as before: an inset target too wide for its space is not centered downward", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1200 }); Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 });
    place({ l: 400, t: 200, w: 600, h: 100 }); const o = mk({ follow: false });
    o.proof({ cells: [{ label: "n", value: 1 }] }); document.querySelector(".story-proof").getBoundingClientRect = () => ({ height: 100, bottom: 120 });
    cap(o, { spot: true }); expect(document.body.style.transform).toBe("scale(1.2)");
  });
  test("a missing target is a plain bubble: no zoom, no error", () => {
    document.body.innerHTML = ""; const o = mk(); expect(() => o.cap({ n: 1, total: 1, title: "t", text: "x", target: "#nope", spot: true })).not.toThrow();
    expect(document.body.style.transform).toBe("");
  });
  test("live spotlight uses dim and box without magnification, follows the target and restores original styles", async () => {
    document.body.style.transform = "translate(2px)"; document.body.style.transformOrigin = "1px 2px"; document.documentElement.style.overflow = "auto";
    place({ l: 300, t: 300, w: 200, h: 40 });
    // place() initializes the ordinary defaults; put the recorded pre-story values back after it has installed its target.
    document.body.style.transform = "translate(2px)"; document.body.style.transformOrigin = "1px 2px";
    const o = mk(); cap(o, { spot: true });
    expect(document.documentElement.style.overflow).toBe("auto");
    expect(document.getElementById("story-style").textContent).toMatch(/\.story-hl\{[^}]*pointer-events:none/);
    window.dispatchEvent(new Event("resize")); await new Promise((r) => setTimeout(r, 40));
    expect(document.body.style.transform).toBe("translate(2px)"); expect(document.querySelector(".story-hl.spot")).not.toBeNull();
    o.clear(); expect(document.body.style.transform).toBe("translate(2px)"); expect(document.body.style.transformOrigin).toBe("1px 2px"); expect(document.documentElement.style.overflow).toBe("auto");
    cap(o, { spot: true }); o.destroy(); expect(document.body.style.transform).toBe("translate(2px)"); expect(document.documentElement.style.overflow).toBe("auto");
  });
  test("live spotlight never changes important overflow or adds page magnification", () => {
    document.documentElement.style.setProperty("overflow", "auto", "important");
    place({ l: 2, t: 300, w: 428, h: 40 }); const o = mk(); cap(o, { spot: true });
    expect(document.documentElement.style.getPropertyPriority("overflow")).toBe("important");
    expect(document.body.style.transform).toBe("");
    o.clear(); expect(document.documentElement.style.overflow).toBe("auto"); expect(document.documentElement.style.getPropertyPriority("overflow")).toBe("important");
  });
  test("nested scrolling never locks its container or the document, and redraws the spotlight", async () => {
    place({ l: 300, t: 300, w: 200, h: 40 });
    const scroller = document.createElement("div"); scroller.style.overflow = "auto"; scroller.append(document.getElementById("t")); document.body.append(scroller);
    const o = mk(); cap(o, { spot: true }); const before = document.body.style.transform;
    scroller.dispatchEvent(new Event("scroll", { bubbles: false })); await new Promise((r) => setTimeout(r, 40));
    expect(scroller.style.overflow).toBe("auto"); expect(document.documentElement.style.overflow).not.toBe("hidden");
    expect(document.body.style.transform).toBe(""); expect(document.querySelectorAll(".story-hl")).toHaveLength(1);
    expect(document.body.style.transform).toBe(before);
  });
});

describe("createOverlay: compare slide (idea 4)", () => {
  const base = { title: "Same agent, two calls", lead: "Same agent, same gateway", verdict: "The refusal named its reason.", style: "compare" };
  const left = { outcome: "allowed", title: "Book one seat to Denver", request: "POST /mcp · tools/call", tool: "book_flight", amount: "$412", key: "lab-airline-key", status: "200", decision: "booking confirmed", reason: "1 seat · ref ****4821" };
  const right = { outcome: "refused", title: "Rebook 400 seats in one batch", tool: "book_flight", amount: "$164,800", key: "lab-airline-key", status: "403", decision: "per-key budget cap", reason: "limit $5,000 per call · reason named" };
  test("two halves with an ALLOWED and a REFUSED stamp, the request rows and the response from the records, and the pill between them", () => {
    mk().slide({ ...base, left, right, diff: "One field differs: amount" });
    const sides = [...document.querySelectorAll(".cmp-side")];
    expect(sides.map((x) => x.className)).toEqual(["cmp-side ok", "cmp-side no"]);
    expect(sides.map((x) => x.querySelector(".cmp-stamp").textContent)).toEqual(["allowed", "refused"]);
    expect(sides[0].querySelector(".cmp-box").textContent).toBe("tool: book_flightamount: $412agent key: lab-airline-key");
    expect(sides[1].querySelector(".cmp-resp").textContent).toContain("403 · refused: per-key budget cap");
    expect(sides[1].querySelector(".cmp-resp").textContent).toContain("limit $5,000 per call · reason named");
    expect(document.querySelector(".cmp-pill").textContent).toBe("One field differs: amount");
    expect(document.querySelector(".card.cmp")).not.toBeNull(); expect(document.querySelector(".cols")).toBeNull();
  });
  test("a refusal with no policy decision says so and never calls itself a policy check", () => {
    mk().slide({ ...base, left, right: { outcome: "refused", status: "401", tool: "book_flight" } });
    const t = document.querySelectorAll(".cmp-resp")[1].textContent;
    expect(t).toContain("401 · refused: no policy decision recorded"); expect(t.toLowerCase()).not.toContain("policy check");
  });
  test("a missing field is not drawn (nothing is invented), text goes in as text, and no pill without a diff", () => {
    mk().slide({ ...base, left: { outcome: "allowed", tool: "<img src=x onerror=alert(1)>" }, right });
    expect(document.querySelector(".cmp-side img")).toBeNull();
    expect(document.querySelector(".cmp-side.ok .cmp-box").textContent).toBe("tool: <img src=x onerror=alert(1)>");
    expect(document.querySelector(".cmp-side.ok .cmp-resp")).toBeNull();
    expect(document.querySelector(".cmp-pill")).toBeNull();
  });
  test("a long reason wraps inside its half (no cut text) and an outcome that is neither gets a neutral stamp", () => {
    const reason = "x".repeat(400);
    mk().slide({ ...base, left: { outcome: "info", status: "202" }, right: { ...right, reason } });
    expect(document.querySelectorAll(".cmp-side")[1].querySelector(".cmp-resp").textContent).toContain(reason);
    expect(document.querySelector(".cmp-side.na .cmp-stamp").textContent).toBe("info");
  });
  test("with a side missing the slide still draws its words and no pill; other slide styles are unchanged", () => {
    const o = mk(); o.slide({ ...base, left, diff: "x" });
    expect(document.querySelectorAll(".cmp-side")).toHaveLength(1); expect(document.querySelector(".cmp-pill")).toBeNull(); expect(document.querySelector(".story-slide h1").textContent).toBe("Same agent, two calls");
    o.slide({ title: "t", lead: "l", verdict: "v", colA: { heading: "A", lines: ["a"] }, colB: { heading: "B", lines: ["b"] } });
    expect(document.querySelector(".card.cmp")).toBeNull();
  });
});

describe("createOverlay: basis chip (idea 5)", () => {
  const cap = (o, extra) => o.cap({ n: 1, total: 1, title: "t", text: "x", ...extra });
  test("proven, spec and simulated each draw their chip and the source line, as text", () => {
    const o = mk();
    cap(o, { basis: { kind: "proven", source: "hop 4 decision record" } });
    expect(document.querySelector(".story-bub .basis .chip.proven").textContent).toBe("✓ Proven in this run");
    expect(document.querySelector(".story-bub .basis .src").textContent).toBe("Source: hop 4 decision record");
    cap(o, { basis: { kind: "spec", source: "MCP 2025-11-25 §3" } });
    expect(document.querySelectorAll(".story-bub .basis")).toHaveLength(1);   // a redraw replaces the bubble
    expect(document.querySelector(".story-bub .basis .chip.spec").textContent).toBe("From the spec");
    cap(o, { basis: { kind: "simulated", source: "<b>x</b>" } });
    expect(document.querySelector(".story-bub .basis .chip.simulated").textContent).toBe("Simulated");
    expect(document.querySelector(".story-bub .basis b")).toBeNull(); expect(document.querySelector(".story-bub .basis .src").textContent).toBe("Source: <b>x</b>");
  });
  test("a caption with no basis, an unknown kind or no source is unchanged or has no source line", () => {
    const o = mk(); cap(o); expect(document.querySelector(".story-bub .basis")).toBeNull();
    cap(o, { basis: { kind: "certain", source: "x" } }); expect(document.querySelector(".story-bub .basis")).toBeNull();
    cap(o, { basis: { kind: "simulated", source: null } }); expect(document.querySelector(".story-bub .basis .chip")).not.toBeNull(); expect(document.querySelector(".story-bub .basis .src")).toBeNull();
  });
});

describe("createOverlay: proof counter (idea 2)", () => {
  test("draws one cell per valid count with its label, value and note, and a tag and the clock", () => {
    mk().proof({ cells: [{ label: "Hops run", value: 12, note: "5 not in this run" }, { label: "Refused", value: 0 }], tag: "simulated", elapsed: "2:05" });
    const cells = [...document.querySelectorAll(".story-proof .cell")];
    expect(cells.map((c) => c.querySelector(".l").textContent)).toEqual(["Hops run", "Refused"]);
    expect(cells.map((c) => c.querySelector(".v").firstChild.textContent)).toEqual(["12", "0"]);   // a real zero is shown
    expect(cells[0].querySelector(".n").textContent).toBe("5 not in this run");
    expect(document.querySelector(".story-proof .tag").textContent).toBe("simulated"); expect(document.querySelector(".story-proof .t").textContent).toBe("2:05");
  });
  test("a value that is not a whole number >= 0 is left out, never drawn as 0 or blank; with no valid cell there is no strip", () => {
    const o = mk(); o.proof({ cells: [{ label: "a", value: null }, { label: "b", value: undefined }, { label: "c", value: NaN }, { label: "d", value: -1 }, { label: "e", value: 1.5 }, { label: "f", value: "3" }, { label: "", value: 2 }, { label: "ok", value: 4 }] });
    expect([...document.querySelectorAll(".story-proof .cell .l")].map((x) => x.textContent)).toEqual(["ok"]);
    o.proof({ cells: [{ label: "a", value: null }] }); expect(document.querySelector(".story-proof")).toBeNull();
    o.proof({ cells: "nope" }); expect(document.querySelector(".story-proof")).toBeNull();
  });
  test("a proof update replaces rather than stacks; proof(null) and destroy remove it; live follows move the strip after a slide", () => {
    const o = mk(); o.proof({ cells: [{ label: "a", value: 1 }] }); o.proof({ cells: [{ label: "b", value: 2 }] });
    expect(document.querySelectorAll(".story-proof")).toHaveLength(1); expect(document.querySelector(".story-proof .l").textContent).toBe("b");
    o.cap({ n: 1, total: 1, title: "t", text: "x" }); o.clear();
    expect(document.querySelector(".story-proof")).not.toBeNull(); o.destroy();
    const updated = mk(); updated.proof({ cells: [{ label: "a", value: 1 }] });
    updated.slide({ title: "t", lead: "l", verdict: "v", colA: { heading: "A", lines: ["a"] }, colB: { heading: "B", lines: ["b"] } });
    expect(document.querySelector(".story-proof")).toBeNull();
    updated.cap({ n: 1, total: 1, title: "t", text: "x" }); expect(document.querySelector(".story-proof")).not.toBeNull();
    updated.clear(); expect(document.querySelector(".story-proof")).not.toBeNull();
    expect(document.getElementById("story-style").textContent).toMatch(/\.story-proof\{[^}]*pointer-events:none/);
    updated.proof(null); expect(document.querySelector(".story-proof")).toBeNull();
    updated.proof({ cells: [{ label: "a", value: 1 }] }); updated.destroy(); expect(document.querySelector(".story-proof")).toBeNull();
  });
  test("a ResizeObserver on the shell header and the opt-in header hook both re-read its offset", async () => {
    document.body.innerHTML = "<header id='h'></header>";
    let callbacks = []; globalThis.ResizeObserver = class { constructor(cb) { callbacks.push(cb); } observe() {} disconnect() {} };
    try {
      let height = 64; const o = mk(); o.proof({ cells: [{ label: "Hops run", value: 1 }], top: () => height, header: () => document.getElementById("h") });
      expect(callbacks.length).toBeGreaterThan(0); height = 96; callbacks.forEach((cb) => cb()); await new Promise((r) => setTimeout(r, 40));
      expect(document.querySelector(".story-proof").style.top).toBe("96px");
    } finally { delete globalThis.ResizeObserver; }
  });
  test("a window resize observes a replacement header without another caption", async () => {
    document.body.innerHTML = "<header id='h'></header>";
    const observers = [];
    globalThis.ResizeObserver = class { constructor(cb) { this.cb = cb; this.nodes = new Set(); this.disconnected = false; observers.push(this); } observe(node) { this.nodes.add(node); } disconnect() { this.disconnected = true; } };
    try {
      let height = 64; const original = document.getElementById("h"); const o = mk();
      o.proof({ cells: [{ label: "Hops run", value: 1 }], top: () => height, header: () => document.getElementById("h") });
      const oldObserver = observers[0]; expect(oldObserver.nodes.has(original)).toBe(true);
      const replacement = document.createElement("header"); replacement.id = "h"; original.replaceWith(replacement);
      height = 128; window.dispatchEvent(new Event("resize")); await new Promise((r) => setTimeout(r, 40));
      expect(oldObserver.disconnected).toBe(true);
      expect(observers.some((observer) => observer !== oldObserver && observer.nodes.has(replacement))).toBe(true);
      expect(document.querySelector(".story-proof").style.top).toBe("128px");
    } finally { delete globalThis.ResizeObserver; }
  });
  test("slides preserve a dynamic header offset and observer until the next bubble", async () => {
    document.body.innerHTML = "<header id='h'></header>";
    const observed = []; const callbacks = [];
    globalThis.ResizeObserver = class { constructor(cb) { this.cb = cb; callbacks.push(cb); } observe(node) { observed.push({ observer: this, node }); } disconnect() {} };
    try {
      let height = 64; const o = mk();
      o.proof({ cells: [{ label: "Hops run", value: 1 }], top: () => height, header: () => document.getElementById("h") });
      o.slide({ title: "t", lead: "l", verdict: "v", colA: { heading: "A", lines: ["a"] }, colB: { heading: "B", lines: ["b"] } });
      o.cap({ n: 1, total: 1, title: "t", text: "x" });
      const top = () => document.querySelector(".story-proof").style.top;
      expect(top()).toBe("64px"); height = 96; window.dispatchEvent(new Event("resize")); await new Promise((r) => setTimeout(r, 40)); expect(top()).toBe("96px");
      const replacement = document.createElement("header"); replacement.id = "h"; document.getElementById("h").replaceWith(replacement);
      height = 128; o.cap({ n: 1, total: 1, title: "t", text: "x" });
      const byObserver = new Map(callbacks.map((cb) => [cb, new Set()]));
      observed.forEach(({ observer, node }) => byObserver.get(observer.cb).add(node));
      expect([...byObserver.values()].some((nodes) => nodes.has(replacement))).toBe(true); expect(top()).toBe("128px");
    } finally { delete globalThis.ResizeObserver; }
  });
  test("proof without a host header offset never assumes a generic element header", () => {
    document.body.innerHTML = "<header class='shell-bar'></header>";
    let callbacks = []; globalThis.ResizeObserver = class { constructor(cb) { callbacks.push(cb); } observe() {} disconnect() {} };
    try { mk().proof({ cells: [{ label: "Hops run", value: 1 }] }); expect(callbacks).toHaveLength(0); }
    finally { delete globalThis.ResizeObserver; }
  });
  test("a removal of the host header releases the old observer", () => {
    document.body.innerHTML = "<header id='h'></header>";
    globalThis.ResizeObserver = class { observe() {} disconnect() {} };
    try {
      let present = true;
      mk().proof({ cells: [{ label: "Hops run", value: 1 }], top: () => 64, header: () => present ? document.getElementById("h") : null });
      present = false; window.dispatchEvent(new Event("resize"));
    } finally { delete globalThis.ResizeObserver; }
  });
  test("a replaced Story bar is re-observed instead of leaving its old node watched", () => {
    const observed = []; globalThis.ResizeObserver = class { constructor() {} observe(node) { observed.push(node); } unobserve(node) { observed.splice(observed.indexOf(node), 1); } disconnect() {} };
    try {
      const first = document.createElement("div"); first.className = "story-bar"; document.body.append(first);
      const o = mk(); o.cap({ n: 1, total: 1, title: "t", text: "x" }); expect(observed).toContain(first);
      const second = first.cloneNode(); first.replaceWith(second); o.cap({ n: 1, total: 1, title: "t", text: "x" });
      expect(observed).not.toContain(first); expect(observed).toContain(second);
    } finally { delete globalThis.ResizeObserver; }
  });
  test("top places the strip under the shell header and re-reads a changed measurement on resize", async () => {
    let height = 64; const o = mk(); o.proof({ cells: [{ label: "Hops run", value: 1 }], top: () => height });
    expect(document.querySelector(".story-proof").style.top).toBe("64px");
    height = 112; window.dispatchEvent(new Event("resize")); await new Promise((r) => setTimeout(r, 40));
    expect(document.querySelector(".story-proof").style.top).toBe("112px");
    expect(document.querySelector(".story-proof").querySelector(".t")).toBeNull();
    o.proof(null); o.proof({ cells: [{ label: "Hops run", value: 1 }], top: () => { throw new Error("missing header"); } });
    expect(document.querySelector(".story-proof").style.top).toBe("0px");
    o.proof({ cells: [{ label: "Hops run", value: 1 }], top: () => NaN }); expect(document.querySelector(".story-proof").style.top).toBe("0px");
  });
  test("the red box and the bubble start below the strip, never under it", () => {
    document.body.innerHTML = '<div id="t"></div>';
    const t = document.getElementById("t"); t.getBoundingClientRect = () => ({ left: 100, top: 10, width: 300, height: 300, right: 400, bottom: 310 });
    const o = mk(); o.proof({ cells: [{ label: "a", value: 1 }] });
    document.querySelector(".story-proof").getBoundingClientRect = () => ({ height: 60, bottom: 60 });
    o.cap({ n: 1, total: 1, title: "t", text: "x", target: "#t" });
    expect(parseFloat(document.querySelector(".story-hl").style.top)).toBe(60 - 5);   // the box's top is clamped to the strip's bottom edge (less the 5px ring)
    expect(parseFloat(document.querySelector(".story-bub").style.top)).toBeGreaterThanOrEqual(60 + 12);
    o.proof({ cells: [{ label: "a", value: 1 }], top: 100 });
    document.querySelector(".story-proof").getBoundingClientRect = () => ({ height: 60, bottom: 160 });
    o.cap({ n: 1, total: 1, title: "t", text: "x", target: "#t" });
    expect(parseFloat(document.querySelector(".story-hl").style.top)).toBe(160 - 5);
    expect(parseFloat(document.querySelector(".story-bub").style.top)).toBeGreaterThanOrEqual(160 + 12);
  });
});

describe("createOverlay", () => {
  test("a bubble shows the number, 'n of N', the title and text, and a highlight on its target", () => {
    document.body.innerHTML = '<button id="send">Send</button>';
    document.getElementById("send").getBoundingClientRect = () => ({ left: 50, top: 100, width: 80, height: 30, right: 130, bottom: 130 });
    const o = mk();
    o.cap({ n: 2, total: 5, title: "Ask", text: "Press Send.", target: "#send", lines: ["asks: a question"] });
    expect(document.querySelector(".story-bub h3").textContent).toBe("Ask");
    expect(document.querySelector(".story-bub .of").textContent).toBe("2 of 5");
    expect(document.querySelector(".story-bub .n").textContent).toBe("2");
    expect(document.querySelectorAll(".story-bub li")).toHaveLength(1);
    expect(document.querySelector(".story-hl")).not.toBeNull();
    o.clear(); expect(document.querySelector(".story-bub")).toBeNull(); expect(document.querySelector(".story-hl")).toBeNull();
  });

  test("the red box follows a target that grows or moves with no scroll or resize (a modal that loads its device list)", () => {
    vi.useFakeTimers();
    try {
      document.body.innerHTML = '<div id="card"></div>';
      const card = document.getElementById("card");
      let rect = { left: 100, top: 100, width: 200, height: 100, right: 300, bottom: 200 };
      card.getBoundingClientRect = () => rect;
      const o = mk();
      o.cap({ n: 1, total: 1, title: "t", text: "x", target: "#card" });
      vi.advanceTimersByTime(50);   // the first frame's own redraw is done; from here only the follower can notice a change
      expect(document.querySelector(".story-hl").style.height).toBe("110px");
      rect = { left: 100, top: 100, width: 200, height: 400, right: 300, bottom: 500 };
      vi.advanceTimersByTime(300);
      expect(document.querySelector(".story-hl").style.height).toBe("410px");
      o.clear(); vi.advanceTimersByTime(300);
      expect(document.querySelector(".story-hl")).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  test("text is set as text: markup in a title, an answer line or a slide is never parsed", () => {
    const o = mk();
    o.cap({ n: 1, total: 1, title: "<img src=x onerror=alert(1)>", text: "<b>bold</b>", lines: ["<script>x</script>"] });
    expect(document.querySelector(".story-bub img")).toBeNull(); expect(document.querySelector(".story-bub b")).toBeNull(); expect(document.querySelector(".story-bub script")).toBeNull();
    expect(document.querySelector(".story-bub p").textContent).toBe("<b>bold</b>");
    o.slide({ title: "<i>t</i>", lead: "<u>l</u>", colA: { heading: "<b>h</b>", lines: ["<s>x</s>"] }, colB: { heading: "B", lines: ["y"] }, verdict: "<em>v</em>" });
    expect(document.querySelector(".story-slide i, .story-slide u, .story-slide b, .story-slide s, .story-slide em")).toBeNull();
  });

  test("regression: a missing target during a queued phone redraw keeps its caption without throwing", async () => {
    const oldSize = Object.fromEntries(["innerWidth", "innerHeight"].map((name) => [name, Object.getOwnPropertyDescriptor(window, name)]));
    Object.defineProperties(window, { innerWidth: { value: 390, configurable: true }, innerHeight: { value: 844, configurable: true } });
    const errors = [];
    const capture = (event) => { errors.push(event.error || event.message); event.preventDefault(); };
    window.addEventListener("error", capture);
    const o = mk();
    try {
      o.cap({ n: 1, total: 1, title: "Instruction", text: "Still readable.", target: "#missing", actionTarget: "#missing-action" });
      await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
      await act(async () => { window.dispatchEvent(new Event("resize")); await new Promise((r) => setTimeout(r, 40)); });
      expect(errors).toEqual([]);
      expect(document.querySelector(".story-bub").textContent).toContain("Still readable.");
      expect(document.querySelector(".story-hl")).toBeNull();
    } finally { window.removeEventListener("error", capture); o.destroy(); Object.defineProperties(window, oldSize); }
  });

  test("a missing target gives a centred bubble with no highlight and no tail; a long answer line wraps and does not throw", () => {
    const o = mk();
    o.cap({ n: 1, total: 1, title: "t", text: "x", target: "#nope", lines: ["w".repeat(500)] });
    expect(document.querySelector(".story-hl")).toBeNull(); expect(document.querySelector(".story-tail")).toBeNull();
  });

  test("regression: a slide image that fails to load removes only the image; both text columns stay", () => {
    const o = mk();
    o.slide({ title: "T", lead: "L", colA: { heading: "A", lines: ["a1", "a2"] }, colB: { heading: "B", lines: ["b1"] }, verdict: "V", image: "/assets/missing.jpg" });
    fireEvent.error(document.querySelector(".story-slide img"));
    expect(document.querySelector(".story-slide img")).toBeNull();
    expect(document.querySelectorAll(".story-slide li")).toHaveLength(3); expect(document.querySelectorAll(".story-slide .col")).toHaveLength(2);
    expect(document.querySelector(".story-slide .card").classList.contains("withimg")).toBe(false);
  });

  test("regression: a target the page replaced is found again, and a detached one is treated as missing", async () => {
    document.body.innerHTML = '<div id="slot"><button id="send">Send</button></div>';
    const rect = (top) => () => ({ left: 50, top, width: 80, height: 30, right: 130, bottom: top + 30 });
    const first = document.getElementById("send"); first.getBoundingClientRect = rect(100);
    const o = mk(); o.cap({ n: 1, total: 1, title: "t", text: "x", target: () => document.getElementById("send") });
    expect(document.querySelector(".story-hl").style.top).toBe("95px");
    document.getElementById("slot").innerHTML = '<button id="send">Send</button>';           // the page re-rendered: a new node
    const next = document.getElementById("send"); next.getBoundingClientRect = rect(240);
    window.dispatchEvent(new Event("resize")); await new Promise((r) => setTimeout(r, 40));
    expect(document.querySelector(".story-hl").style.top).toBe("235px");
    o.clear();
    const gone = document.createElement("div"); const o2 = mk(); o2.cap({ n: 1, total: 1, title: "t", text: "x", target: gone });   // never attached
    expect(document.querySelector(".story-hl")).toBeNull();
  });

  // helper: a page with a target, a Story bar and a bubble of a known size (jsdom has no layout)
  const stage = ({ target, bar, bubble = { width: 400, height: 200 } }) => {
    document.body.innerHTML = '<button id="t">t</button><div class="story-bar"></div>';
    const rect = (x) => ({ left: x.left, top: x.top, width: x.width, height: x.height, right: x.left + x.width, bottom: x.top + x.height });
    document.getElementById("t").getBoundingClientRect = () => rect(target);
    const barEl = document.querySelector(".story-bar"); barEl.getBoundingClientRect = () => rect(bar);
    const orig = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () { return this.classList.contains("story-bub") ? rect({ left: 0, top: 0, ...bubble }) : orig.call(this); };
    return { barEl, restore: () => { HTMLElement.prototype.getBoundingClientRect = orig; }, bar };
  };
  const placed = () => { const b = document.querySelector(".story-bub"); return { left: parseFloat(b.style.left), top: parseFloat(b.style.top), tail: !!b.querySelector(".story-tail") }; };
  const under = (p, bar, w = 400, h = 200) => p.left < bar.left + bar.width && p.left + w > bar.left && p.top < bar.top + bar.height && p.top + h > bar.top;

  test("a bubble that would run under the Story bar moves above it, and its tail still points at the target", () => {
    const bar = { left: 400, top: 700, width: 600, height: 50 };
    const s = stage({ target: { left: 300, top: 700, width: 100, height: 30 }, bar });
    try {
      const o = mk(); o.cap({ n: 1, total: 1, title: "t", text: "x", target: document.getElementById("t"), prefer: "right" });   // right of the target would be under the bar
      const p = placed(); expect(under(p, bar)).toBe(false); expect(p.top + 200).toBeLessThanOrEqual(692.001);
    } finally { s.restore(); }
  });

  test("with no room above the bar it goes beside it, and never onto the highlighted target when a clear place exists", () => {
    const bar = { left: 500, top: 100, width: 500, height: 50 };
    const s = stage({ target: { left: 100, top: 110, width: 100, height: 30 }, bar, bubble: { width: 300, height: 200 } });
    try {
      const o = mk(); o.cap({ n: 1, total: 1, title: "t", text: "x", target: document.getElementById("t"), prefer: "right" });
      const p = placed(); expect(under(p, bar, 300, 200)).toBe(false);
      const onTarget = p.left < 205 && p.left + 300 > 95 && p.top < 145 && p.top + 200 > 105; expect(onTarget).toBe(false);
    } finally { s.restore(); }
  });

  test("when nothing clears the bar the bubble stays where it was drawn, without throwing", () => {
    const s = stage({ target: { left: 300, top: 300, width: 100, height: 30 }, bar: { left: 0, top: 0, width: 1024, height: 768 } });
    try { const o = mk(); expect(() => o.cap({ n: 1, total: 1, title: "t", text: "x", target: document.getElementById("t") })).not.toThrow(); expect(document.querySelector(".story-bub")).not.toBeNull(); }
    finally { s.restore(); }
  });

  test("regression: a bar that was not there (or was a different size) when the bubble was drawn is avoided on the next frame", async () => {
    document.body.innerHTML = '<button id="t">t</button>';
    const rect = (x) => ({ left: x.left, top: x.top, width: x.width, height: x.height, right: x.left + x.width, bottom: x.top + x.height });
    document.getElementById("t").getBoundingClientRect = () => rect({ left: 300, top: 700, width: 100, height: 30 });
    const orig = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () { return this.classList.contains("story-bub") ? rect({ left: 0, top: 0, width: 400, height: 200 }) : orig.call(this); };
    try {
      const o = mk(); o.cap({ n: 1, total: 1, title: "t", text: "x", target: document.getElementById("t"), prefer: "right" });   // no bar yet: the bubble is drawn right of the target
      const bar = { left: 400, top: 700, width: 600, height: 50 };
      document.body.insertAdjacentHTML("beforeend", '<div class="story-bar"></div>'); document.querySelector(".story-bar").getBoundingClientRect = () => rect(bar);   // the bar mounts a moment later
      await new Promise((r) => setTimeout(r, 60));
      expect(under(placed(), bar)).toBe(false);
    } finally { HTMLElement.prototype.getBoundingClientRect = orig; }
  });

  test("regression: a late-growing Story bar scrolls an actionable phone control clear on the queued draw", async () => {
    const rect = (x) => ({ ...x, right: x.left + x.width, bottom: x.top + x.height });
    document.body.innerHTML = '<div id="t"><button id="control">PRIVILEGE</button></div><div class="story-bar"></div>';
    const control = document.getElementById("control");
    let barTop = 580;
    let controlTop = 654;
    control.getBoundingClientRect = () => rect({ left: 35, top: controlTop, width: 303, height: 35 });
    control.scrollIntoView = vi.fn(() => { controlTop = 554; });
    document.getElementById("t").getBoundingClientRect = () => rect({ left: 16, top: 212, width: 358, height: 624 });
    document.querySelector(".story-bar").getBoundingClientRect = () => rect({ left: 14, top: barTop, width: 362, height: 756 - barTop });
    const oldSize = Object.fromEntries(["innerWidth", "innerHeight"].map((name) => [name, Object.getOwnPropertyDescriptor(window, name)]));
    Object.defineProperties(window, { innerWidth: { value: 390, configurable: true }, innerHeight: { value: 844, configurable: true } });
    const nudge = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    const o = mk();
    try {
      barTop = 580;
      o.cap({ n: 1, total: 1, title: "t", text: "x", target: "#t", actionTarget: control, prefer: "below" });
      await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
      expect(control.scrollIntoView).toHaveBeenCalledTimes(2);
      expect(nudge).toHaveBeenCalledWith({ top: 18, left: 0, behavior: "instant" });
      expect(control.style.scrollMarginBottom).toBe("");
    } finally { o.destroy(); Object.defineProperties(window, oldSize); }
  });

  test("regression: a viewport-clamped highlight never becomes the placement target; a target's own controls stay clickable", () => {
    const bar = { left: 14, top: 580, width: 362, height: 176 };
    const target = { left: 16, top: 144, width: 358, height: 624 };
    document.body.innerHTML = '<div id="t"><button id="allowed">ALLOW</button><button id="control">PRIVILEGE</button></div><div class="story-bar"></div>';
    const rect = (x) => ({ left: x.left, top: x.top, width: x.width, height: x.height, right: x.left + x.width, bottom: x.top + x.height });
    document.getElementById("t").getBoundingClientRect = () => rect(target);
    const controlBox = rect({ left: 115, top: 434, width: 190, height: 47 });
    document.getElementById("allowed").getBoundingClientRect = () => rect({ left: 115, top: 330, width: 190, height: 47 });
    const control = document.getElementById("control");
    control.getBoundingClientRect = () => controlBox;
    control.scrollIntoView = vi.fn();
    document.querySelector(".story-bar").getBoundingClientRect = () => rect(bar);
    const orig = HTMLElement.prototype.getBoundingClientRect;
    const oldSize = Object.fromEntries(["innerWidth", "innerHeight"].map((name) => [name, Object.getOwnPropertyDescriptor(window, name)]));
    Object.defineProperties(window, { innerWidth: { value: 390, configurable: true }, innerHeight: { value: 844, configurable: true } });
    HTMLElement.prototype.getBoundingClientRect = function () { return this.classList.contains("story-bub") ? rect({ left: 0, top: 0, width: 358, height: 160 }) : orig.call(this); };
    try {
      const o = mk(); o.cap({ n: 1, total: 1, title: "t", text: "x", target: "#t", actionTarget: () => document.getElementById("control"), prefer: "below" });
      // The tall card may still be centered when no actionable control exists. The
      // small press control must use end clearance instead, making room above it.
      expect(control.scrollIntoView).toHaveBeenCalledWith({ block: 'end', inline: 'nearest', behavior: 'instant' });
      const p = placed();
      const hl = document.querySelector(".story-hl");
      const liveControl = document.getElementById("control").getBoundingClientRect();
      const hb = { left: parseFloat(hl.style.left), top: parseFloat(hl.style.top), width: parseFloat(hl.style.width), height: parseFloat(hl.style.height) };
      // The old code placed below the viewport-clamped box, covering the real target and its control.
      const liveBar = document.querySelector(".story-bar").getBoundingClientRect();
      expect(under(p, liveBar, 358, 160)).toBe(false);
      // The finite highlight is the card's first enabled scenario control. The caption does
      // not cover that control or the tall card's remainder, so the next control stays clickable.
      expect(liveControl.width).toBe(190);
      expect(liveControl.height).toBe(47);
      expect(hb.top).toBe(liveControl.top - 5);
      expect(under(p, hb, 358, 160)).toBe(false);
      expect(hb.top + hb.height).toBeLessThan(liveBar.top);
      expect(p.top + 160).toBeLessThanOrEqual(hb.top);
    } finally { HTMLElement.prototype.getBoundingClientRect = orig; Object.defineProperties(window, oldSize); }
  });

  test("regression: a long actionable phone instruction remains fully readable without covering its control", () => {
    document.body.innerHTML = '<div id="evidence"><button id="go">Call as the agent</button></div><div class="story-bar"></div>';
    const go = document.getElementById("go");
    go.scrollIntoView = vi.fn();
    const rect = (x) => ({ ...x, right: x.left + x.width, bottom: x.top + x.height });
    let goTop = 720;
    go.getBoundingClientRect = () => rect({ left: 46, top: goTop, width: 134, height: 44 });
    go.scrollIntoView = vi.fn(() => { goTop = 481; });
    document.getElementById("evidence").getBoundingClientRect = () => rect({ left: 12, top: 400, width: 366, height: 150 });
    const bar = { left: 14, top: 580, width: 362, height: 156 };
    document.querySelector(".story-bar").getBoundingClientRect = () => rect(bar);
    const orig = HTMLElement.prototype.getBoundingClientRect;
    const oldSize = Object.fromEntries(["innerWidth", "innerHeight"].map((name) => [name, Object.getOwnPropertyDescriptor(window, name)]));
    Object.defineProperties(window, { innerWidth: { value: 390, configurable: true }, innerHeight: { value: 844, configurable: true } });
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.classList.contains("story-bub")) {
        const constrained = this.style.maxHeight ? Math.min(371, parseFloat(this.style.maxHeight)) : 371;
        return rect({ left: parseFloat(this.style.left) || 0, top: parseFloat(this.style.top) || 0, width: 366, height: constrained });
      }
      return orig.call(this);
    };
    const oldScrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get() { return this.classList.contains("story-bub") ? 371 : 0; } });
    const o = mk({ follow: true });
    o.proof({ cells: [{ label: "hops run", value: 1 }], top: () => 0 });
    document.querySelector(".story-proof").getBoundingClientRect = () => rect({ left: 0, top: 0, width: 390, height: 129, bottom: 129 });
    o.rail({ scenes: [{ key: "decision", label: "Decision" }], index: 0, step: 1, steps: 1 });
    document.querySelector(".story-rail").getBoundingClientRect = () => rect({ left: 0, top: 764, width: 390, height: 80 });
    try {
      o.cap({ n: 1, total: 1, title: "Executed once, and the approval is spent", text: "x", target: "#evidence", actionTarget: go, prefer: "below", lines: ["PERMITTED — it executed", "receipt — single-use, amount-bound."] });
      // The second (late-bar) draw uses the previous card's measured geometry.
      o.cap({ n: 1, total: 1, title: "Executed once, and the approval is spent", text: "x", target: "#evidence", actionTarget: go, prefer: "below", lines: ["PERMITTED — it executed", "receipt — single-use, amount-bound."] });
      const p = placed(); const action = go.getBoundingClientRect();
      const liveBubble = document.querySelector(".story-bub");
      const maxHeight = liveBubble.style.maxHeight;
      expect(maxHeight, JSON.stringify({ p, maxHeight, calls: go.scrollIntoView.mock.calls })).not.toBe("");
      expect(p.top + parseFloat(maxHeight)).toBeLessThan(action.top);
      expect(document.querySelector(".story-bub").tabIndex).toBe(0);
      expect(document.querySelector(".story-bub").getAttribute("role")).toBe("region");
      expect(document.querySelector(".story-bub").getAttribute("aria-label")).toBe("Story caption: Executed once, and the approval is spent");
      expect(document.querySelector(".story-bub").style.overflowY).toBe("auto");
      expect(document.querySelector(".story-bub").scrollHeight).toBe(371);
      expect([...document.querySelectorAll(".story-bub li")].map((e) => e.textContent)).toContain("receipt — single-use, amount-bound.");
      const hl = document.querySelector(".story-hl");
      expect(action.top - 5).toBe(parseFloat(hl.style.top));
      expect(action.bottom + 5).toBeLessThan(bar.top);
      liveBubble.focus();
      o.cap({ n: 1, total: 1, title: "Executed once, and the approval is spent", text: "x", target: "#evidence", actionTarget: go, prefer: "below", lines: ["PERMITTED — it executed", "receipt — single-use, amount-bound."] });
      expect(document.activeElement).toBe(document.querySelector(".story-bub-action"));
      fireEvent.keyDown(document.activeElement, { key: "End" });
      expect(document.activeElement.scrollTop).toBe(371);
      fireEvent.keyDown(document.activeElement, { key: "Home" });
      fireEvent.keyDown(document.activeElement, { key: "ArrowDown" });
      expect(document.activeElement.scrollTop).toBe(40);
      o.cap({ n: 1, total: 1, title: "Executed once, and the approval is spent", text: "x", target: "#evidence", actionTarget: go, prefer: "below", lines: ["PERMITTED — it executed", "receipt — single-use, amount-bound."] });
      expect(document.activeElement).toBe(document.querySelector(".story-bub-action"));
      expect(document.activeElement.scrollTop).toBe(40);
    } finally { o.destroy(); if (oldScrollHeight) Object.defineProperty(HTMLElement.prototype, "scrollHeight", oldScrollHeight); else delete HTMLElement.prototype.scrollHeight; HTMLElement.prototype.getBoundingClientRect = orig; Object.defineProperties(window, oldSize); }
  });

  test("long informational captions, native controls and video prompts retain their whole unclipped presentation", () => {
    document.body.innerHTML = '<button id="go">Go</button><section id="panel"><p>long informational panel</p></section><div class="story-bar"></div>';
    const rect = (x) => ({ ...x, right: x.left + x.width, bottom: x.top + x.height });
    const go = document.getElementById("go");
    go.scrollIntoView = vi.fn();
    document.getElementById("panel").scrollIntoView = vi.fn();
    go.getBoundingClientRect = () => rect({ left: 46, top: 481, width: 134, height: 44 });
    document.getElementById("panel").getBoundingClientRect = () => rect({ left: 17, top: 477, width: 356, height: 121 });
    document.querySelector(".story-bar").getBoundingClientRect = () => rect({ left: 14, top: 593, width: 362, height: 163 });
    const orig = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () { return this.classList.contains("story-bub") ? rect({ left: 0, top: 0, width: 366, height: 371 }) : orig.call(this); };
    const oldSize = Object.fromEntries(["innerWidth", "innerHeight"].map((name) => [name, Object.getOwnPropertyDescriptor(window, name)]));
    Object.defineProperties(window, { innerWidth: { value: 390, configurable: true }, innerHeight: { value: 844, configurable: true } });
    try {
      mk().cap({ n: 1, total: 1, title: "Native control", text: "All text stays.", target: go });
      expect(document.querySelector(".story-bub").style.maxHeight).toBe("");
      expect(document.querySelector(".story-bub").getAttribute("tabindex")).toBeNull();
      mk().cap({ n: 1, total: 1, title: "Full facts", text: "All text stays.", target: "#panel" });
      expect(document.querySelector(".story-bub").style.maxHeight).toBe("");
      expect(document.querySelector(".story-bub").getAttribute("tabindex")).toBeNull();
      expect(document.getElementById("panel").scrollIntoView).not.toHaveBeenCalledWith(expect.objectContaining({ block: "center" }));
      mk({ follow: false }).cap({ n: 1, total: 1, title: "Video facts", text: "All text stays.", target: go, actionTarget: go });
      expect(document.querySelector(".story-bub").style.maxHeight).toBe("");
      expect(document.querySelector(".story-bub").getAttribute("tabindex")).toBeNull();
    } finally { HTMLElement.prototype.getBoundingClientRect = orig; Object.defineProperties(window, oldSize); }
  });

  test("regression: a non-actionable phone caption keeps its complete text above its small evidence target", () => {
    document.body.innerHTML = '<p id="evidence">403 pending approval</p><div class="story-bar"></div>';
    const evidence = document.getElementById("evidence");
    evidence.scrollIntoView = vi.fn();
    const rect = (x) => ({ ...x, right: x.left + x.width, bottom: x.top + x.height });
    evidence.getBoundingClientRect = () => rect({ left: 17, top: 477, width: 356, height: 85 });
    const bar = { left: 14, top: 593, width: 362, height: 163 };
    document.querySelector(".story-bar").getBoundingClientRect = () => rect(bar);
    const orig = HTMLElement.prototype.getBoundingClientRect;
    const oldSize = Object.fromEntries(["innerWidth", "innerHeight"].map((name) => [name, Object.getOwnPropertyDescriptor(window, name)]));
    Object.defineProperties(window, { innerWidth: { value: 390, configurable: true }, innerHeight: { value: 844, configurable: true } });
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.classList.contains("story-bub")) {
        const height = this.style.maxHeight ? Math.min(338, parseFloat(this.style.maxHeight)) : 338;
        return rect({ left: parseFloat(this.style.left) || 0, top: parseFloat(this.style.top) || 0, width: 366, height });
      }
      return orig.call(this);
    };
    const oldScrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get() { return this.classList.contains("story-bub") ? 338 : 0; } });
    const o = mk({ follow: true });
    o.proof({ cells: [{ label: "hops run", value: 1 }], top: () => 0 });
    document.querySelector(".story-proof").getBoundingClientRect = () => rect({ left: 0, top: 61, width: 390, height: 73 });
    try {
      o.cap({ n: 3, total: 9, title: "Held, not refused", text: "Every original word remains present.", target: "#evidence", prefer: "left", lines: ["403 pending approval"] });
      // End-scrolling an 85 px evidence item to the proof strip at 134 px
      // leaves <100 px above it and used to put the caption on top of it.
      // Keep this small evidence in the usable band instead.
      expect(evidence.scrollIntoView).toHaveBeenCalledWith({ block: "end", inline: "nearest", behavior: "instant" });
      const bubble = document.querySelector(".story-bub");
      const box = bubble.getBoundingClientRect();
      const target = evidence.getBoundingClientRect();
      const ring = { left: target.left - 5, top: target.top - 5, right: target.right + 5, bottom: target.bottom + 5 };
      expect(under(box, ring, box.width, box.height)).toBe(false);
      expect(under(box, bar, box.width, box.height)).toBe(false);
      expect(parseFloat(bubble.style.maxHeight)).toBe(box.height);
      expect(box.height).toBeLessThan(338);
      expect(bubble.tabIndex).toBe(0);
      expect(bubble.getAttribute("aria-label"), "an evidence caption is not called an instruction").toBe("Story caption: Held, not refused");
      expect(bubble.querySelector("h3").textContent).toBe("Held, not refused");
      expect(bubble.querySelector("p").textContent).toBe("Every original word remains present.");
      expect(bubble.querySelector("li").textContent).toBe("403 pending approval");
      bubble.focus();
      fireEvent.keyDown(bubble, { key: "End" });
      expect(bubble.scrollTop).toBe(338);
      fireEvent.keyDown(bubble, { key: "Home" });
      expect(bubble.scrollTop).toBe(0);
    } finally {
      o.destroy();
      if (oldScrollHeight) Object.defineProperty(HTMLElement.prototype, "scrollHeight", oldScrollHeight); else delete HTMLElement.prototype.scrollHeight;
      HTMLElement.prototype.getBoundingClientRect = orig;
      Object.defineProperties(window, oldSize);
    }
  });

  test("regression: on a short phone, small evidence centers below the proof strip rather than the viewport", () => {
    document.body.innerHTML = '<p id="evidence">403 pending approval</p><div class="story-bar"></div>';
    const evidence = document.getElementById("evidence");
    const rect = (x) => ({ ...x, right: x.left + x.width, bottom: x.top + x.height });
    const absoluteTop = 600;
    let scrollY = 450;
    const pageY = vi.spyOn(window, "scrollY", "get").mockImplementation(() => scrollY);
    evidence.getBoundingClientRect = () => rect({ left: 17, top: absoluteTop - scrollY, width: 356, height: 85 });
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(({ top: y }) => { scrollY = Math.max(0, y); });
    vi.spyOn(window, "scrollBy").mockImplementation(({ top: y }) => { scrollY = Math.max(0, scrollY + y); });
    evidence.scrollIntoView = vi.fn(({ block }) => {
      // Model the browser's scroll result from its current normal-flow rectangle:
      // center may move either up or down; end respects the temporary bottom margin.
      if (block === "center") scrollY = Math.max(0, absoluteTop - (window.innerHeight - 85) / 2);
      if (block === "end") {
        const bottomMargin = parseFloat(evidence.style.scrollMarginBottom) || 0;
        scrollY = Math.max(0, absoluteTop - (300 - bottomMargin - 85));
      }
    });
    document.querySelector(".story-bar").getBoundingClientRect = () => rect({ left: 14, top: 251, width: 362, height: 49 });
    const orig = HTMLElement.prototype.getBoundingClientRect;
    const oldSize = Object.fromEntries(["innerWidth", "innerHeight"].map((name) => [name, Object.getOwnPropertyDescriptor(window, name)]));
    Object.defineProperties(window, { innerWidth: { value: 390, configurable: true }, innerHeight: { value: 300, configurable: true } });
    HTMLElement.prototype.getBoundingClientRect = function () { return this.classList.contains("story-bub") ? rect({ left: 0, top: 0, width: 366, height: 338 }) : orig.call(this); };
    const o = mk({ follow: true });
    o.proof({ cells: [{ label: "hops run", value: 1 }], top: () => 0 });
    document.querySelector(".story-proof").getBoundingClientRect = () => rect({ left: 0, top: 0, width: 390, height: 134 });
    try {
      o.cap({ n: 1, total: 1, title: "Short phone", text: "Every word remains.", target: evidence });
      expect(scrollTo).toHaveBeenCalledWith({ top: expect.any(Number), left: 0, behavior: "instant" });
      const ring = document.querySelector(".story-hl");
      expect(ring).not.toBeNull();
      expect(evidence.getBoundingClientRect().top).toBe(150);
      expect(parseFloat(ring.style.top)).toBe(145);
      expect(evidence.getBoundingClientRect().bottom).toBeLessThanOrEqual(251);
    } finally { o.destroy(); HTMLElement.prototype.getBoundingClientRect = orig; Object.defineProperties(window, oldSize); }
  });

  test("regression: a small-evidence scroll redraw preserves the viewer's chosen position", async () => {
    document.body.innerHTML = '<p id="evidence">403 pending approval</p><div class="story-bar"></div>';
    const evidence = document.getElementById("evidence");
    const rect = (x) => ({ ...x, right: x.left + x.width, bottom: x.top + x.height });
    const orig = HTMLElement.prototype.getBoundingClientRect;
    const oldSize = Object.fromEntries(["innerWidth", "innerHeight"].map((name) => [name, Object.getOwnPropertyDescriptor(window, name)]));
    Object.defineProperties(window, { innerWidth: { value: 390, configurable: true }, innerHeight: { value: 300, configurable: true } });
    HTMLElement.prototype.getBoundingClientRect = function () { return this.classList.contains("story-bub") ? rect({ left: 0, top: 0, width: 366, height: 338 }) : orig.call(this); };
    let scrollY = 0;
    vi.spyOn(window, "scrollY", "get").mockImplementation(() => scrollY);
    evidence.getBoundingClientRect = () => rect({ left: 17, top: 360 - scrollY, width: 356, height: 85 });
    evidence.scrollIntoView = vi.fn(({ block }) => {
      // Model the browser's result including the temporary Story-bar margin.
      const bottomMargin = parseFloat(evidence.style.scrollMarginBottom) || 0;
      const intended = block === "center" ? (300 - 85) / 2 : 251 - 85;
      scrollY = Math.min(360 - intended, 360 - (300 - bottomMargin - 85));
    });
    document.querySelector(".story-bar").getBoundingClientRect = () => rect({ left: 14, top: 251, width: 362, height: 49 });
    const o = mk({ follow: true });
    o.proof({ cells: [{ label: "hops run", value: 1 }], top: () => 0 });
    document.querySelector(".story-proof").getBoundingClientRect = () => rect({ left: 0, top: 0, width: 390, height: 134 });
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(({ top }) => { scrollY = Math.max(0, top); });
    window.requestAnimationFrame = (callback) => setTimeout(() => callback(), 16);
    try {
      o.cap({ n: 1, total: 1, title: "Short phone", text: "Every word remains.", target: evidence });
      await new Promise((resolve) => setTimeout(resolve, 25));
      const initial = 360 - (134 + (251 - 134 - 85) / 2);
      expect(scrollY).toBe(initial);
      // After initial placement settles, an ordinary viewer scroll retains its
      // ten-pixel offset rather than re-centering the still-visible evidence.
      scrollTo.mockClear(); evidence.scrollIntoView.mockClear(); scrollY = initial + 10;
      evidence.dispatchEvent(new Event("scroll", { bubbles: false }));
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(scrollY).toBe(initial + 10);
      expect(scrollTo).not.toHaveBeenCalled();
      expect(evidence.scrollIntoView).not.toHaveBeenCalled();
      const ring = document.querySelector(".story-hl");
      expect(parseFloat(ring.style.top)).toBe(evidence.getBoundingClientRect().top - 5);
      expect(parseFloat(ring.style.top)).toBe(135);
      expect(document.querySelector(".story-bub").textContent).toContain("Every word remains.");
    } finally { o.destroy(); HTMLElement.prototype.getBoundingClientRect = orig; Object.defineProperties(window, oldSize); }
  });

  test("regression: a small-evidence resize redraw retains its geometry correction", async () => {
    document.body.innerHTML = '<p id="evidence">403 pending approval</p><div class="story-bar"></div>';
    const evidence = document.getElementById("evidence");
    const rect = (x) => ({ ...x, right: x.left + x.width, bottom: x.top + x.height });
    const orig = HTMLElement.prototype.getBoundingClientRect;
    const oldSize = Object.fromEntries(["innerWidth", "innerHeight"].map((name) => [name, Object.getOwnPropertyDescriptor(window, name)]));
    Object.defineProperties(window, { innerWidth: { value: 390, configurable: true }, innerHeight: { value: 300, configurable: true } });
    HTMLElement.prototype.getBoundingClientRect = function () { return this.classList.contains("story-bub") ? rect({ left: 0, top: 0, width: 366, height: 338 }) : orig.call(this); };
    evidence.getBoundingClientRect = () => rect({ left: 17, top: 125, width: 356, height: 85 });
    document.querySelector(".story-bar").getBoundingClientRect = () => rect({ left: 14, top: 251, width: 362, height: 49 });
    const o = mk({ follow: true });
    o.proof({ cells: [{ label: "hops run", value: 1 }], top: () => 0 });
    document.querySelector(".story-proof").getBoundingClientRect = () => rect({ left: 0, top: 0, width: 390, height: 134 });
    const scrollTo = vi.spyOn(window, "scrollTo");
    window.requestAnimationFrame = (callback) => setTimeout(() => callback(), 16);
    try {
      o.cap({ n: 1, total: 1, title: "Short phone", text: "Every word remains.", target: evidence });
      await new Promise((resolve) => setTimeout(resolve, 25));
      scrollTo.mockClear();
      evidence.getBoundingClientRect = () => rect({ left: 17, top: 260, width: 356, height: 85 });
      fireEvent.resize(window);
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(scrollTo).toHaveBeenCalled();
    } finally { o.destroy(); HTMLElement.prototype.getBoundingClientRect = orig; Object.defineProperties(window, oldSize); }
  });

  test("a too-small evidence band is reported by unchanged geometry, not by deducing a false clear placement", () => {
    document.body.innerHTML = '<p id="evidence">small band</p><div class="story-bar"></div>';
    const evidence = document.getElementById("evidence");
    evidence.scrollIntoView = vi.fn();
    const rect = (x) => ({ ...x, right: x.left + x.width, bottom: x.top + x.height });
    evidence.getBoundingClientRect = () => rect({ left: 17, top: 210, width: 356, height: 25 });
    document.querySelector(".story-bar").getBoundingClientRect = () => rect({ left: 14, top: 593, width: 362, height: 163 });
    const orig = HTMLElement.prototype.getBoundingClientRect;
    const oldSize = Object.fromEntries(["innerWidth", "innerHeight"].map((name) => [name, Object.getOwnPropertyDescriptor(window, name)]));
    Object.defineProperties(window, { innerWidth: { value: 390, configurable: true }, innerHeight: { value: 844, configurable: true } });
    HTMLElement.prototype.getBoundingClientRect = function () { return this.classList.contains("story-bub") ? rect({ left: 0, top: 0, width: 366, height: 338 }) : orig.call(this); };
    const o = mk({ follow: true });
    o.proof({ cells: [{ label: "hops run", value: 1 }], top: () => 0 });
    document.querySelector(".story-proof").getBoundingClientRect = () => rect({ left: 0, top: 61, width: 390, height: 73 });
    try {
      o.cap({ n: 1, total: 1, title: "Small band", text: "Keep every word.", target: evidence });
      expect(document.querySelector(".story-bub").style.maxHeight).toBe("");
      expect(document.querySelector(".story-bub").getAttribute("tabindex")).toBeNull();
    } finally { o.destroy(); HTMLElement.prototype.getBoundingClientRect = orig; Object.defineProperties(window, oldSize); }
  });

  test("regression: a fully clipped target has no zero-sized placement highlight", () => {
    document.body.innerHTML = '<button id="t">offscreen</button>';
    document.getElementById("t").getBoundingClientRect = () => ({ left: 100, top: 900, width: 100, height: 30, right: 200, bottom: 930 });
    const oldSize = Object.fromEntries(["innerWidth", "innerHeight"].map((name) => [name, Object.getOwnPropertyDescriptor(window, name)]));
    Object.defineProperties(window, { innerWidth: { value: 390, configurable: true }, innerHeight: { value: 844, configurable: true } });
    try {
      const o = mk(); o.cap({ n: 1, total: 1, title: "t", text: "x", target: "#t" });
      expect(document.querySelector(".story-hl")).toBeNull();
      expect(document.querySelector(".story-tail")).toBeNull();
    } finally { Object.defineProperties(window, oldSize); }
  });

  test("the injected highlight and shared rail transitions stop under reduced motion", () => {
    mk().cap({ n: 1, total: 1, title: "t", text: "x" });
    const injected = document.getElementById("story-style");
    expect(injected.textContent).toContain("@media (prefers-reduced-motion:no-preference){.story-hl{transition:all .25s}}");
    expect(injected.textContent).toContain("@media (prefers-reduced-motion:reduce){.story-rail .story-rail-seg i{transition:none !important}}");
    // The actual cascaded values are separately measured in Chromium; jsdom
    // does not implement prefers-reduced-motion or the transition shorthand.
  });

  test("regression: an explicit bottom-left phone caption clears its target and the bar", () => {
    const rect = (x) => ({ ...x, right: x.left + x.width, bottom: x.top + x.height });
    document.body.innerHTML = '<button id="t">audit</button><div class="story-bar"></div>';
    document.getElementById("t").getBoundingClientRect = () => rect({ left: 16, top: 700, width: 100, height: 40 });
    document.querySelector(".story-bar").getBoundingClientRect = () => rect({ left: 14, top: 570, width: 362, height: 110 });
    const rail = document.createElement("div");
    const o = mk();
    o.proof({ cells: [{ label: "hops run", value: 1 }], top: () => 0 });
    document.querySelector(".story-proof").getBoundingClientRect = () => rect({ left: 0, top: 0, width: 390, height: 129, bottom: 129 });
    o.rail({ scenes: [{ key: "audit", label: "Audit" }], index: 0, step: 1, steps: 1 });
    document.querySelector(".story-rail").getBoundingClientRect = () => rect({ left: 0, top: 764, width: 390, height: 80 });
    const orig = HTMLElement.prototype.getBoundingClientRect;
    const oldSize = Object.fromEntries(["innerWidth", "innerHeight"].map((name) => [name, Object.getOwnPropertyDescriptor(window, name)]));
    Object.defineProperties(window, { innerWidth: { value: 390, configurable: true }, innerHeight: { value: 844, configurable: true } });
    HTMLElement.prototype.getBoundingClientRect = function () { return this.classList.contains("story-bub") ? rect({ left: 0, top: 0, width: 358, height: 313 }) : orig.call(this); };
    try {
      const o = mk(); o.cap({ n: 1, total: 1, title: "audit", text: "x", target: "#t", place: "bl" });
      const p = placed();
      const hl = document.querySelector(".story-hl");
      const hb = { left: parseFloat(hl.style.left), top: parseFloat(hl.style.top), width: parseFloat(hl.style.width), height: parseFloat(hl.style.height) };
      expect(hb.width).toBe(110);
      expect(hb.height).toBe(50);
      expect(under(p, hb, 358, 313), JSON.stringify({ p, hb })).toBe(false);
      expect(under(p, document.querySelector(".story-bar").getBoundingClientRect(), 358, 313)).toBe(false);
      expect(p.top).toBeGreaterThanOrEqual(12);
      o.destroy();
    } finally { HTMLElement.prototype.getBoundingClientRect = orig; Object.defineProperties(window, oldSize); }
  });

  test("regression: below-first placement scrolls the target above the fixed bar and restores scroll margins", () => {
    vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    document.body.innerHTML = '<button id="t">Approve</button><div class="story-bar"></div>';
    const t = document.getElementById("t");
    const rect = (x) => ({ ...x, right: x.left + x.width, bottom: x.top + x.height });
    t.getBoundingClientRect = () => rect({ left: 100, top: 720, width: 190, height: 37 });
    document.querySelector(".story-bar").getBoundingClientRect = () => rect({ left: 14, top: 700, width: 362, height: 140 });
    const oldSize = Object.fromEntries(["innerWidth", "innerHeight"].map((name) => [name, Object.getOwnPropertyDescriptor(window, name)]));
    Object.defineProperties(window, { innerWidth: { value: 390, configurable: true }, innerHeight: { value: 844, configurable: true } });
    const rail = document.createElement("div");
    rail.getBoundingClientRect = () => rect({ left: 0, top: 780, width: 390, height: 64 });
    const scroll = vi.spyOn(t, "scrollIntoView").mockImplementation(() => {});
    const nudge = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    const o = mk();
    o.rail({ scenes: [{ key: "action", label: "Action" }], index: 0, step: 1, steps: 1 });
    const originalRail = document.querySelector(".story-rail");
    originalRail.remove();
    o.rail(null);
    rail.className = "story-rail";
    document.body.append(rail);
    try {
      o.cap({ n: 1, total: 1, title: "t", text: "x", target: t, prefer: "left" });
      expect(scroll).toHaveBeenCalledWith({ block: 'end', inline: 'nearest', behavior: 'instant' });
      expect(t.style.scrollMarginBottom).toBe("");
      expect(nudge).toHaveBeenCalledWith({ top: 66, left: 0, behavior: 'instant' });
      t.style.scrollMarginTop = "21px";
      let restored = null;
      const localScroll = t.scrollIntoView;
      t.scrollIntoView = () => { restored = { top: t.style.scrollMarginTop, bottom: t.style.scrollMarginBottom }; };
      o.cap({ n: 1, total: 1, title: "t", text: "x", target: t, prefer: "left" });
      // The previous caption is 26px high; its gap joins the bottom rail's clearance.
      expect(restored.bottom).toBe("199px");
      t.scrollIntoView = localScroll;      o.cap({ n: 1, total: 1, title: "t", text: "x", target: t, prefer: "left" });
      expect(t.style.scrollMarginTop).toBe("21px");
      o.clear(); expect(t.style.scrollMarginBottom).toBe("");
    } finally { o.destroy(); scroll.mockRestore(); nudge.mockRestore(); Object.defineProperties(window, oldSize); }
  });

  test("regression: a fixed-sheet control gets temporary clearance and exact styles return on redraw", () => {
    document.body.innerHTML = '<div id="sheet"><div id="body"><button id="approve">Approve</button></div></div><div class="story-bar"></div>';
    const sheet = document.getElementById("sheet");
    const body = document.getElementById("body");
    const approve = document.getElementById("approve");
    const rect = (x) => ({ ...x, right: x.left + x.width, bottom: x.top + x.height });
    const oldSize = Object.fromEntries(["innerWidth", "innerHeight"].map((name) => [name, Object.getOwnPropertyDescriptor(window, name)]));
    Object.defineProperties(window, { innerWidth: { value: 390, configurable: true }, innerHeight: { value: 844, configurable: true } });
    sheet.getBoundingClientRect = () => rect({ left: 0, top: 300, width: 390, height: 544 });
    body.getBoundingClientRect = () => rect({ left: 0, top: 350, width: 390, height: 494 });
    approve.getBoundingClientRect = () => rect({ left: 30, top: 690, width: 120, height: 38 });
    document.querySelector(".story-bar").getBoundingClientRect = () => rect({ left: 14, top: 580, width: 362, height: 176 });
    sheet.style.setProperty("position", "fixed");
    body.style.setProperty("overflow-y", "auto");
    sheet.style.setProperty("transform", "scale(2)", "important");
    const scroll = vi.spyOn(approve, "scrollIntoView").mockImplementation(() => {});
    const o = mk();
    try {
      o.cap({ n: 1, total: 1, title: "Approve", text: "x", target: approve });
      expect(scroll).toHaveBeenCalledWith({ block: 'end', inline: 'nearest', behavior: 'instant' });
      o.clear();
      expect(sheet.style.getPropertyValue("transform")).toBe("scale(2)");
      expect(sheet.style.getPropertyPriority("transform")).toBe("important");
      expect(body.getAttribute("style")).toBe("overflow-y: auto;");
      expect(approve.style.scrollMarginBottom).toBe("");
    } finally { o.destroy(); scroll.mockRestore(); Object.defineProperties(window, oldSize); }
  });

  test("recorded video keeps its original nearest scroll and never changes fixed-sheet styles", () => {
    document.body.innerHTML = '<div><button id="approve">Approve</button></div><div class="story-bar"></div>';
    const approve = document.getElementById("approve");
    approve.getBoundingClientRect = () => ({ left: 30, top: 690, width: 120, height: 38, right: 150, bottom: 728 });
    document.querySelector(".story-bar").getBoundingClientRect = () => ({ left: 14, top: 580, width: 362, height: 176, right: 376, bottom: 756 });
    const scroll = vi.spyOn(approve, "scrollIntoView").mockImplementation(() => {});
    const o = mk({ follow: false });
    try {
      o.cap({ n: 1, total: 1, title: "Approve", text: "x", target: approve });
      expect(scroll).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      expect(approve.parentElement.getAttribute("style")).toBeNull();
      expect(document.querySelector(".story-hl")).not.toBeNull();
    } finally { o.destroy(); scroll.mockRestore(); }
  });

  test("regression: the bubble is placed with its measured width (narrow screens), not the nominal 470", () => {
    document.body.innerHTML = '<button id="t">t</button>';
    const t = document.getElementById("t"); t.getBoundingClientRect = () => ({ left: 400, top: 400, width: 100, height: 30, right: 500, bottom: 430 });
    const orig = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () { return this.classList.contains("story-bub") ? { left: 0, top: 0, width: 300, height: 120, right: 300, bottom: 120 } : orig.call(this); };
    try {
      const o = mk(); o.cap({ n: 1, total: 1, title: "t", text: "x", target: t, prefer: "below" });
      expect(parseFloat(document.querySelector(".story-bub").style.left)).toBe(300);   // centred under the target with the measured width: 450 - 300/2 (with the nominal 470 it would be 215)
    } finally { HTMLElement.prototype.getBoundingClientRect = orig; }
  });

  test("follow: false (the recorded video) draws a caption once and leaves it exactly there: no redraw on resize or scroll", async () => {
    document.body.innerHTML = '<button id="send">Send</button>';
    const t = document.getElementById("send"); let top = 100;
    t.getBoundingClientRect = () => ({ left: 50, top, width: 80, height: 30, right: 130, bottom: top + 30 });
    const o = mk({ follow: false });
    o.cap({ n: 1, total: 1, title: "t", text: "x", target: t });
    const bub = document.querySelector(".story-bub"); expect(document.querySelector(".story-hl").style.top).toBe("95px");
    top = 300; window.dispatchEvent(new Event("resize")); document.dispatchEvent(new Event("scroll")); await new Promise((r) => setTimeout(r, 60));
    expect(document.querySelector(".story-hl").style.top).toBe("95px");          // still where it was drawn
    expect(document.querySelector(".story-bub")).toBe(bub);                      // the very same node: nothing was redrawn
    o.destroy();
  });

  test("regression: a narrow recorded video keeps nearest scrolling and never changes fixed-sheet styles", () => {
    document.body.innerHTML = '<div style="position:fixed"><button id="send">Send</button></div>';
    const oldSize = Object.fromEntries(["innerWidth", "innerHeight"].map((name) => [name, Object.getOwnPropertyDescriptor(window, name)]));
    Object.defineProperties(window, { innerWidth: { value: 390, configurable: true }, innerHeight: { value: 844, configurable: true } });
    const t = document.getElementById("send");
    const scroll = vi.spyOn(t, "scrollIntoView").mockImplementation(() => {});
    try {
      const o = mk({ follow: false }); o.cap({ n: 1, total: 1, title: "t", text: "x", target: t });
      expect(scroll).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      expect(t.parentElement.getAttribute("style")).toBe("position:fixed");
    } finally { Object.defineProperties(window, oldSize); }
  });

  test("regression: the highlight follows a resize, and stops following once cleared", async () => {
    document.body.innerHTML = '<button id="send">Send</button>';
    const t = document.getElementById("send"); let top = 100;
    t.getBoundingClientRect = () => ({ left: 50, top, width: 80, height: 30, right: 130, bottom: top + 30 });
    const o = mk();
    o.cap({ n: 1, total: 1, title: "t", text: "x", target: t });
    expect(document.querySelector(".story-hl").style.top).toBe("95px");
    top = 300; window.dispatchEvent(new Event("resize")); await new Promise((r) => setTimeout(r, 40));
    expect(document.querySelector(".story-hl").style.top).toBe("295px");
    o.clear(); top = 500; window.dispatchEvent(new Event("resize")); await new Promise((r) => setTimeout(r, 40));
    expect(document.querySelector(".story-hl")).toBeNull(); expect(document.querySelector(".story-bub")).toBeNull();
    o.destroy();
  });

  test("rule 29: a slide with a header shows it above the title, as text; a slide without one has none", () => {
    const o = mk();
    o.slide({ header: "<b>A2A</b>, and A2A with an AWS agent", title: "T", lead: "L", colA: { heading: "A", lines: ["a"] }, colB: { heading: "B", lines: ["b"] }, verdict: "V" });
    const h = document.querySelector(".story-slide .header"); expect(h.textContent).toBe("<b>A2A</b>, and A2A with an AWS agent"); expect(h.querySelector("b")).toBeNull();
    expect(h.nextElementSibling.tagName).toBe("H1");
    o.slide({ title: "T", lead: "L", colA: { heading: "A", lines: ["a"] }, colB: { heading: "B", lines: ["b"] }, verdict: "V" });
    expect(document.querySelector(".story-slide .header")).toBeNull();
  });

  test("a slide has both columns and the verdict; no image unless one is given; a broken image is removed", () => {
    const o = mk();
    const slide = { title: "T", lead: "L", colA: { heading: "A", lines: ["a1", "a2"] }, colB: { heading: "B", lines: ["b1"] }, verdict: "V" };
    o.slide({ ...slide, image: null });
    expect(document.querySelectorAll(".story-slide li")).toHaveLength(3); expect(document.querySelector(".story-slide img")).toBeNull();
    o.slide({ ...slide, image: "/assets/x.jpg" });
    const img = document.querySelector(".story-slide img"); expect(img).not.toBeNull();
    fireEvent.error(img); expect(document.querySelector(".story-slide img")).toBeNull();
    o.destroy(); expect(document.getElementById("story-style")).toBeNull();
  });
});

describe("StoryToggle", () => {
  test("Demo is the default; choosing Story calls onChange, is remembered, and Demo brings it back", () => {
    const onChange = vi.fn();
    const { unmount } = render(<StoryToggle prefix="t" onChange={onChange} />);
    expect(screen.getByTestId("story-toggle-demo")).toHaveAttribute("aria-pressed", "true");
    expect(onChange).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByTestId("story-toggle-story"));
    expect(onChange).toHaveBeenLastCalledWith(true); expect(localStorage.getItem(storyKey("t"))).toBe("story");
    unmount(); render(<StoryToggle prefix="t" />);
    expect(screen.getByTestId("story-toggle-story")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByTestId("story-toggle-demo")); expect(localStorage.getItem(storyKey("t"))).toBe("demo");
  });

  test("?story=1 turns Story on; per-lab prefixes do not share a choice", () => {
    expect(readView("t", "?story=1")).toBe("story"); expect(readView("t", "")).toBe("demo");
    localStorage.setItem(storyKey("a"), "story"); expect(readView("a", "")).toBe("story"); expect(readView("b", "")).toBe("demo");
  });

  test("its group is named Demo or Story, not View (the View menu owns that name; criterion 28)", () => {
    render(<StoryToggle prefix="t" />);
    expect(screen.getByRole("group", { name: "Demo or Story" })).toHaveAttribute("data-testid", "story-toggle");
    expect(screen.queryByRole("group", { name: "View" })).toBeNull();
  });

  test("useStoryView drives a controlled Demo | Story (TopMenu's demoStory): remembered and announced", () => {
    const seen = [];
    const onView = (e) => seen.push(e.detail.on);
    window.addEventListener("story:view", onView);
    function Probe() { const [view, choose] = useStoryView("u"); return <button type="button" data-testid="probe" onClick={() => choose(view === "story" ? "demo" : "story")}>{view}</button>; }
    render(<Probe />);
    expect(screen.getByTestId("probe")).toHaveTextContent("demo");
    fireEvent.click(screen.getByTestId("probe"));
    expect(screen.getByTestId("probe")).toHaveTextContent("story");
    expect(localStorage.getItem(storyKey("u"))).toBe("story");
    expect(seen).toEqual([true]);
    window.removeEventListener("story:view", onView);
  });

  test("blocked storage does not break the toggle", () => {
    const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    render(<StoryToggle prefix="t" />);
    fireEvent.click(screen.getByTestId("story-toggle-story"));
    expect(screen.getByTestId("story-toggle-story")).toHaveAttribute("aria-pressed", "true");
    spy.mockRestore(); set.mockRestore();
  });
});

function fakeStory(over = {}) {
  let state = { active: true, status: "showing", n: 2, total: 5, playing: false, paused: false, speed: "normal", message: "", warnings: [], canBack: true, canNext: true, ...over };
  const subs = new Set();
  const calls = [];
  const rec = (name) => (...a) => { calls.push([name, ...a]); };
  return {
    calls, set(next) { state = { ...state, ...next }; subs.forEach((f) => f(state)); },
    state: () => state, subscribe: (f) => { subs.add(f); return () => subs.delete(f); },
    next: rec("next"), back: rec("back"), exit: rec("exit"), play: rec("play"), pause: rec("pause"), resume: rec("resume"), restart: rec("restart"),
    setSpeed: rec("setSpeed"), manualInput: rec("manualInput"),
  };
}

describe("StoryBar", () => {
  test("regression: with no story running the bar leaves the page's own arrow keys and Esc alone", () => {
    const s = fakeStory({ active: false }); render(<StoryBar story={s} />);
    const right = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }); document.body.dispatchEvent(right);
    expect(right.defaultPrevented).toBe(false); fireEvent.keyDown(document.body, { key: "Escape" });
    expect(s.calls.filter((c) => c[0] !== "manualInput")).toEqual([]);
  });

  test("regression: the bar picks up a story that started before it subscribed", () => {
    const s = fakeStory({ active: false }); const real = s.state; let first = true;
    s.state = () => { if (first) { first = false; return real(); } return { ...real(), active: true }; };   // active by the time the effect runs, with no emit
    render(<StoryBar story={s} />);
    expect(screen.getByTestId("story-bar")).toBeInTheDocument();
  });

  test("the bar names the step on screen (data-step-key) for the browser tools", () => {
    const s = fakeStory({ key: "answer-1" }); render(<StoryBar story={s} />);
    expect(screen.getByTestId("story-bar")).toHaveAttribute("data-step-key", "answer-1");
  });

  test("shows nothing when Story is not active", () => {
    const s = fakeStory({ active: false }); render(<StoryBar story={s} />);
    expect(screen.queryByTestId("story-bar")).toBeNull();
  });

  test("Back, Next, Play, Exit and the speed menu drive the engine; Mock is labelled simulated", () => {
    const s = fakeStory(); render(<StoryBar story={s} mock />);
    expect(screen.getByTestId("story-simulated")).toHaveTextContent("Simulated");
    fireEvent.click(screen.getByTestId("story-back")); fireEvent.click(screen.getByTestId("story-next")); fireEvent.click(screen.getByTestId("story-play"));
    fireEvent.change(screen.getByTestId("story-speed"), { target: { value: "slower" } }); fireEvent.click(screen.getByTestId("story-exit"));
    expect(s.calls.map((c) => c[0])).toEqual(["back", "next", "play", "setSpeed", "exit"]); expect(s.calls[3][1]).toBe("slower");
  });

  test("while playing the button is Pause, then Resume; Real mode shows no simulated label", () => {
    const s = fakeStory({ playing: true }); render(<StoryBar story={s} />);
    expect(screen.queryByTestId("story-simulated")).toBeNull();
    fireEvent.click(screen.getByTestId("story-pause")); expect(s.calls.at(-1)[0]).toBe("pause");
    act(() => s.set({ paused: true })); fireEvent.click(screen.getByTestId("story-play")); expect(s.calls.at(-1)[0]).toBe("resume");
  });

  test("waiting on the viewer: the message says it is their turn and is marked for the amber wait tone; not while a run is in flight or Play is playing", () => {
    const s = fakeStory({ kind: "bubble", isPrompt: true, promptKind: "text" }); render(<StoryBar story={s} />);
    const msg = screen.getByTestId("story-msg");
    expect(msg).toHaveTextContent("Your turn: press Send, then Next"); expect(msg).toHaveAttribute("data-your-turn", "true");
    act(() => s.set({ promptKind: "press" })); expect(msg).toHaveTextContent("Your turn: press the highlighted button, then Next");
    act(() => s.set({ playing: true })); expect(msg).not.toHaveAttribute("data-your-turn");               // Play presses Send for them
    act(() => s.set({ playing: false, status: "waiting", promptKind: null, isPrompt: false })); expect(msg).not.toHaveAttribute("data-your-turn");   // waiting on the run
    act(() => s.set({ status: "stalled", message: "The run did not finish in time. Press Next to carry on, or Exit." }));
    expect(msg).toHaveAttribute("data-your-turn", "true"); expect(msg).toHaveTextContent("Press Next to carry on");
    act(() => s.set({ status: "showing", kind: "bubble", n: 3, total: 9, message: "" })); expect(msg).not.toHaveAttribute("data-your-turn"); expect(msg).toHaveTextContent("3 of 9");
    act(() => s.set({ status: "waiting", waitingOn: "viewer", promptKind: null, message: "Your turn: press Send for the question above; the story carries on when the answer is in." }));
    expect(msg).toHaveAttribute("data-your-turn", "true");                                                   // waiting on the viewer: their turn
    act(() => s.set({ waitingOn: "run", message: "Waiting for the run to finish." })); expect(msg).not.toHaveAttribute("data-your-turn");
  });

  test("a slide is labelled Slide (it has no number); a bubble shows its number among the bubbles", () => {
    const s = fakeStory({ kind: "slide", n: 2, total: 27 }); render(<StoryBar story={s} />);
    expect(screen.getByTestId("story-msg")).toHaveTextContent("Slide"); expect(screen.getByTestId("story-msg")).not.toHaveTextContent("of 27");
    act(() => s.set({ kind: "bubble", n: 3 })); expect(screen.getByTestId("story-msg")).toHaveTextContent("3 of 27");
  });

  test("Next is disabled while a run is in flight and Back at the first step", () => {
    const s = fakeStory({ status: "waiting", canNext: false, canBack: false }); render(<StoryBar story={s} />);
    expect(screen.getByTestId("story-next")).toBeDisabled(); expect(screen.getByTestId("story-back")).toBeDisabled();
    expect(screen.getByTestId("story-msg")).toHaveTextContent("Waiting for the run");
  });

  test("a failure message and unreadable values are shown, not hidden", () => {
    const s = fakeStory({ status: "stalled", message: "Play stopped: The run timed out.", warnings: ['"p1": {status} could not be read from the page'] }); render(<StoryBar story={s} />);
    expect(screen.getByTestId("story-msg")).toHaveTextContent("Play stopped: The run timed out."); expect(screen.getByTestId("story-warn")).toHaveTextContent("1 value not readable");
  });

  test("keyboard: arrows move, Esc exits, but arrows leave the question field alone", () => {
    document.body.innerHTML = '<input id="q">';
    const s = fakeStory(); render(<StoryBar story={s} />);
    fireEvent.keyDown(document.body, { key: "ArrowRight" }); fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    fireEvent.keyDown(document.getElementById("q"), { key: "ArrowRight" });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(s.calls.map((c) => c[0]).filter((n) => n !== "manualInput")).toEqual(["next", "back", "exit"]);
  });

  test("a real click outside the Play controls is manual input; one on Play is not; a page-made event is not", () => {
    document.body.innerHTML = '<button id="page">page</button>';
    const s = fakeStory({ playing: true }); render(<StoryBar story={s} isManual={(e) => e.detail === 1} />);   // jsdom cannot make a trusted event: detail 1 stands in for one
    const fire = (el, real) => el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, detail: real ? 1 : 0 }));
    const manual = () => s.calls.filter((c) => c[0] === "manualInput").length;
    fire(document.getElementById("page"), true); expect(manual()).toBe(1);
    fire(screen.getByTestId("story-pause"), true); expect(manual()).toBe(1);
    fire(document.getElementById("page"), false); expect(manual()).toBe(1);
  });

  test("by default the browser's own trusted flag decides: a script's event is not manual input", () => {
    document.body.innerHTML = '<button id="page">page</button>';
    const s = fakeStory({ playing: true }); render(<StoryBar story={s} />);
    document.getElementById("page").dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(s.calls.filter((c) => c[0] === "manualInput")).toHaveLength(0);
  });

  test("a bounded action instruction keeps its own vertical scrolling and Escape, while horizontal arrows still navigate", () => {
    document.body.innerHTML = '<div class="story-bub-action" tabindex="0" role="region" aria-label="Story caption: Instruction"></div>';
    const s = fakeStory(); render(<StoryBar story={s} />);
    const reader = document.querySelector(".story-bub-action"); reader.focus();
    for (const key of ["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End"]) fireEvent.keyDown(reader, { key });
    expect(s.calls.map((c) => c[0]).filter((n) => n !== "manualInput")).toEqual([]);
    fireEvent.keyDown(reader, { key: "ArrowRight" }); fireEvent.keyDown(reader, { key: "ArrowLeft" }); fireEvent.keyDown(reader, { key: "Escape" });
    expect(s.calls.map((c) => c[0]).filter((n) => n !== "manualInput")).toEqual(["next", "back", "exit"]);
  });

  test("when the story is done, Play is disabled and Restart appears", () => {
    const s = fakeStory({ status: "done", canNext: false }); render(<StoryBar story={s} />);
    expect(screen.getByTestId("story-play")).toBeDisabled(); fireEvent.click(screen.getByTestId("story-restart")); expect(s.calls.at(-1)[0]).toBe("restart");
  });
});
