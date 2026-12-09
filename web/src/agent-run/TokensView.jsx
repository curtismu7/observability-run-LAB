import { useEffect, useMemo, useRef, useState } from "react";
import { CLAIM_WORDS, actCheck, actChain, bindingsOf, decodeJwt, host, lifetime, lifetimeSeconds, tokensOf } from "./tokenChain";

// exp as a UTC time, or null when it is not a time a Date can hold.
const expiresAt = (exp) => { const d = new Date(typeof exp === "number" ? exp * 1000 : NaN); return Number.isNaN(d.getTime()) ? null : `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`; };

// The Tokens view of the evidence column (criterion 26, approved 2026-12-06). Every token the run carried, found in the hops themselves (raw JWTs
// and already-decoded ones), so a lab no longer has to list its token kinds:
//   1. the chain: one card per token in the order it first appeared (what it is, who made it, who it is for, how long it lives, where it went);
//   2. how they tie together: each binding the tokens carry (ath, cnf, kid, client_id, htm/htu, act), recomputed here where it can be;
//   3. the selected token: coloured raw form, header and claims through the lab's JsonPane, and every claim in plain words.
// A lab's older claimDiff hops still get their before/after section. Decoding is not verification: signatures are not checked.
// Run's tokens | Try a change (owner, 2026-12-06; first named Decoder | Encoder, the test ids keep those names). Run's tokens is the above,
// plus a box that decodes a pasted JWT in the browser (nothing is sent). Try a change (the Encoder) opens a token's header and claims for editing and rebuilds it as you type; the lesson is the signature: keep the original
// (tampered once anything changes), sign with a throwaway key made in the browser (valid, but from a key the issuer never published), or
// none (alg none). No secret or real key is ever typed here, and nothing pasted, edited or signed leaves the page.
// A token the lab masks stays masked (listed, never decoded); a token-shaped string that does not decode gets a card that says so. With no
// token in the run the view says so and still offers the decoder and the Encoder (which then starts from a made-up example). Without WebCrypto
// (the page is not a secure context) the throwaway key is off, with the reason. The lab's JsonView is optional: the view has its own decoder.
export const TOKEN_KINDS = { "sign-in": "User token", "actor-token": "Agent token", "token-exchange": "Delegated token" };
const MARK = { checked: "✓", failed: "✗", same: "=", unchecked: "?" };
const STATE_WORD = { checked: "checked here", failed: "does not match", same: "same value", unchecked: "cannot check" };

// One token box with its own Encoded | Decoded switch (owner, 2026-12-06): the same three parts, in the same colours, either as sent or decoded.
const json = (seg) => { try { const t = seg.replace(/-/g, "+").replace(/_/g, "/"); return JSON.stringify(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t + "=".repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0)))), null, 2); } catch { return null; } };
export function RawToken({ raw }) {
  const [view, setView] = useState("encoded");
  const [h, p, s] = raw.split(".");
  const hj = json(h), pj = json(p);
  return (
    <div className="tkc-box" data-view={view}>
      <div className="seg tkc-box__switch" role="group" aria-label="Show the token">
        <button type="button" aria-pressed={view === "encoded"} onClick={() => setView("encoded")} data-testid="token-encoded">Encoded</button>
        <button type="button" aria-pressed={view === "decoded"} onClick={() => setView("decoded")} data-testid="token-decoded">Decoded</button>
      </div>
      {view === "encoded" ? (
        <p className="tkc-raw" aria-label="The token as sent: header, claims and signature">
          <span className="tkc-raw__h">{h}</span>.<span className="tkc-raw__p">{p}</span>.<span className="tkc-raw__s">{s}</span>
        </p>
      ) : (
        <div className="tkc-dec" aria-label="The token decoded: header, claims and signature">
          <section><h4 className="tkc-raw__h">Header <span className="ev-muted">how it is signed</span></h4><pre className="tkc-raw__h">{hj ?? "not JSON"}</pre></section>
          <section><h4 className="tkc-raw__p">Claims <span className="ev-muted">what it says</span></h4><pre className="tkc-raw__p">{pj ?? "not JSON"}</pre></section>
          <section><h4 className="tkc-raw__s">Signature <span className="ev-muted">{s ? "not checked on this page" : "none (alg none)"}</span></h4><pre className="tkc-raw__s">{s || "(empty)"}</pre></section>
        </div>
      )}
    </div>
  );
}

