// The token chain of a run, read from its hops (criterion 26, approved 2026-12-06): every JWT the run carried, raw or already decoded, in the
// order it first appeared, with what it is, who made it, who it is for, how long it lives, and how the tokens tie together. Nothing is invented:
// a token is listed only if a hop carried it, and a binding is listed only if both ends are in the run. Decoding is not verification; the
// bindings marked checked are recomputed here in the browser (SHA-256, RFC 7638 key thumbprints), the signatures are not.
// The chain shows only what the lab already lets the page show (criterion 19): a token the lab masked is listed as masked and is never
// decoded, not even from another copy the run carried (a raw copy that starts with the masked token's visible part stays masked too).
// A token-shaped string that does not decode is listed as unreadable, with its raw text.

const JWT = /eyJ[\w-]+\.[\w-]+\.[\w-]*/g;
// A masked token: what is left of a JWT before a mask marker ("eyJhbGci…", "eyJ…<hidden>", "eyJ***"), or a bare marker where a token goes.
const MARKER = String.raw`(?:…|\.{3}|\*{3,}|<hidden>|<redacted>|\[redacted\]|<masked>|\[masked\]|<token>)`;
const MASKED_JWT = new RegExp(String.raw`(eyJ[\w.-]*?)\.?${MARKER}+`, "gi");
const BARE_MARK = new RegExp(String.raw`^\s*(?:(?:Bearer|DPoP)\s+)?${MARKER}+\s*$`, "i");
const TOKEN_KEYS = new Set(["access_token", "id_token", "refresh_token", "subject_token", "actor_token", "authorization", "client_assertion", "assertion", "dpop", "token", "poppy-session", "session", "poppy_dlg", "delegation"]);

const b64json = (seg) => {
  try {
    const s = seg.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(s + "=".repeat((4 - (s.length % 4)) % 4));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  } catch { return null; }
};
export const decodeJwt = (raw) => {
  const [h, p] = raw.split(".");
  const header = b64json(h), payload = b64json(p);
  return header && payload ? { header, payload } : null;
};

// Where a token was found says what it is, when its own typ does not.
const BY_KEY = {
  client_assertion: "Agent's proof of identity", assertion: "Agent's proof of identity",
  access_token: "Access token", authorization: "Access token", claims: "Access token",
  id_token: "ID token", subject_token: "Subject token (the user's)", actor_token: "Actor token (the agent's)",
  dpop: "DPoP proof", "poppy-session": "Per-call session proof", session: "Per-call session proof",
  poppy_dlg: "Delegation to a call key", delegation: "Delegation to a call key",
};
const BY_TYP = [
  [/client-authentication/i, "Agent's proof of identity"], [/session/i, "Per-call session proof"], [/delegation/i, "Delegation to a call key"],
  [/dpop/i, "DPoP proof"], [/^at\+jwt$/i, "Access token"], [/id_token|id\+jwt/i, "ID token"],
];
const WHAT = {
  "Agent's proof of identity": "The agent signs this with its own key to prove to the issuer that it is the client it claims to be. No secret is shared.",
  "Access token": "Issued by the identity provider after you signed in. It says what the agent may do on your behalf, for whom and until when.",
  "ID token": "Tells the client who signed in. It is not for calling APIs.",
  "Subject token (the user's)": "The token being exchanged: it names the user the agent acts for.",
  "Actor token (the agent's)": "Names the agent that will act. The exchanged token records it in act.",
  "DPoP proof": "A one-request proof that the caller holds the key the access token is bound to.",
  "Per-call session proof": "Signed for exactly one request (method and URL), so a stolen copy cannot be replayed elsewhere.",
  "Delegation to a call key": "The agent's own key hands signing to a short-lived call key (named in cnf), so the agent's main key never signs calls.",
  "Token exchange result": "A token the identity provider issued in exchange, recording the delegation chain in act.",
};
const roleOf = (key, header, payload) => {
  const typ = header?.typ || "";
  for (const [re, r] of BY_TYP) if (re.test(typ)) return r;
  if (key && BY_KEY[key]) return BY_KEY[key];
  if (payload?.act) return "Token exchange result";
  if (payload?.scope || payload?.scp) return "Access token";
  return "Token";
};

