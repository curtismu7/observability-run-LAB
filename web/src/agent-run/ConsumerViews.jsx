import { useCallback, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ShellBar from "../top-menu/ShellBar.jsx";
import AgentRunLayout from "./AgentRunLayout";
import ConsumerStarter from "./ConsumerStarter";
import SiteHome, { promptSet } from "./SiteHome";
import useStartView from "./useStartView";
import ViewSwitch from "./ViewSwitch";
import { AgentSlotProvider as SlotAttachProvider, AgentSlot } from "./AgentSlot";
export { AgentSlotProvider, AgentSlot } from "./AgentSlot";
import { ConsumerViewContext, SKIN } from "./consumerView";
import useAutoStory from "../story/useAutoStory.js";
import "./consumer.css";

// How the three views fit together (criterion 29; one change, one file): the lab's site with the agent in a corner panel, the same agent on a full
// page, and the details page (today's Agent + Evidence page). A lab renders ONE of these and nothing else for its views:
//
//   <ConsumerViews labId site user prompts busy onAsk shellBar agent layoutProps details overlays greeting? />
//     labId        the lab's id (view memory, chat store, steps choice)
//     site         the lab's web/src/site.js object (SiteHome.jsx); its `nav: [{ label, prompt }]` becomes the ShellBar nav on the consumer views
//     user         the signed-in persona (the greeting's first name)
//     prompts      [{ id, text, handoff? }] the lab's What to type prompts; a site button whose prompt is not here is hidden
//     busy         the agent is working (site buttons and suggestions wait)
//     onAsk(text)  the lab's send: the same function its composer calls
//     shellBar     the lab's ShellBar props (brand, nav for the details page, mode, theme, ...); the view switch is added here, after the lab's own extra (kept)
//     agent        the lab's ONE <AgentColumn> element, built once
//     layoutProps  the lab's AgentRunLayout props (labId, onStartOver, denyHeld, heldAt, onAnswer, evidence); evidence shows on the details page only
//     details      (slot) => the lab's details page, with `slot` where the agent + evidence layout goes (an element is also accepted when it renders
//                  <AgentSlot /> itself)
//     overlays     sign-in, phone, mode notice: rendered in every view
//     story        auto Story (shared/story, spec docs/specs/2026-12-07-auto-story.md): { runHops() -> the hops of the run on screen, held (the run waits
//                  at a hold), holdApproved (false after a hold is declined or dismissed), answerHold(approve) (Mock Play only), mode ('mock' | 'real' from /api/info; never the bar's default, and null means no Story), modeKnown (true
//                  only once /api/info has answered: Story never starts before), overrides? }. Given, Story's Demo | Story control is top-menu
//                  T2 and the walk drives these views (needs shared/story vendored beside agent-run); left out, no Story.
//
// The agent is mounted ONCE, at a fixed place in this tree, and portalled into whichever view is on screen (the AgentColumn trick), so switching views
// never re-mounts it: the conversation, a draft, the steps choice and the run all stay. The words of the switch live here.
export default function ConsumerViews({ labId, site = {}, user, prompts = [], busy = false, onAsk, shellBar = {}, agent, layoutProps = {}, details, overlays = null, greeting, story = null }) {
  const [view, setView] = useStartView(labId);
  const back = useRef(view === "full" ? "full" : "site"); // the consumer look the visitor left for the details page
  const [open, setOpen] = useState(true);
  const [host] = useState(() => {
    if (typeof document === "undefined") return null;
    const el = document.createElement("div");
    el.className = "ca-agent-host";
    el.style.display = "contents";
    return el;
  });
  const put = useCallback((el) => { if (host && host.parentNode !== el) el.appendChild(host); }, [host]);
  const consumer = view !== "details";
  const known = promptSet(prompts);
  const ask = (text) => { if (busy || !onAsk) return; if (view === "site") setOpen(true); onAsk(text); };
  // The memoised starter keeps one stable function that always calls the newest ask (and so the lab's newest onAsk, e.g. after Mock -> Real).
  const askRef = useRef(ask);
  askRef.current = ask;
  const askLatest = useCallback((text) => askRef.current(text), []);
  const go = (next) => { if (next === "details" && view !== "details") back.current = view; setView(next); };
  const starter = <ConsumerStarter user={user} prompts={prompts} busy={busy} onPick={askLatest} greeting={greeting} />;
  const ctx = useMemo(() => ({ view, consumer, skin: SKIN[view], starter }), [view, consumer, user, prompts, busy, greeting]); // eslint-disable-line react-hooks/exhaustive-deps

  const siteNav = (Array.isArray(site.nav) ? site.nav : []).filter((n) => n && known.has(n.prompt)).slice(0, 2);
  const nav = consumer
    ? (siteNav.length ? { items: siteNav.map((n, i) => ({ id: `site-${i}`, label: n.label })), current: null, onSelect: (id) => { const n = siteNav[Number(id.slice(5))]; if (n) ask(n.prompt); } } : undefined)
    : shellBar.nav;
  const title = consumer ? "Today's agent and evidence page, same conversation" : "Back to the consumer assistant, same conversation";
  const toggle = () => go(consumer ? "details" : back.current);
  // The lab's own extra ({ node, sheet } or a bare node) stays, before the view switch.
  const own = shellBar.extra;
  const ownNode = own && typeof own === "object" && "node" in own ? own.node : own;
  const ownSheet = own && typeof own === "object" && "sheet" in own ? own.sheet : null;
  const extra = {
    node: <>{ownNode}<ViewSwitch details={!consumer} onSwitch={toggle} title={title} /></>,
    sheet: <>{ownSheet}<ViewSwitch details={!consumer} onSwitch={toggle} sheet /></>,
  };
  const slot = <AgentSlot />;
  // Auto Story drives these views through this interface only: a view switch is setView, never a re-run (criterion 29.1).
  // Its mode is story.mode and nothing else: never the bar's mode, which may still be its 'mock' default when /api/info failed (null: no Story).
  const auto = useAutoStory({ labId, site, prompts, enabled: !!story, overrides: story?.overrides,
    api: { view, setView: go, sendPrompt: ask, answerHold: story?.answerHold, runHops: story?.runHops, busy, held: story?.held, mode: story?.mode, modeKnown: story?.modeKnown,
      ...("holdApproved" in (story || {}) ? { holdApproved: story.holdApproved } : {}), open: () => setOpen(true) } });

  let page;
  if (view === "site") {
    page = (
      <SiteHome site={site} user={user} prompts={prompts} busy={busy} onAsk={ask} onExpand={() => go("full")} open={open} onOpen={(v) => setOpen(v !== false)}>
        <div className="ca" data-view="panel">{slot}</div>
      </SiteHome>
    );
  } else if (view === "full") {
    page = (
      <main className="ca-page" id="main">
        <div className="ca-page__bar"><button type="button" className="site-pill" onClick={() => go("site")} data-testid="ca-back-to-site">Back to site</button></div>
        <div className="ca" data-view="clean">{slot}</div>
      </main>
    );
  } else {
    page = <div className="ca" data-view="details" style={{ display: "contents" }}>{typeof details === "function" ? details(slot) : details}</div>;
  }
  const evidence = view === "details" ? layoutProps.evidence : null;
  return (
    <ConsumerViewContext.Provider value={ctx}>
      <SlotAttachProvider value={put}>
      <ShellBar {...shellBar} nav={nav} extra={extra} demoStory={story ? auto.demoStory : shellBar.demoStory} />
      <div className="ca-view" data-ca-view={view} key={view}>{page}</div>
      {host && createPortal(<AgentRunLayout {...layoutProps} labId={layoutProps.labId ?? labId} agent={agent} evidence={evidence} />, host)}
      {overlays}
      {auto.bar}
      </SlotAttachProvider>
    </ConsumerViewContext.Provider>
  );
}
