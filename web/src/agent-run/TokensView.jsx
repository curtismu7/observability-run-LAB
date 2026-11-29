// The Tokens view of the evidence column: which tokens the run issued, in order, and what each exchange changed in the claims.
// Everything is read from the hops (a hop's kind, fact and claimDiff); nothing is invented, and claims are shown through the shared
// JsonPane (rule 24: coloured, Form | JSON, important claims marked, whole JWTs decoded), which the lab passes in as `JsonView` (its own pinned copy; the
// lab's path to it differs, so nothing here imports it). Decoding is not verification.
// A lab with other token-issuing hops passes `tokenKinds` ({ kind: "Label" }) to add to the defaults.
export const TOKEN_KINDS = { "sign-in": "User token", "actor-token": "Agent token", "token-exchange": "Delegated token" };

export default function TokensView({ shown, selected, onSelect, tokenKinds, JsonView }) {
  const kinds = { ...TOKEN_KINDS, ...(tokenKinds || {}) };
  const issued = shown.filter((h) => kinds[h.kind] && h.verdict !== "skip");
  if (!issued.length) return <p className="empty-state" data-testid="tokens-empty">No token has been issued yet. Run a use case and each token appears here as it is issued.</p>;

  const withDiff = shown.filter((h) => h.claimDiff && (h.claimDiff.before || h.claimDiff.after));
  const hop = withDiff.find((h) => h.n === selected) || withDiff[withDiff.length - 1];
  const diff = hop && hop.claimDiff;

  return (
    <div className="tk" data-testid="tokens-view">
      <ol className="tk-chain" aria-label="Tokens issued in this run, in order">
        {issued.map((h) => (
          <li key={h.n}>
            <button type="button" className="tk-chip" aria-pressed={selected === h.n ? "true" : "false"} onClick={() => onSelect(h.n)}>
              <span className="tk-chip__n">{h.n}</span>
              <span className="tk-chip__t"><b>{kinds[h.kind]}</b><span className="ev-muted">{h.fact || h.title}</span></span>
            </button>
          </li>
        ))}
      </ol>
      {diff ? (
        <section className="tk-diff" aria-label={`What step ${hop.n} changed in the claims`}>
          <h3 className="tk-diff__title"><span className="step-num" aria-hidden="true">{hop.n}</span>{hop.title}: what changed in the claims</h3>
          <p className="ev-muted" data-testid="tokens-changed">
            Changed: {(diff.changed || []).join(", ") || "nothing"}
          </p>
          <div className="tk-diff__cols">
            <JsonView value={diff.before || {}} label="Before: the token this step received" testId="tokens-before" hot={diff.changed || []} />
            <JsonView value={diff.after || {}} label="After: the token this step issued" testId="tokens-after" hot={diff.changed || []} />
          </div>
        </section>
      ) : <p className="empty-state">No step in this run changed a token's claims.</p>}
    </div>
  );
}