// Plain words for each claim (shared glossary; a lab adds its own with `words`).
export const CLAIM_WORDS = {
  iss: "Issuer: who made and signed this token.", sub: "Subject: who the token is about.", aud: "Audience: who should accept it. Anyone else must refuse it.",
  exp: "Expires: no one should accept it after this time.", iat: "Issued at: when it was made.", nbf: "Not before: no one should accept it before this time.",
  jti: "Token id: unique, so a receiver can refuse a replay.", scope: "Scope: what the holder may do.", scp: "Scope: what the holder may do.",
  client_id: "The client (agent) the token was issued to.", azp: "Authorized party: the client the token was issued to.",
  act: "Actor: who is acting for the subject. Nested act claims are the delegation chain, newest first.", may_act: "Who may act for the subject in a later exchange.",
  cnf: "Confirmation: the key the holder must prove it has. A copied token is useless without it.", ath: "Hash of the access token sent with this proof: ties the proof to that one token.",
  htm: "HTTP method this proof is good for.", htu: "URL this proof is good for.", sid: "Session id at the issuer.", nonce: "A value the client chose, to stop a replay of the sign-in.",
  auth_time: "When you actually signed in.", acr: "How strongly you signed in.", amr: "How you signed in (password, MFA, …).",
  alg: "The signing algorithm.", typ: "What kind of token this is.", kid: "Which key signed it, so the receiver can find the public key.",
  jwk: "The public key itself, carried in the token.", poppy_dlg: "The delegation token, carried inside this token's header.",
};

const PLACE = { authorization: "in the Authorization header", "poppy-session": "in the Poppy-Session header", poppy_dlg: "inside the Poppy-Session header (poppy_dlg)", dpop: "in the DPoP header" };
const where = (path) => {
  const side = path[0] === "response" ? "returned" : "sent";
  const key = String([...path].reverse().find((k) => !/^\d+$/.test(k) && !["body", "headers", "header", "payload", "request", "response"].includes(k)) || path.at(-1));
  return { key: key.toLowerCase(), text: `${side} ${PLACE[key.toLowerCase()] || `as ${key}`}` };
};

// Walk a hop for raw JWTs (in strings, and nested in decoded headers), decoded tokens ({ header, payload } or a claims object), masked
// tokens and token-shaped strings that do not decode.
function found(hop) {
  const out = [];
  const visit = (v, path, depth) => {
    if (depth > 8 || v == null) return;
    if (typeof v === "string") {
      let form = null;
      try { form = v.includes("=") && !v.startsWith("eyJ") ? [...new URLSearchParams(v)] : null; } catch { form = null; }
      const at = (text) => { const param = form && form.find(([, x]) => x.includes(text)); return param ? [...path, param[0]] : path; };
      let rest = v;
      for (const m of v.matchAll(MASKED_JWT)) {
        const prefix = m[1].replace(/\.+$/, "");
        out.push({ masked: true, prefix: prefix.length >= 10 ? prefix : null, path: at(m[0]) });
        rest = rest.replace(m[0], " ");
      }
      const key = String(path.at(-1) || "").toLowerCase();
      if (rest === v && TOKEN_KEYS.has(key) && BARE_MARK.test(v)) { out.push({ masked: true, prefix: null, path }); return; }
      for (const raw of rest.match(JWT) || []) {
        const d = decodeJwt(raw);
        if (!d) { out.push({ unreadable: true, raw, path: at(raw) }); continue; }
        out.push({ raw, ...d, path: at(raw) });
        visit(d.header, [...path, "header"], depth + 1); // a token carried inside a token's header (poppy_dlg)
      }
      return;
    }
    if (typeof v !== "object") return;
    if (v.header?.alg && v.payload && typeof v.payload === "object") { out.push({ raw: null, decoded: true, header: v.header, payload: v.payload, path }); visit(v.header, [...path, "header"], depth + 1); return; }
    if (path.at(-1) === "claims" && v.iss) { out.push({ raw: null, decoded: true, header: null, payload: v, path }); return; }
    for (const [k, x] of Object.entries(v)) visit(x, [...path, k], depth + 1);
  };
  visit(hop.request, ["request"], 0);
  visit(hop.response, ["response"], 0);
  return out;
}

