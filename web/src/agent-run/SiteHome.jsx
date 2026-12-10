import { firstName } from "./ConsumerStarter";

// The lab's small home page (criterion 29.4) with the ONE agent docked in a corner panel (29.5). Drawn below the lab's ShellBar: it draws no
// header and no theme control (the site's nav is the ShellBar's nav; ConsumerViews passes it). The layout lives here, the look in consumer.css,
// the content in the lab's `site` object (web/src/site.js). It shows nothing the lab does not pass, and hides any button whose prompt is not one of
// the lab's prompts (a site button always sends a prompt from the lab's What to type list, verbatim).
//   SiteHome({ site, user, prompts, busy, onAsk(text), onExpand(), open, onOpen(bool), children })
//   site  { hero: { title, blurb }, section, cards: [{ id, title, sub, price?, cta, prompt }], trips?: { title, blurb, cta, prompt }, fine,
//           assistant? }   (`nav` is read by ConsumerViews)
// The panel sits below the header (height min(680px, 100dvh - 104px)), goes full screen below 600px, and closing it leaves a launcher. It traps no
// wheel or pointer events, so the page-scroll gesture (criterion 27) works over it.
const Icon = ({ d, size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={d} /></svg>
);
const EXPAND = "M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9";
const CLOSE = "M4 4l8 8M12 4l-8 8";
const CHAT = "M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z";

export const promptSet = (prompts) => new Set((Array.isArray(prompts) ? prompts : []).map((p) => (typeof p === "string" ? p : p?.text)).filter(Boolean));

export default function SiteHome({ site = {}, user, prompts = [], busy = false, onAsk, onExpand, open = true, onOpen, children }) {
  const known = promptSet(prompts);
  const has = (prompt) => typeof prompt === "string" && known.has(prompt);
  const ask = (prompt) => { if (!busy && has(prompt) && onAsk) onAsk(prompt); };
  const name = firstName(user);
  const cards = (Array.isArray(site.cards) ? site.cards : []).filter((c) => c && has(c.prompt)).slice(0, 3);
  const trips = site.trips && has(site.trips.prompt) ? site.trips : null;
  return (
    <div className="site" data-testid="site">
      <main className="site-main" id="main">
        {site.hero && (
          <section className="site-hero" data-testid="site-hero">
            {site.hero.title && <h1>{site.hero.title}</h1>}
            {site.hero.blurb && <p>{site.hero.blurb}</p>}
            <button type="button" className="site-cta" onClick={() => onOpen && onOpen(true)} data-testid="site-open-assistant"><Icon d={CHAT} />Ask the assistant</button>
          </section>
        )}
        {cards.length > 0 && (
          <section className="site-sec" aria-labelledby="site-cards-h">
            {site.section && <h2 id="site-cards-h">{site.section}</h2>}
            <ul className="site-cards">
              {cards.map((c) => (
                <li key={c.id} className="site-card" data-testid={`site-card-${c.id}`}>
                  <b className="site-card__title">{c.title}</b>
                  {c.sub && <span className="site-card__sub">{c.sub}</span>}
                  {c.price && <span className="site-card__price">{c.price}</span>}
                  <button type="button" className="site-card__cta" aria-disabled={busy ? "true" : undefined} onClick={() => ask(c.prompt)} data-testid={`site-ask-${c.id}`}>{c.cta || "Ask the assistant"}</button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {trips && (
          <section className="site-sec site-trips" data-testid="site-trips">
            <div>{trips.title && <h2>{trips.title}</h2>}{trips.blurb && <p>{trips.blurb}</p>}</div>
            <button type="button" className="site-pill" aria-disabled={busy ? "true" : undefined} onClick={() => ask(trips.prompt)} data-testid="site-ask-trips">{trips.cta || "Ask the assistant"}</button>
          </section>
        )}
        {site.fine && <p className="site-fine" data-testid="site-fine">{site.fine}</p>}
      </main>
      {/* the panel stays in the page while closed (hidden), so the agent inside it keeps its place and its state */}
      <aside className="site-panel" aria-label="Assistant" hidden={!open} data-testid="site-panel">
        <div className="site-panel__bar">
          <span className="site-panel__title"><b>{site.assistant || "Assistant"}</b>{name && <span>Signed in as {name}</span>}</span>
          {onExpand && <button type="button" className="site-icon" aria-label="Expand the assistant to the full page" title="Expand" onClick={onExpand} data-testid="site-expand"><Icon d={EXPAND} /></button>}
          <button type="button" className="site-icon" aria-label="Close the assistant" title="Close" onClick={() => onOpen && onOpen(false)} data-testid="site-close"><Icon d={CLOSE} /></button>
        </div>
        <div className="site-panel__body">{children}</div>
      </aside>
      {!open && (
        <button type="button" className="site-launcher" aria-label="Open the assistant" onClick={() => onOpen && onOpen(true)} data-testid="site-launcher"><Icon d={CHAT} size={22} /></button>
      )}
    </div>
  );
}
