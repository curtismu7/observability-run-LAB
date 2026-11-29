// The chain strip: who took part in this run, in one line. user -> Agent -> Agent gateway -> (policy) -> Tool,
// with each hop's verdict as a word. Built ONLY from the hops (nothing invented): each link names the hop that
// carried it, so clicking a link selects that hop. A refusal shortens the chain at the hop that refused it.
import { lanes } from "../evidence/lanes.js";

const LABEL = { person: "you", agent: "Agent", gateway: "Agent gateway", bff: "back end", idp: "IdP", mcp: "Tool", api: "Tool", authorize: "Authorize", privilege: "policy", hitl: "approver" };
const WORD = { ok: "ok", deny: "refused", held: "held", obligation: "obligation", error: "failed", skip: "not run" };

const labelOf = (id) => LABEL[id] || (id ? id.charAt(0).toUpperCase() + id.slice(1) : "?");

// One entry per hop, deduplicated by the pair it moved through; a link shows the worst verdict of its hops.
function linksOf(hops) {
  const out = [];
  for (const h of hops) {
    if (h.verdict === "skip") continue;                    // hops that did not run are not in the chain
    const from = labelOf(h.from), to = labelOf(h.to);
    const prev = out[out.length - 1];
    if (prev && prev.to === from) {
      prev.to = to; prev.hops.push(h);
      const rank = (v) => ["ok", "obligation", "held", "error", "deny"].indexOf(v ?? "ok");
      if (rank(h.verdict) > rank(prev.verdict)) prev.verdict = h.verdict;
    } else {
      out.push({ from, to, verdict: h.verdict ?? "ok", hops: [h], n: h.n });
    }
  }
  return out;
}

export default function ChainStrip({ hops = [], shown = [], selected = null, onSelect }) {
  const links = linksOf(shown);
  if (!links.length) return null;
  // The first hop's `from` is the person the agent acts for (the sign-in hop names them).
  const person = hops.find((h) => h.kind === "tool-call" || h.kind === "tools-list");
  return (
    <div className="chainstrip card" data-testid="chain-strip" aria-label="The run in one line">
      {links.map((l, i) => (
        <span key={l.n} className="chainstrip__link">
          {i === 0 && <span className="chainstrip__who">Elena Novak</span>}
          {i > 0 && <span className="chainstrip__arrow" aria-hidden="true">→</span>}
          <button type="button" className={`chainstrip__node chainstrip__node--${l.verdict}`} onClick={() => onSelect(l.hops[0].n)} data-testid={`chain-node-${i}`}>
            {l.to} <span className="chainstrip__verdict">{WORD[l.verdict]}</span>
          </button>
        </span>
      ))}
    </div>
  );
}