const idOf = (t) => t.payload.jti || JSON.stringify(t.payload);

export function tokensOf(hops) {
  const byId = new Map();
  // Masked first, over the whole run: a raw copy anywhere that starts with a masked token's visible part is that token, and stays masked.
  const all = hops.map((hop) => [hop, found(hop)]);
  const prefixes = all.flatMap(([, list]) => list.filter((t) => t.masked && t.prefix).map((t) => t.prefix));
  const maskedBy = (raw) => prefixes.find((p) => raw.startsWith(p));
  // ...and a decoded copy of that same token (same jti) stays masked as well.
  const maskedJti = new Map(all.flatMap(([, list]) => list.filter((t) => t.raw && t.payload?.jti && maskedBy(t.raw)).map((t) => [t.payload.jti, maskedBy(t.raw)])));
  const maskOf = (t) => (t.raw && !t.unreadable && maskedBy(t.raw)) || (t.payload?.jti != null && maskedJti.get(t.payload.jti)) || null;
  let bare = 0;
  for (const [hop, list] of all) {
    for (const t of list) {
      const w = where(t.path);
      const hidden = t.masked || maskOf(t);
      if (hidden || t.unreadable) {
        const id = t.unreadable ? `unreadable:${t.raw}` : `masked:${t.masked ? (t.prefix ?? `${hop.n}:${w.key}:${(bare += 1)}`) : maskOf(t)}`;
        let tok = byId.get(id);
        if (!tok) { tok = { id, raw: t.unreadable ? t.raw : null, header: null, payload: null, masked: !t.unreadable, unreadable: Boolean(t.unreadable), role: null, firstHop: hop.n, seen: [] }; byId.set(id, tok); }
        tok.role = tok.role && tok.role !== "Token" ? tok.role : roleOf(w.key, null, null);
        if (!tok.seen.some((s) => s.n === hop.n && s.text === w.text)) tok.seen.push({ n: hop.n, text: w.text, raw: false, from: hop.from, to: hop.to });
        continue;
      }
      const id = idOf(t);
      let tok = byId.get(id);
      if (!tok) { tok = { id, raw: null, header: null, payload: t.payload, role: null, firstHop: hop.n, seen: [] }; byId.set(id, tok); }
      tok.raw = tok.raw || t.raw;
      tok.header = tok.header || t.header;
      tok.role = tok.role && tok.role !== "Token" ? tok.role : roleOf(w.key, t.header, t.payload);
      // A decoded copy (the lab's own decoding of a token the same step sent raw) names the token, but is not another place it went.
      if (!tok.seen.some((s) => s.n === hop.n && (s.text === w.text || (t.decoded && s.raw)))) tok.seen.push({ n: hop.n, text: w.text, raw: !t.decoded, from: hop.from, to: hop.to });
      if (!t.decoded) tok.seen = tok.seen.filter((s) => s.n !== hop.n || s.raw);
    }
  }
  const list = [...byId.values()];
  list.forEach((t, i) => {
    t.idx = i + 1;
    t.what = t.masked ? "The lab masks this token, so this page does not decode it." : t.unreadable ? "This looks like a token, but it could not be read: its parts are not base64url JSON." : WHAT[t.role] || "A signed token the run carried.";
  });
  return list;
}

