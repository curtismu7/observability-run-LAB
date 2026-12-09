// The token chain warns when a token should carry act and does not (owner 2026-12-06, airguard Q6;
// spec docs/specs/2026-12-06-token-act-warning.md). Runs in a lab that vendors agent-run/ (vitest + Testing Library + jsdom).
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import EvidenceColumn from "./EvidenceColumn";
import TokensView from "./TokensView";
import { actCheck, tokensOf } from "./tokenChain";

const b64u = (v) => btoa(JSON.stringify(v)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const jwt = (payload) => `${b64u({ alg: "ES256", typ: "JWT" })}.${b64u(payload)}.c2ln`;
const H = (n, extra = {}) => ({ n, from: "agent", to: "idp", title: `Step ${n}`, kind: "token-exchange", verdict: "ok", mock: true, ...extra });
const tok = (payload) => H(1, { response: { status: 200, body: { access_token: jwt({ iss: "https://idp.example", sub: "alice", aud: "https://api.example", ...payload }) } } });
const one = (hop) => tokensOf([hop])[0];
const always = () => true;

afterEach(cleanup);

describe("actCheck", () => {
  it("is null with no expectation, a non-function, a falsy answer or one that throws", () => {
    const t = one(tok({ jti: "a" }));
    expect(actCheck(t)).toBeNull();
    expect(actCheck(t, "yes")).toBeNull();
    expect(actCheck(t, () => false)).toBeNull();
    expect(actCheck(t, () => { throw new Error("lab bug"); })).toBeNull();
  });

  it("is present when act names an actor in act.sub", () => {
    expect(actCheck(one(tok({ jti: "b", act: { sub: "agent-1" } })), always)).toBe("present");
  });

  // Kit round 4 (owner 2026-12-06): RFC 8693 names the actor in act.sub, so act counts only with a non-blank string sub (aeroguard's server rule).
  it("counts act only when act.sub is a non-blank string (RFC 8693)", () => {
    expect(actCheck(one(tok({ jti: "s1", act: { sub: 5 } })), always)).toBe("missing");
    expect(actCheck(one(tok({ jti: "s2", act: { sub: "" } })), always)).toBe("missing");
    expect(actCheck(one(tok({ jti: "s3", act: { sub: " " } })), always)).toBe("missing");
    expect(actCheck(one(tok({ jti: "s4", act: { sub: "agent" } })), always)).toBe("present");
    expect(actCheck(one(tok({ jti: "s5", act: { client_id: "agent-app" } })), always)).toBe("missing");
  });

  it("is missing when act is absent or names no actor", () => {
    expect(actCheck(one(tok({ jti: "d" })), always)).toBe("missing");
    expect(actCheck(one(tok({ jti: "e", act: {} })), always)).toBe("missing");
    expect(actCheck(one(tok({ jti: "f", act: { sub: "" } })), always)).toBe("missing");
    expect(actCheck(one(tok({ jti: "g", act: "agent-1" })), always)).toBe("missing");
    expect(actCheck(one(tok({ jti: "h", act: ["agent-1"] })), always)).toBe("missing");
  });

  it("is unchecked, never missing, for a masked token", () => {
    const masked = one(H(1, { request: { headers: { authorization: "Bearer eyJhbGciOiJFUzI1NiJ9…<hidden>" } } }));
    expect(masked.masked).toBe(true);
    expect(actCheck(masked, always)).toBe("unchecked");
  });

  it("is unchecked for an unreadable token-shaped string too", () => {
    const bad = one(H(1, { response: { status: 200, body: { access_token: ["eyJub3Q", "eyJqc29u", "c2ln"].join(".") /* three base64url parts that are not JSON; built so no scanner reads a literal token */ } } }));
    expect(bad.unreadable).toBe(true);
    expect(actCheck(bad, always)).toBe("unchecked");
  });

  it("hands the lab the chain entry, so it can decide by role, claims or step", () => {
    const seen = [];
    actCheck(one(tok({ jti: "i" })), (t) => { seen.push(t); return false; });
    expect(seen[0]).toMatchObject({ role: "Access token", firstHop: 1, payload: { sub: "alice" } });
  });
});

describe("Tokens view", () => {
  const noAct = tok({ jti: "j" });
  const withAct = H(2, { response: { status: 200, body: { access_token: jwt({ iss: "https://idp.example", sub: "alice", jti: "k", act: { sub: "agent-1" } }) } } });

  it("renders as before with no expectAct: no act line on any card", () => {
    render(<TokensView shown={[noAct, withAct]} selected={null} onSelect={() => {}} />);
    expect(screen.queryByTestId("token-act-1")).toBeNull();
    expect(screen.queryByTestId("token-act-2")).toBeNull();
  });

  it("says a missing act in words on the card and in the detail, and nothing on a token that has one", () => {
    render(<TokensView shown={[noAct, withAct]} selected={null} onSelect={() => {}} expectAct={always} />);
    const line = screen.getByTestId("token-act-1");
    expect(line).toHaveAttribute("data-state", "missing");
    expect(line.textContent).toMatch(/No act claim: this token should name the agent acting for the user, and it does not\./);
    expect(screen.queryByTestId("token-act-2")).toBeNull();
    expect(screen.getByTestId("tokens-detail-act")).toHaveAttribute("data-state", "missing");
    fireEvent.click(screen.getByTestId("token-card-2"));
    expect(screen.queryByTestId("tokens-detail-act")).toBeNull();
  });

  it("marks a masked token it cannot read as not checked", () => {
    const masked = H(1, { request: { headers: { authorization: "Bearer eyJhbGciOiJFUzI1NiJ9…<hidden>" } } });
    render(<TokensView shown={[masked]} selected={null} onSelect={() => {}} expectAct={always} />);
    const line = screen.getByTestId("token-act-1");
    expect(line).toHaveAttribute("data-state", "unchecked");
    expect(line.textContent).toMatch(/Should carry an act claim; this page cannot read the token, so it is not checked\./);
    expect(screen.getByTestId("tokens-detail-act")).toHaveAttribute("data-state", "unchecked");
  });

  it("does not show an acting chain beside No act claim when act names no actor", () => {
    render(<TokensView shown={[tok({ jti: "m", act: {} })]} selected={null} onSelect={() => {}} expectAct={always} />);
    const card = screen.getByTestId("token-card-1");
    expect(screen.getByTestId("token-act-1")).toHaveAttribute("data-state", "missing");
    expect(card.textContent).not.toMatch(/acting chain/);
  });

  it("does not crash when the lab's expectAct throws", () => {
    render(<TokensView shown={[noAct]} selected={null} onSelect={() => {}} expectAct={() => { throw new Error("lab bug"); }} />);
    expect(screen.getByTestId("token-card-1")).toBeTruthy();
    expect(screen.queryByTestId("token-act-1")).toBeNull();
  });

  it("EvidenceColumn passes expectAct through to the Tokens view", () => {
    render(<EvidenceColumn hops={[noAct]} shown={[noAct]} started selected={null} onSelect={() => {}} working={false} expectAct={always} />);
    fireEvent.click(screen.getByTestId("evtab-tokens"));
    expect(screen.getByTestId("token-act-1")).toHaveAttribute("data-state", "missing");
  });
});

// Review follow-up to #1019, changed in kit round 4: actCheck needs a non-blank act.sub; the acting chain (display) still names a client_id
// or numeric actor, so real delegation data never disappears.
describe("act names an actor: the check (act.sub) and the chain (display)", () => {
  it("is missing when act names its actor only with a number or a client_id (kit round 4: act.sub must be a non-blank string)", () => {
    expect(actCheck(one(tok({ jti: "n1", act: { client_id: 12345 } })), always)).toBe("missing");
    expect(actCheck(one(tok({ jti: "n2", act: { sub: Number.NaN } })), always)).toBe("missing");
  });

  it("reads an act that PingOne serialized as a JSON string, like aeroguard's server", () => {
    expect(actCheck(one(tok({ jti: "j1", act: JSON.stringify({ sub: "agent" }) })), always)).toBe("present");
    expect(actCheck(one(tok({ jti: "j2", act: JSON.stringify({ sub: " " }) })), always)).toBe("missing");
  });

  it("still shows a client_id actor in the acting chain, and says act has no actor in act.sub (not No act claim)", () => {
    render(<TokensView shown={[tok({ jti: "n3", act: { client_id: 12345 } })]} selected={null} onSelect={() => {}} expectAct={always} />);
    expect(screen.getByTestId("token-act-1")).toHaveAttribute("data-state", "missing");
    expect(screen.getByTestId("token-act-1").textContent).toMatch(/^No actor in act\.sub: this token has an act claim/);
    expect(screen.getByTestId("token-card-1").textContent).toMatch(/acting chain: alice → 12345/);
  });

  it("keeps nested actors on the card beside No act claim", () => {
    render(<TokensView shown={[tok({ jti: "n4", act: { act: { sub: "agent-1" } } })]} selected={null} onSelect={() => {}} expectAct={always} />);
    expect(screen.getByTestId("token-act-1")).toHaveAttribute("data-state", "missing");
    expect(screen.getByTestId("token-card-1").textContent).toMatch(/acting chain: .*agent-1/);
  });
});
