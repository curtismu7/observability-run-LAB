// What the consumer views show before the first message (criterion 29.8): a greeting by the persona's first name and three suggestions from the
// lab's prompts (hand-offs left out). Each suggestion sends. The words live here; `greeting` is the one override a lab may pass.
//   ConsumerStarter({ user, prompts: [{ id, text, handoff? }], onPick(text), busy, greeting? })
export const firstName = (user) => {
  const first = String(user || "").trim().split(/[.@\s_-]/)[0] || "";
  return first ? first[0].toUpperCase() + first.slice(1) : "";
};

export default function ConsumerStarter({ user, prompts = [], onPick, busy = false, greeting }) {
  const name = firstName(user);
  const list = (Array.isArray(prompts) ? prompts : []).filter((p) => p && typeof p.text === "string" && p.text.trim() && !p.handoff).slice(0, 3);
  return (
    <div className="ca-hello" data-testid="ca-starter">
      <h2>{greeting || (name ? `Hi ${name}, how can I help?` : "How can I help?")}</h2>
      <p>Ask in your own words, or start with one of these.</p>
      {list.length > 0 && (
        <ul className="ca-chips" aria-label="Suggestions">
          {list.map((p, i) => (
            <li key={p.id ?? i}>
              <button type="button" aria-disabled={busy ? "true" : undefined} onClick={() => { if (!busy && onPick) onPick(p.text); }} data-testid={`ca-chip-${p.id ?? i}`}>{p.text}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
