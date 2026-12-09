import React, { useCallback, useEffect, useState } from "react";
import ShelfLink from "./components/ShelfLink.jsx";
import VerifyMark from "./components/VerifyMark.jsx";
import { get, post } from "./lib/api.js";
import TopMenu, { applyFontSize } from "./top-menu/TopMenu.jsx";
import TalkTrackDialog from "./talk-track/TalkTrackDialog.jsx";
import { pageTalkSteps } from "./talk-track/StoryPanel";
import Stories from "./pages/Stories.jsx";
import Limits from "./pages/Limits.jsx";
import Gateway from "./pages/Gateway.jsx";
import ReleaseBanner from "./components/ReleaseBanner.jsx";
import ModeModal from "./mode-modal/ModeModal.jsx";
import { useGateway } from "./lib/gateway.js";
import AgentRunTab from "./agent-run-tab/AgentRunTab.jsx";
import Forensics from "./pages/Forensics.jsx";
import { CustomerProvider, useCustomer } from "./customer/CustomerConfig.jsx";
import { PresentBar, PresentProvider, usePresent } from "./present/PresentMode.jsx";

const MODE_LINES = {
  mock: "Everything on this page is simulated: the Larkspur Air run, its per-layer log lines, decisions and tokens are computed by this app's mock in this process. No tenant, no network, no credentials. Real asks the gateway named in the OBSRUN_GW_* settings, owner-run.",
  real: "Calls go to the gateway set by OBSRUN_GW_URL with your agent keys; the listing, the refusal words and the per-layer record are what it returns. The callers, the airline words and the run-observability pane are still this lab's; layers the gateway does not report are labelled, never invented.",
};

const PAGES = [["agent", "Agent run"], ["gateway", "Run"], ["forensics", "Forensics"], ["stories", "Stories"], ["limits", "Limits"]];
const store = {
  read(k) { try { return localStorage.getItem(k); } catch { return null; } },
  write(k, v) { try { localStorage.setItem(k, v); } catch { /* storage may be blocked */ } },
};

function Shell() {
  const present = usePresent();
  const customer = useCustomer();
  const [talkOpen, setTalkOpen] = useState(false);
  const [page, setPage] = useState(() => (PAGES.some(([id]) => id === window.location.hash.slice(1)) ? window.location.hash.slice(1) : "agent"));
  const [theme, setTheme] = useState(() => store.read("observability-run-theme") || "system");
  const [fontStep, setFontStep] = useState(() => { const f = store.read("observability-run.font"); return ["S", "M", "L"].includes(f) ? f : "M"; });
  const [modeInfo, setModeInfo] = useState(null);
  const [modeNote, setModeNote] = useState("");
  const [consoleControls, setConsoleControls] = useState(null);
  const gw = useGateway(); // the simulated gateway: lives here so Reset can restore it with the diagram

  useEffect(() => { get("/api/info").then((r) => setModeInfo(r.data)).catch(() => {}); }, []);
  const chooseMode = useCallback((source) => {
    if (source === (modeInfo?.source || "mock")) return;
    post("/api/mode", { source }).then((r) => {
      if (r.ok && r.data?.source) { setModeInfo(r.data); setModeNote(""); }
      else setModeNote(r.data?.message || `the switch was refused (HTTP ${r.status})`);
    }).catch((e) => setModeNote(e.message));
  }, [modeInfo]);
  useEffect(() => {
    if (theme === "system") document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", theme);
    store.write("observability-run-theme", theme);
  }, [theme]);
  useEffect(() => {
    applyFontSize(fontStep);
    store.write("observability-run.font", fontStep);
  }, [fontStep]);
  useEffect(() => { window.location.hash = page; }, [page]);
  useEffect(() => { document.title = `${PAGES.find(([id]) => id === page)?.[1] || "Observability run"} · Larkspur Air observability run lab`; }, [page]);

  const source = modeInfo?.source || "mock";
  const onConsoleViewChange = useCallback((view, extra) => { setConsoleControls(extra); }, []);
  const reset = useCallback(() => {
    gw.reset();
    // TopMenu dispatches Start over for both desktop and phone Reset. The mounted
    // Console keeps publishing its destination controls; clearing them here removes
    // the only way to switch views, with no dependency change to publish them again.
  }, [gw.reset]);
  return (
    <>
      <a className="skip" href={page === "agent" ? "#agent-page" : "#main"} onClick={(e) => { e.preventDefault(); document.getElementById(page === "agent" ? "agent-page" : "main")?.focus(); }}>Skip to content</a>
      <header className="shell-bar">
        <span className="shell-brand">
          <span className="shell-logo" aria-hidden="true">LA</span>
          <h1>{customer.name ? `${customer.name} observability run lab` : "Larkspur Air observability run lab"}</h1>
          <span className={`shell-badge${source === "real" ? " shell-badge--real" : ""}`} data-testid="mode-badge">{source === "real" ? "Real" : "Mock"}</span>
        </span>
        <nav className="shell-nav" aria-label="Pages">
          {PAGES.map(([id, label]) => (
            <a key={id} href={`#${id}`} aria-current={page === id ? "page" : undefined} onClick={(e) => { e.preventDefault(); setPage(id); }}>{label}</a>
          ))}
        </nav>
        <TopMenu
          mode={{ value: source === "real" ? "real" : "mock", onChange: chooseMode, realAvailable: modeInfo?.realAvailable !== false, realHint: modeInfo?.realReason || undefined }}
          theme={{ value: theme === "system" ? "auto" : theme, onChange: (t) => setTheme(t === "auto" ? "system" : t) }}
          fontSize={{ value: fontStep, onChange: setFontStep }}
          present={{ active: Boolean(present?.present), onToggle: () => present?.set(!present?.present), label: "Present" }}
          talkTrack={{ active: talkOpen, onToggle: () => setTalkOpen((v) => !v) }}
          help={{ href: "https://github.com/curtismu7/observability-run-LAB#readme" }}
          version={modeInfo?.version || null}
          onReset={reset}
          extra={page === "agent" ? consoleControls : undefined}
        >
          <ShelfLink />
          <VerifyMark id="observability-run-lab" />
        </TopMenu>
      </header>
      <ModeModal mode={source === "real" ? "real" : "mock"} lines={MODE_LINES} storageKey="observability-run-mode" />
      {page === "agent" ? <>
        <div id="agent-page" className="page" tabIndex={-1}>
          <ReleaseBanner source={source} />
          {modeNote && <p className="notice" role="status" data-testid="mode-note">{modeNote}</p>}
          <PresentBar />
          <AgentRunTab mode={source} onViewChange={onConsoleViewChange} />
        </div>
      </> : <main className="page" id="main" tabIndex={-1}>
        <ReleaseBanner source={source} />
        {modeNote && <p className="notice" role="status" data-testid="mode-note">{modeNote}</p>}
        <PresentBar />
        {page === "gateway" && <Gateway gw={gw} modeSource={source} theme={theme} />}
        {page === "forensics" && <Forensics />}
        {page === "stories" && <Stories />}
        {page === "limits" && <Limits />}
      </main>}
      <TalkTrackDialog isOpen={talkOpen} onClose={() => setTalkOpen(false)} talk={pageTalkSteps()} />

    </>
  );
}

export default function App() {
  return <PresentProvider><CustomerProvider><Shell /></CustomerProvider></PresentProvider>;
}