// With no iat there is no lifetime to state (the card says when it expires instead).
export const lifetime = (p) => {
  if (typeof p.exp !== "number" || typeof p.iat !== "number") return null;
  const s = p.exp - p.iat;
  return s >= 86400 ? `${Math.round(s / 86400)} d` : s >= 3600 ? `${Math.round(s / 3600)} h` : s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`;
};
export const lifetimeSeconds = (p) => (typeof p.exp === "number" && typeof p.iat === "number" ? p.exp - p.iat : null);
export const host = (v) => { const s = Array.isArray(v) ? v[0] : v; if (typeof s !== "string") return s == null ? "—" : String(s); try { return new URL(s).host; } catch { return s; } };

// Who an act level names, for the acting chain: a non-blank string or a finite number in sub or client_id (delegation data never disappears).
const named = (v) => (typeof v === "string" && v.trim() !== "") || (typeof v === "number" && Number.isFinite(v));
const actorName = (a) => (a !== null && typeof a === "object" && !Array.isArray(a) ? [a.sub, a.client_id].find(named) : undefined);

// The act chain of a token-exchange result: subject first, then each actor, outermost act is the current actor. A level that names no actor reads "?".
export const actChain = (p) => { const chain = []; let a = p.act; while (a && typeof a === "object" && chain.length < 10) { chain.push(actorName(a) ?? "?"); a = a.act; } return chain.length ? [p.sub || "?", ...chain.reverse()] : null; };

// Does a token the lab expects to name its actor (RFC 8693 act) do so (owner 2026-12-06, airguard Q6)? The lab decides which tokens need act
// through `expectAct(token)`; the kit never guesses. null: no expectation (no function, a falsy answer, or it threw). "present": act names an
// actor in act.sub, a non-blank string (RFC 8693; kit round 4, owner 2026-12-06). Like aeroguard's server (actOf), an act that PingOne
// serialized as a JSON string is read as that object; unlike it, a whitespace-only sub is blank. "missing": the token is decoded and act is
// absent or its sub is not a non-blank string (a number, "", " ", or only a client_id). "unchecked": masked or unreadable, so the page cannot
// read its claims, and it is never called missing.
const actObject = (a) => { if (typeof a !== "string") return a; try { return JSON.parse(a); } catch { return null; } };
const namesActor = (raw) => { const a = actObject(raw); return a !== null && typeof a === "object" && !Array.isArray(a) && typeof a.sub === "string" && a.sub.trim() !== ""; };
export function actCheck(token, expectAct) {
  if (!token || typeof expectAct !== "function") return null;
  let wanted;
  try { wanted = expectAct(token); } catch { return null; }
  if (!wanted) return null;
  if (!token.payload) return "unchecked";
  return namesActor(token.payload.act) ? "present" : "missing";
}

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const sha256 = async (text) => b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
const THUMB = { EC: ["crv", "kty", "x", "y"], RSA: ["e", "kty", "n"], OKP: ["crv", "kty", "x"] };
const thumbprint = (jwk) => { const keys = THUMB[jwk?.kty]; return keys ? sha256(JSON.stringify(Object.fromEntries(keys.map((k) => [k, jwk[k]])))) : Promise.resolve(null); };
const name = (t) => `${t.idx}. ${t.role}`;

// How the tokens tie together. Each binding: { from, to, label, detail, state: "checked" | "failed" | "same" | "unchecked" }.
export async function bindingsOf(all, hops) {
  const out = [];
  const tokens = all.filter((t) => t.payload); // masked and unreadable tokens have nothing to tie
  const subtle = typeof crypto !== "undefined" && crypto.subtle;
  for (const t of tokens) {
    const p = t.payload;
    if (p.ath) {
      const raws = tokens.filter((o) => o !== t && o.raw);
      let hit = null;
      if (subtle) for (const o of raws) if ((await sha256(o.raw)) === p.ath) { hit = o; break; }
      const target = hit || tokens.find((o) => o !== t && o.role === "Access token");
      // Without WebCrypto nothing was hashed, so nothing can be said to differ.
      const detail = hit ? `ath is the SHA-256 of token ${target?.idx}, recomputed here: they match.`
        : !target?.raw ? "The raw access token is redacted in Real mode, so the hash cannot be recomputed here."
        : !subtle ? `ath against the SHA-256 of token ${target.idx} cannot be recomputed here (no WebCrypto: the page is not a secure context).`
        : `ath does not match the SHA-256 of token ${target.idx}.`;
      if (target) out.push({ from: t, to: target, label: "carries the hash of", detail, state: hit ? "checked" : target.raw && subtle ? "failed" : "unchecked" });
    }
    if (p.cnf?.jwk && subtle) {
      const tp = await thumbprint(p.cnf.jwk);
      const signed = tokens.filter((o) => o !== t && o.header?.kid === tp);
      for (const o of signed) out.push({ from: o, to: t, label: "is signed by the key named in", detail: `Its kid is the RFC 7638 thumbprint of cnf.jwk in token ${t.idx}, recomputed here: they match.`, state: "checked" });
      // No token signed with the bound key: a per-call session proof (the holder's proof) that names another kid is a mismatch.
      if (!signed.length && tp) for (const o of tokens) if (o !== t && o.role === "Per-call session proof" && o.header?.kid != null) out.push({ from: o, to: t, label: "is signed by the key named in", detail: `Its kid is not the RFC 7638 thumbprint of cnf.jwk in token ${t.idx}, recomputed here: they do not match.`, state: "failed" });
    }
    if (p.cnf?.jkt) {
      const proof = tokens.find((o) => o.header?.jwk && o !== t);
      if (proof && subtle) { const tp = await thumbprint(proof.header.jwk); out.push({ from: proof, to: t, label: "proves the key bound in", detail: tp === p.cnf.jkt ? "Its jwk thumbprint equals cnf.jkt, recomputed here." : "Its jwk thumbprint does not equal cnf.jkt.", state: tp === p.cnf.jkt ? "checked" : "failed" }); }
    }
    const cid = p.client_id || p.azp;
    if (cid) {
      const proofs = tokens.filter((o) => o !== t && o.role === "Agent's proof of identity");
      const same = proofs.filter((o) => o.payload.iss === cid);
      for (const o of same) out.push({ from: t, to: o, label: "was issued to the client proved by", detail: `client_id ${host(cid)} is the issuer of token ${o.idx}.`, state: "same" });
      if (!same.length && proofs.length) out.push({ from: t, to: proofs[0], label: "was issued to the client proved by", detail: `client_id ${host(cid)} does not match the issuer of token ${proofs[0].idx} (${host(proofs[0].payload.iss)}).`, state: "failed" });
    }
    if (p.htm && p.htu) {
      const call = hops.find((h) => h.n === t.firstHop);
      const url = call?.request?.url, method = call?.request?.method;
      // RFC 9449 §4.2: htu is the target URI without its query and fragment; a relative request URL is resolved against htu's origin.
      const bare = (u, base) => { try { const x = new URL(u, base); return x.origin + x.pathname; } catch { return String(u).split(/[?#]/)[0]; } };
      const ok = url && bare(url, p.htu) === bare(p.htu) && (!method || method === p.htm);
      if (url) out.push({ from: t, to: null, label: "is good for one call only", detail: `${p.htm} ${p.htu}${ok ? ", the exact request step " + call.n + " made." : `; step ${call.n} called ${method || ""} ${url}.`}`, state: ok ? "checked" : "failed" });
    }
  }
  for (let i = 0; i < tokens.length; i += 1) for (let j = i + 1; j < tokens.length; j += 1) {
    const a = tokens[i], b = tokens[j];
    if (a.header?.kid && a.header.kid === b.header?.kid) out.push({ from: b, to: a, label: "is signed by the same key as", detail: `Both carry kid ${String(a.header.kid).slice(0, 12)}…: the agent's own key.`, state: "same" });
  }
  return out.map((x) => ({ ...x, fromName: name(x.from), toName: x.to ? name(x.to) : null }));
}