const show = (k, v) => {
  if ((k === "exp" || k === "iat" || k === "nbf" || k === "auth_time") && typeof v === "number") return `${v} (${new Date(v * 1000).toLocaleString()})`;
  if (typeof v === "string") return v.length > 90 ? `${v.slice(0, 87)}…` : v;
  const j = JSON.stringify(v);
  return j.length > 90 ? `${j.slice(0, 87)}…` : j;
};

function Glossary({ token }) {
  const rows = [
    ...Object.entries(token.header || {}).map(([k, v]) => ["header", k, v]),
    ...Object.entries(token.payload).map(([k, v]) => ["claims", k, v]),
  ];
  return (
    <table className="tkc-gloss" data-testid="tokens-glossary">
      <caption className="sr-only">Every part of token {token.idx} in plain words</caption>
      <thead><tr><th scope="col">Part</th><th scope="col">Value</th><th scope="col">What it means</th></tr></thead>
      <tbody>
        {rows.map(([where, k, v]) => (
          <tr key={`${where}.${k}`}>
            <th scope="row"><code>{k}</code><span className="ev-muted"> {where}</span></th>
            <td><code className="tkc-gloss__v">{show(k, v)}</code></td>
            <td>{CLAIM_WORDS[k] || <span className="ev-muted">A claim this issuer adds.</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const enc = (obj) => b64u(new TextEncoder().encode(JSON.stringify(obj)));
const parse = (text) => { try { const v = JSON.parse(text); return v && typeof v === "object" && !Array.isArray(v) ? { v } : { err: "It must be a JSON object: { … }" }; } catch (e) { return { err: String(e.message || e) }; } };
const pretty = (o) => JSON.stringify(o ?? {}, null, 2);
const changedKeys = (a = {}, b = {}) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));

const SIGN = {
  keep: "Keep the original signature",
  throwaway: "Sign with a throwaway key (made in your browser)",
  none: "No signature (alg: none)",
};
// With no token in the run the Encoder starts from a made-up example (its own iss says so), never from nothing.
const EXAMPLE = { id: "example", idx: "example", role: "Example token", raw: null, header: { alg: "ES256", typ: "JWT" }, payload: { iss: "https://issuer.example", sub: "user-123", aud: "https://api.example", scope: "read", iat: 1767225600, exp: 1767229200 } };
// A throwaway key needs WebCrypto, which a browser offers only in a secure context (https or localhost).
const canSign = () => typeof crypto !== "undefined" && Boolean(crypto?.subtle?.generateKey) && (typeof window === "undefined" || window.isSecureContext !== false);

function Encoder({ tokens, start }) {
  const [base, setBase] = useState(start?.id || null);
  const src = tokens.find((t) => t.id === base) || start || EXAMPLE;
  const [head, setHead] = useState(pretty(src?.header));
  const [body, setBody] = useState(pretty(src?.payload));
  const [sign, setSign] = useState(src?.raw ? "keep" : "none");
  const signing = canSign();
  const [out, setOut] = useState({ token: "", note: "", state: "same" });
  const [key, setKey] = useState(null);
  const load = (t) => { setBase(t.id); setHead(pretty(t.header)); setBody(pretty(t.payload)); setSign(t.raw ? "keep" : "none"); };
  useEffect(() => { if (start && !tokens.some((t) => t.id === base)) load(start); }, [start?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const h = parse(head), p = parse(body);
  const changed = src ? [...changedKeys(src.header || {}, h.v || {}).map((k) => `header.${k}`), ...changedKeys(src.payload, p.v || {})] : [];
  useEffect(() => {
    let live = true;
    (async () => {
      if (h.err || p.err) { setOut({ token: "", note: "Fix the JSON above to see the token.", state: "bad" }); return; }
      if (sign === "keep") {
        const raw = src?.raw;
        if (!changed.length && raw) { setOut({ token: raw, note: "Unchanged: this is exactly the token the run carried, with its own signature.", state: "same" }); return; }
        const sig = raw ? raw.split(".")[2] : "";
        setOut({ token: raw ? `${enc(h.v)}.${enc(p.v)}.${sig}` : "", note: raw ? `Tampered: you changed ${changed.join(", ")}. The signature was made over the original header and claims, so every receiver that checks it refuses this token.` : "There is no original signature to keep: this token's raw form is not on the page. Choose a throwaway key or none.", state: "bad" });
        return;
      }
      if (sign === "none") {
        const hv = { ...h.v, alg: "none" };
        setOut({ token: `${enc(hv)}.${enc(p.v)}.`, note: "alg none: no signature at all. Receivers must refuse it; accepting alg none is a classic JWT vulnerability.", state: "bad" });
        return;
      }
      if (!signing) { setOut({ token: "", note: "This page cannot make a key here (no WebCrypto: the page is not a secure context).", state: "bad" }); return; }
      let k = key;
      if (!k) { k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]); if (live) setKey(k); }
      const hv = { ...h.v, alg: "ES256", kid: "throwaway-key-made-in-this-browser" };
      const input = `${enc(hv)}.${enc(p.v)}`;
      const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k.privateKey || k, new TextEncoder().encode(input));
      if (live) setOut({ token: `${input}.${b64u(sig)}`, note: "Validly signed, but with a throwaway key made in this browser (not kept). The issuer never published it, so a receiver that looks up kid in the issuer's JWKS refuses it: only the issuer's key makes a token it will accept.", state: "warn" });
    })().catch((e) => { if (live) setOut({ token: "", note: `Could not sign here: ${e.message}`, state: "bad" }); });
    return () => { live = false; };
  }, [head, body, sign, base]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="tke" data-testid="tokens-encoder">
      <p className="tkc-lead">{src === EXAMPLE ? "No token in this run yet, so this starts from a made-up example." : "Start from a token the run carried,"} Change anything, and watch what happens to the signature. Nothing here is sent anywhere.</p>
      <p className="tkc-steps" role="group" aria-label="Token to start from">
        {tokens.map((t) => <button key={t.id} type="button" className="tkc-step" aria-pressed={t.id === src.id ? "true" : "false"} onClick={() => load(t)}>{t.idx}. {t.role}</button>)}
        <button type="button" className="tkc-step" onClick={() => load(src)}>Reset</button>
      </p>
      <div className="tke-cols">
        <label className="tke-field"><span>Header</span>
          <textarea value={head} onChange={(e) => setHead(e.target.value)} spellCheck={false} rows={Math.min(10, head.split("\n").length + 1)} aria-invalid={h.err ? "true" : undefined} data-testid="encoder-header" />
          {h.err && <span className="tke-err">{h.err}</span>}
        </label>
        <label className="tke-field"><span>Claims</span>
          <textarea value={body} onChange={(e) => setBody(e.target.value)} spellCheck={false} rows={Math.min(16, body.split("\n").length + 1)} aria-invalid={p.err ? "true" : undefined} data-testid="encoder-claims" />
          {p.err && <span className="tke-err">{p.err}</span>}
        </label>
      </div>
      <fieldset className="tke-sign">
        <legend>Signature</legend>
        {Object.entries(SIGN).map(([k, label]) => {
          const off = (k === "throwaway" && !signing) || (k === "keep" && !src?.raw);
          return <label key={k}><input type="radio" name="tke-sign" value={k} checked={sign === k} disabled={off} onChange={() => setSign(k)} /> {label}</label>;
        })}
        {!signing && <p className="ev-muted" data-testid="encoder-no-crypto">A throwaway key needs your browser's WebCrypto, which it offers only on a secure page (https or localhost). Keep and none still work.</p>}
      </fieldset>
      <section className="tke-out" aria-live="polite">
        <h3 className="tkc-h">Encoded token{changed.length > 0 && <span className="ev-muted"> · changed: {changed.join(", ")}</span>}</h3>
        {out.token ? <RawToken raw={out.token} /> : null}
        <p className="tke-note" data-state={out.state} data-testid="encoder-note">{out.note}</p>
        {out.token && <button type="button" className="tkc-step" onClick={() => navigator.clipboard?.writeText(out.token)}>Copy token</button>}
      </section>
    </div>
  );
}

function Pasted({ JsonView }) {
  const [text, setText] = useState("");
  const raw = (text.match(/eyJ[\w-]*\.[\w-]*\.[\w-]*/) || [])[0];
  const d = raw ? decodeJwt(raw) : null;
  return (
    <details className="tkp">
      <summary>Decode your own token</summary>
      <p className="ev-muted">Paste a JWT. It is decoded here in your browser and is not sent anywhere. Decoding does not check the signature.</p>
      <textarea className="tkp-in" value={text} onChange={(e) => setText(e.target.value)} rows={3} spellCheck={false} placeholder="eyJhbGciOi…" aria-label="A JWT to decode" data-testid="tokens-paste" />
      {text && !d && <p className="tke-err">That is not a JWT this page can decode (three base64url parts, the first two JSON).</p>}
      {d && <>
        <RawToken raw={raw} />
        {JsonView && <div className="tk-diff__cols"><JsonView value={d.header} label="Header" testId="paste-header" /><JsonView value={d.payload} label="Claims" testId="paste-claims" /></div>}
        <Glossary token={{ idx: "pasted", header: d.header, payload: d.payload }} />
      </>}
    </details>
  );
}

// The act line (actCheck): words first, so the state never rests on colour.
const ACT_WORD = {
  missing: "No act claim: this token should name the agent acting for the user, and it does not.",
  unchecked: "Should carry an act claim; this page cannot read the token, so it is not checked.",
};
// An act claim is there but names no actor in act.sub (a number, a blank, only a client_id): say so, never "No act claim" (kit round 4).
const NO_SUB = "No actor in act.sub: this token has an act claim, but it does not name the agent acting for the user in act.sub (RFC 8693).";
const ActLine = ({ state, testId, className, token }) => {
  const word = state === "missing" && token?.payload?.act !== undefined ? NO_SUB : ACT_WORD[state];
  return word ? <span className={className} data-state={state} data-testid={testId}>{word}</span> : null;
};

export default function TokensView({ shown, selected, onSelect, JsonView, expectAct, selectedTokenId = null, onSelectToken = null }) {
  const all = useMemo(() => tokensOf(shown), [shown]);
  const tokens = all; // every card, masked and unreadable included
  const readable = useMemo(() => all.filter((t) => t.payload), [all]);
  const [bindings, setBindings] = useState([]);
  const [pick, setPicked] = useState(null);
  const [mode, setMode] = useState("decode");
  useEffect(() => { let live = true; bindingsOf(tokens, shown).then((b) => { if (live) setBindings(b); }).catch(() => { if (live) setBindings([]); }); return () => { live = false; }; }, [tokens, shown]);
  // A step picked in another view picks the token that step carried. Only a new pick does: a hop revealed during a run (new `tokens`)
  // never takes away the token the visitor clicked.
  const tokensNow = useRef(tokens);
  tokensNow.current = tokens;
  useEffect(() => { const t = tokensNow.current.find((x) => x.seen.some((s) => s.n === selected)); if (t) setPicked(t.id); }, [selected]);

  const withDiff = shown.filter((h) => h.claimDiff && (h.claimDiff.before || h.claimDiff.after));
  const cur = tokens.find((t) => t.id === (selectedTokenId ?? pick)) || tokens[0];
  // A pop-out shares one selection between its title and body. Standalone Evidence keeps its original internal selection.
  const pickToken = (id) => { if (onSelectToken) onSelectToken(id); else setPicked(id); };
  const longest = Math.max(1, ...readable.map((t) => lifetimeSeconds(t.payload) || 0));
  const diffHop = withDiff.find((h) => h.n === selected) || withDiff[withDiff.length - 1];
  const checked = bindings.filter((b) => b.state === "checked").length;

  const modes = (
    <div className="seg tk-mode" role="group" aria-label="Token tool">
      <button type="button" aria-pressed={mode === "decode"} onClick={() => setMode("decode")} data-testid="tokens-mode-decode">Run&apos;s tokens</button>
      <button type="button" aria-pressed={mode === "encode"} onClick={() => setMode("encode")} data-testid="tokens-mode-encode">Try a change</button>
    </div>
  );
  if (mode === "encode") return <div className="tk tkc" data-testid="tokens-view">{modes}<Encoder tokens={readable} start={cur?.payload ? cur : readable[0]} /></div>;

  return (
    <div className="tk tkc" data-testid="tokens-view">
      {modes}
      {!tokens.length && !withDiff.length && <p className="empty-state" data-testid="tokens-empty">No token has been carried yet. Run a use case and each token appears here as soon as a step carries it.</p>}
      {tokens.length > 0 && <>
        <p className="tkc-lead">
          <strong>{tokens.length} token{tokens.length === 1 ? "" : "s"}</strong> in this run, in the order they first appeared.
          {" "}Decoded here in your browser{checked ? `; ${checked} of the ties between them were recomputed here and match` : ""}. Signatures are not verified on this page.
        </p>
        <ol className="tkc-chain" aria-label="Tokens in this run, in order">
          {tokens.map((t) => {
            if (!t.payload) return (
              <li key={t.id}>
                <button type="button" className="tkc-card" data-kind={t.masked ? "masked" : "unreadable"} aria-pressed={cur?.id === t.id ? "true" : "false"} onClick={() => pickToken(t.id)} data-testid={`token-card-${t.idx}`}>
                  <span className="tkc-card__top"><span className="tkc-num" aria-hidden="true">{t.idx}</span><b>{t.role}</b></span>
                  <span className="tkc-card__state">{t.masked ? "Masked by the lab: not decoded on this page" : "Could not be read"}</span>
                  {t.unreadable && <code className="tkc-card__raw">{t.raw}</code>}
                  <ActLine state={actCheck(t, expectAct)} token={t} testId={`token-act-${t.idx}`} className="tkc-card__noact" />
                  <span className="tkc-card__seen ev-muted">{t.seen.map((s) => `step ${s.n} ${s.text}`).join(" · ")}</span>
                </button>
              </li>
            );
            const life = lifetime(t.payload), secs = lifetimeSeconds(t.payload);
            const actState = actCheck(t, expectAct);
            const fullChain = actChain(t.payload);
            // Beside the missing line a chain where no actor is named is hidden (not a chain ending in "?"); nested actors that are named stay.
            const chain = actState === "missing" && fullChain && fullChain.slice(1).every((x) => x === "?") ? null : fullChain;
            return (
              <li key={t.id}>
                <button type="button" className="tkc-card" aria-pressed={cur?.id === t.id ? "true" : "false"} onClick={() => pickToken(t.id)} data-testid={`token-card-${t.idx}`}>
                  <span className="tkc-card__top"><span className="tkc-num" aria-hidden="true">{t.idx}</span><b>{t.role}</b></span>
                  <span className="tkc-card__who"><span className="ev-muted">by</span> {host(t.payload.iss)} {t.payload.aud != null && <><span className="ev-muted">for</span> {host(t.payload.aud)}</>}</span>
                  <span className="tkc-life">
                    <span className="tkc-life__bar" data-open={secs ? undefined : "true"} style={{ "--w": `${secs ? Math.max(6, Math.round((Math.log(secs + 1) / Math.log(longest + 1)) * 100)) : 100}%` }} aria-hidden="true" />
                    <span className="tkc-life__t">{life ? `lives ${life}` : expiresAt(t.payload.exp) ? `expires ${expiresAt(t.payload.exp)}` : t.payload.jti ? "no expiry: one use (jti)" : "no expiry claim"}</span>
                  </span>
                  {chain && <span className="tkc-card__act">acting chain: {chain.map(host).join(" → ")}</span>}
                  <ActLine state={actState} token={t} testId={`token-act-${t.idx}`} className="tkc-card__noact" />
                  <span className="tkc-card__seen ev-muted">{t.seen.map((s) => `step ${s.n} ${s.text}`).join(" · ")}</span>
                </button>
              </li>
            );
          })}
        </ol>

        {bindings.length > 0 && (
          <section className="tkc-ties" aria-label="How the tokens tie together">
            <h3 className="tkc-h">How they tie together</h3>
            <ul>
              {bindings.map((b, i) => (
                <li key={i} className="tkc-tie" data-state={b.state}>
                  <span className="tkc-tie__mark" aria-label={STATE_WORD[b.state]} title={STATE_WORD[b.state]}>{MARK[b.state]}</span>
                  <span><button type="button" className="tkc-link" onClick={() => pickToken(b.from.id)}>{b.fromName}</button> {b.label}{b.to && <> <button type="button" className="tkc-link" onClick={() => pickToken(b.to.id)}>{b.toName}</button></>}<span className="ev-muted tkc-tie__d">{b.detail}</span></span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {cur && !cur.payload && (
          <section className="tkc-detail" aria-label={`Token ${cur.idx}: ${cur.role}`} data-testid="tokens-detail">
            <h3 className="tkc-h"><span className="tkc-num" aria-hidden="true">{cur.idx}</span>{cur.role}</h3>
            <p className="tkc-what">{cur.what}</p>
            <ActLine state={actCheck(cur, expectAct)} token={cur} testId="tokens-detail-act" className="tkc-noact" />
            <p className="tkc-steps">
              {cur.seen.map((s) => <button key={`${s.n}${s.text}`} type="button" className="tkc-step" aria-pressed={selected === s.n ? "true" : "false"} onClick={() => onSelect(s.n)}>Step {s.n}: {s.text}</button>)}
            </p>
            {cur.unreadable && <p className="tkc-raw">{cur.raw}</p>}
          </section>
        )}
        {cur && cur.payload && (
          <section className="tkc-detail" aria-label={`Token ${cur.idx}: ${cur.role}`} data-testid="tokens-detail">
            <h3 className="tkc-h"><span className="tkc-num" aria-hidden="true">{cur.idx}</span>{cur.role}
              <button type="button" className="tkc-step tkc-h__act" onClick={() => { setMode("encode"); window.requestAnimationFrame(() => document.querySelector('[data-testid="tokens-view"]')?.scrollIntoView({ block: "start", behavior: "smooth" })); }} data-testid="tokens-edit">Try a change to this token</button>
            </h3>
            <p className="tkc-what">{cur.what}</p>
            <ActLine state={actCheck(cur, expectAct)} token={cur} testId="tokens-detail-act" className="tkc-noact" />
            <p className="tkc-steps">
              {cur.seen.map((s) => <button key={`${s.n}${s.text}`} type="button" className="tkc-step" aria-pressed={selected === s.n ? "true" : "false"} onClick={() => onSelect(s.n)}>Step {s.n}: {s.text}</button>)}
            </p>
            {cur.raw ? <RawToken raw={cur.raw} /> : <p className="ev-muted">The raw token is redacted in this mode; its decoded header and claims are below.</p>}
            {JsonView && (
              <div className="tk-diff__cols">
                {cur.header && <JsonView value={cur.header} label="Header: how it is signed" testId="tokens-header" />}
                <JsonView value={cur.payload} label="Claims: what it says" testId="tokens-claims" hot={["aud", "scope", "act", "cnf", "ath", "htu"]} />
              </div>
            )}
            <Glossary token={cur} />
          </section>
        )}
      </>}

      <Pasted JsonView={JsonView} />
      {diffHop && (
        <section className="tk-diff" aria-label={`What step ${diffHop.n} changed in the claims`}>
          <h3 className="tk-diff__title"><span className="tkc-num" aria-hidden="true">{diffHop.n}</span>{diffHop.title}: what changed in the claims</h3>
          <p className="ev-muted" data-testid="tokens-changed">Changed: {(diffHop.claimDiff.changed || []).join(", ") || "nothing"}</p>
          {JsonView && (
            <div className="tk-diff__cols">
              <JsonView value={diffHop.claimDiff.before || {}} label="Before: the token this step received" testId="tokens-before" hot={diffHop.claimDiff.changed || []} />
              <JsonView value={diffHop.claimDiff.after || {}} label="After: the token this step issued" testId="tokens-after" hot={diffHop.claimDiff.changed || []} />
            </div>
          )}
        </section>
      )}
    </div>
  );
}
