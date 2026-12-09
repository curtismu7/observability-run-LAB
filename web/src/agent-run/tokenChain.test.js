// Criterion 26: the token chain read from a run's hops (shared/agent-run/tokenChain.js). Node's own WebCrypto and hashing are the
// independent check for the bindings the page recomputes (ath, RFC 7638 thumbprints).
import { createHash, webcrypto } from "node:crypto";
import { afterEach, describe, expect, test, vi } from "vitest";
import { bindingsOf, lifetime, tokensOf } from "./tokenChain";

const b64u = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const jwt = (header, payload, sig = "c2ln") => `${b64u(header)}.${b64u(payload)}.${sig}`;
const thumb = (jwk) => createHash("sha256").update(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y })).digest("base64url");
const hop = (n, extra) => ({ n, from: "agent", to: "idp", title: `Step ${n}`, verdict: "ok", ...extra });

describe("finding tokens", () => {
  test("a raw token in a form body and a decoded one are found, de-duplicated by jti, in order of first appearance", () => {
    const user = { iss: "https://idp.example", sub: "alice", aud: "https://bff.example", jti: "u-1", iat: 100, exp: 400 };
    const actor = { iss: "https://agent.example", sub: "agent", aud: "https://idp.example", jti: "a-1" };
    const hops = [
      hop(1, { request: { method: "POST", url: "https://idp.example/token", body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Atoken-exchange&subject_token=${jwt({ alg: "ES256" }, user)}&actor_token=${jwt({ alg: "ES256" }, actor)}` } }),
      hop(2, { response: { body: { decoded: { header: { alg: "ES256", typ: "JWT" }, payload: user } } } }),
    ];
    const tokens = tokensOf(hops);
    expect(tokens.map((t) => t.payload.jti)).toEqual(["u-1", "a-1"]);
    expect(tokens[0].role).toBe("Subject token (the user's)");
    expect(tokens[1].role).toBe("Actor token (the agent's)");
    expect(tokens[0].seen.map((s) => s.n)).toEqual([1, 2]);
    expect(tokens[0].seen[0].text).toBe("sent as subject_token");
  });

  test("a token the lab masked stays masked: listed as masked, never decoded from another copy", () => {
    const access = jwt({ alg: "ES256", typ: "at+jwt" }, { iss: "https://idp.example", sub: "alice", scope: "accounts:read", jti: "at-1" });
    const hops = [
      hop(1, { request: { headers: { authorization: `Bearer ${access.slice(0, 24)}…<hidden>` } } }),
      hop(2, { response: { body: { access_token: access } } }),
      hop(3, { request: { headers: { "x-token": "<hidden>" }, body: { id_token: "<hidden>" } } }),
      hop(4, { response: { body: { introspected: { header: { alg: "ES256" }, payload: { iss: "https://idp.example", sub: "alice", jti: "at-1" } } } } }),
    ];
    const tokens = tokensOf(hops);
    const masked = tokens.filter((t) => t.masked);
    expect(masked.length).toBe(2);
    expect(masked[0].role).toBe("Access token");
    expect(masked[0].payload).toBeNull();
    expect(masked[0].raw).toBeNull();
    expect(masked[0].seen.map((s) => s.n)).toEqual([1, 2, 4]);
    expect(masked[1].role).toBe("ID token");
    expect(tokens.some((t) => t.payload?.jti === "at-1")).toBe(false);
    expect(JSON.stringify(tokens)).not.toContain(access.split(".")[1]);
  });

  test("a token that does not decode is listed as unreadable with its raw text, and the rest of the chain still draws", () => {
    const good = jwt({ alg: "ES256" }, { iss: "https://idp.example", jti: "g-1" });
    const bad = "eyJub3QganNvbg.eyJhbHNvIG5vdA.c2ln";
    const tokens = tokensOf([hop(1, { request: { body: { assertion: bad } } }), hop(2, { response: { body: { access_token: good } } })]);
    expect(tokens.length).toBe(2);
    expect(tokens[0].unreadable).toBe(true);
    expect(tokens[0].raw).toBe(bad);
    expect(tokens[0].payload).toBeNull();
    expect(tokens[1].payload.jti).toBe("g-1");
  });
});

describe("how they tie together", () => {
  test("ath and the cnf thumbprints are recomputed and match a fixture", async () => {
    const { publicKey } = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const jwk = await webcrypto.subtle.exportKey("jwk", publicKey);
    const pub = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
    const access = jwt({ alg: "ES256", typ: "at+jwt" }, { iss: "https://idp.example", sub: "alice", scope: "read", jti: "at-1", cnf: { jkt: thumb(pub) } });
    const ath = createHash("sha256").update(access).digest("base64url");
    const proof = jwt({ alg: "ES256", typ: "dpop+jwt", jwk: pub }, { htm: "GET", htu: "https://api.example/v1/x", jti: "p-1", ath });
    const delegation = jwt({ alg: "ES256", typ: "delegation+jwt" }, { iss: "https://agent.example", jti: "d-1", cnf: { jwk: pub } });
    const call = jwt({ alg: "ES256", typ: "session+jwt", kid: thumb(pub) }, { jti: "s-1", htm: "GET", htu: "https://api.example/v1/x" });
    const hops = [
      hop(1, { response: { body: { access_token: access } } }),
      hop(2, { request: { method: "GET", url: "https://api.example/v1/x", headers: { authorization: `DPoP ${access}`, dpop: proof, session: call }, body: { delegation } } }),
    ];
    const tokens = tokensOf(hops);
    const bindings = await bindingsOf(tokens, hops);
    const athTie = bindings.find((b) => b.label === "carries the hash of");
    expect(athTie.state).toBe("checked");
    expect(athTie.to.payload.jti).toBe("at-1");
    expect(bindings.find((b) => b.label === "proves the key bound in").state).toBe("checked");
    expect(bindings.find((b) => b.label === "is signed by the key named in").state).toBe("checked");
  });

  test("a wrong ath is marked as not matching; masked and unreadable tokens take no part", async () => {
    const access = jwt({ alg: "ES256", typ: "at+jwt" }, { iss: "https://idp.example", scope: "read", jti: "at-1" });
    const proof = jwt({ alg: "ES256", typ: "dpop+jwt" }, { jti: "p-1", ath: "not-the-hash" });
    const hops = [hop(1, { response: { body: { access_token: access, id_token: "<hidden>", junk: "eyJub3Q.eyJqc29u.x" } } }), hop(2, { request: { headers: { dpop: proof } } })];
    const tokens = tokensOf(hops);
    const bindings = await bindingsOf(tokens, hops);
    expect(bindings.find((b) => b.label === "carries the hash of").state).toBe("failed");
    expect(bindings.every((b) => b.from.payload && (!b.to || b.to.payload))).toBe(true);
  });

  afterEach(() => { vi.unstubAllGlobals(); });

  test("WebCrypto unavailable (not a secure context): ath is unchecked with the reason, never a mismatch", async () => {
    const access = jwt({ alg: "ES256", typ: "at+jwt" }, { iss: "https://idp.example", scope: "read", jti: "at-1" });
    const ath = createHash("sha256").update(access).digest("base64url");
    const proof = jwt({ alg: "ES256", typ: "dpop+jwt" }, { jti: "p-1", ath });
    const hops = [hop(1, { response: { body: { access_token: access } } }), hop(2, { request: { headers: { dpop: proof } } })];
    vi.stubGlobal("crypto", {});
    const bindings = await bindingsOf(tokensOf(hops), hops);
    const tie = bindings.find((b) => b.label === "carries the hash of");
    expect(tie.state).toBe("unchecked");
    expect(tie.detail).toMatch(/cannot be recomputed here \(no WebCrypto: the page is not a secure context\)/);
    expect(tie.detail).not.toMatch(/does not match/);
  });

  test("a kid that is not a string does not throw", async () => {
    const a = jwt({ alg: "ES256", kid: 42 }, { iss: "https://a.example", jti: "k-1" });
    const b = jwt({ alg: "ES256", kid: 42 }, { iss: "https://a.example", jti: "k-2" });
    const hops = [hop(1, { request: { body: { assertion: a } } }), hop(2, { request: { body: { assertion: b } } })];
    const bindings = await bindingsOf(tokensOf(hops), hops);
    expect(bindings.find((x) => x.label === "is signed by the same key as").detail).toContain("42");
  });

  test("a client_id that is not the agent's proof issuer, and a session proof whose kid is not the cnf.jwk thumbprint, are marked as not matching", async () => {
    const { publicKey } = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const jwk = await webcrypto.subtle.exportKey("jwk", publicKey);
    const pub = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
    const assertion = jwt({ alg: "ES256" }, { iss: "agent-one", sub: "agent-one", jti: "as-1" });
    const access = jwt({ alg: "ES256", typ: "at+jwt" }, { iss: "https://idp.example", client_id: "agent-two", jti: "at-1" });
    const delegation = jwt({ alg: "ES256", typ: "delegation+jwt" }, { iss: "https://agent.example", jti: "d-1", cnf: { jwk: pub } });
    const call = jwt({ alg: "ES256", typ: "session+jwt", kid: "some-other-key" }, { jti: "s-1" });
    const hops = [
      hop(1, { request: { body: { client_assertion: assertion } }, response: { body: { access_token: access } } }),
      hop(2, { request: { headers: { session: call }, body: { delegation } } }),
    ];
    const bindings = await bindingsOf(tokensOf(hops), hops);
    const client = bindings.find((b) => b.label === "was issued to the client proved by");
    expect(client.state).toBe("failed");
    expect(client.detail).toMatch(/does not match/);
    const key = bindings.find((b) => b.label === "is signed by the key named in");
    expect(key.state).toBe("failed");
  });
});

describe("a proof's htu and htm against the call (RFC 9449 §4.2: htu is the URI without query and fragment)", () => {
  const proofFor = (htm, htu) => jwt({ alg: "ES256", typ: "dpop+jwt" }, { htm, htu, jti: `p-${htm}-${htu}` });
  const tie = async (htm, htu, method, url) => {
    const hops = [hop(1, { request: { method, url, headers: { dpop: proofFor(htm, htu) } } })];
    return (await bindingsOf(tokensOf(hops), hops)).find((b) => b.label === "is good for one call only");
  };
  test("a call with a query string matches a proof whose htu has none", async () => {
    expect((await tie("GET", "https://api.example/accounts", "GET", "https://api.example/accounts?id=1#x")).state).toBe("checked");
  });
  test("a call recorded with a relative URL is resolved against the htu's origin", async () => {
    expect((await tie("GET", "https://api.example/accounts", "GET", "/accounts?id=1")).state).toBe("checked");
  });
  test("another path still fails", async () => {
    expect((await tie("GET", "https://api.example/accounts", "GET", "https://api.example/payments")).state).toBe("failed");
  });
  test("a method that differs fails even when the URL matches", async () => {
    const b = await tie("POST", "https://api.example/accounts", "GET", "https://api.example/accounts");
    expect(b.state).toBe("failed");
    expect(b.detail).toMatch(/called GET/);
  });
});

describe("lifetime", () => {
  test("a token with exp but no iat has no lifetime to state (never \"0 s\")", () => {
    expect(lifetime({ exp: 2000000000 })).toBeNull();
    expect(lifetime({ iat: 100, exp: 400 })).toBe("5 min");
  });
});
