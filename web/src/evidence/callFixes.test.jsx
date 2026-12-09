// Review of #856 (A7): pairing, secrets and invented labels. Each case failed on main before its fix.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import CallLine from "./CallLine";
import { callOf, recordedDetail } from "./calls";
import StepDetailPanel from "./StepDetailPanel";
import SequenceView from "./SequenceView";
import MovieReel from "./MovieReel";

afterEach(cleanup);
const H = (n, o = {}) => ({ n, from: "agent", to: "gateway", kind: "gateway-check", title: `T${n}`, narrative: "x", fact: "f", ...o });
const req = (p = "/a") => ({ method: "POST", url: `https://id.example${p}` });
const back = (n, o = {}) => H(n, { from: "gateway", to: "agent", response: { status: 200 }, ...o });

describe("one call, one answer", () => {
  test("A1 a hop after an explicitly answered call renders its line", () => { const hs = [H(1, { request: req() }), back(2, { answers: 1 }), back(3)]; render(<CallLine hop={hs[2]} hops={hs} />); expect(screen.getByTestId("api-call")).toHaveTextContent("No API call"); });
  test("A2 ... and its step detail", () => { const hs = [H(1, { request: req() }), back(2, { answers: 1 }), back(3)]; render(<StepDetailPanel hops={hs} selected={3} />); expect(screen.getByTestId("step-detail")).toBeTruthy(); });
  test("A3 a call answered by an earlier reverse hop is not paired again", () => {
    const hs = [H(1, { request: req() }), back(2), back(3)];
    expect(callOf(hs[1], hs).hop?.n).toBe(1);
    expect(callOf(hs[2], hs).kind).toBe("none");
  });
  test("A4 two calls, the first explicitly answered: the other one pairs", () => { const hs = [H(1, { request: req("/a") }), back(2, { answers: 1 }), H(3, { request: req("/b") }), back(4)]; expect(callOf(hs[3], hs).hop?.n).toBe(3); });
  test("A7 a lab that edits its hop array in place is paired as it is now", () => {
    const hs = [H(1, { request: req() }), H(2, { from: "gateway", to: "agent" })];
    expect(callOf(hs[1], hs).kind).toBe("answer");
    hs[1] = { ...hs[1], response: { status: 200 } };
    expect(callOf(hs[1], hs).kind).toBe("answer");
    hs.push(H(3, { from: "gateway", to: "agent" }));
    hs[1] = { ...hs[1], request: req("/own") };
    expect(callOf(hs[2], hs).hop?.n).toBe(1);
  });
  test("A5 a null status is not shown as 0", () => { render(<CallLine hop={H(1, { request: req(), response: { status: null } })} />); expect(screen.getByTestId("api-call").textContent).not.toMatch(/\b0\b/); });
  test("A6 a held call with no status says No answer yet", () => { render(<CallLine hop={H(1, { request: req(), verdict: "held", response: { status: null } })} />); expect(screen.getByTestId("api-call")).toHaveTextContent("No answer yet"); });
});

describe("secrets are hidden, evidence stays readable", () => {
  const K = "sk-REAL-KEY-123";
  test("B1 a text request keeps its Bearer key out of the detail", () => { const { container } = render(<StepDetailPanel hops={[H(1, { request: `POST /a\nAuthorization: Bearer ${K}` })]} selected={1} />); expect(container.textContent).not.toContain(K); });
  test("B2 a text request with no request line keeps its key out of the line", () => { const { container } = render(<CallLine hop={H(1, { request: `x-api-key: ${K}` })} />); expect(container.textContent).not.toContain(K); });
  test("B3 client_secret in a URL query", () => { const { container } = render(<CallLine hop={H(1, { request: req(`/t?client_secret=${K}`) })} />); expect(container.textContent).not.toContain(K); });
  test("B4 client_secret in a form body", () => { const { container } = render(<StepDetailPanel hops={[H(1, { request: { ...req(), body: `grant_type=x&client_secret=${K}` } })]} selected={1} />); expect(container.textContent).not.toContain(K); });
  test("B5 RAR authorization_details stay readable in the detail", () => { const { container } = render(<StepDetailPanel hops={[H(1, { request: { ...req(), body: { authorization_details: [{ type: "payment", amount: 300 }] } } })]} selected={1} />); expect(container.textContent).toContain("payment"); });
  test("B5b recordedDetail keeps authorization_details", () => expect(JSON.stringify(recordedDetail({ authorization_details: [{ type: "payment" }] }))).toContain("payment"));
  test("B5c ... also inside JSON text", () => expect(recordedDetail('{"authorization_details":[{"type":"payment"}]}')).toContain("payment"));
  test("B6 headers recorded as a string are shown as text", () => { const { container } = render(<CallLine hop={H(1, { request: { ...req(), headers: "Accept: json" } })} />); expect(container.textContent).not.toContain("0: A"); expect(container.textContent).toContain("Accept: json"); });
  test("B6b a secret header inside header text is hidden", () => { const { container } = render(<CallLine hop={H(1, { request: { ...req(), headers: `Accept: json\nAuthorization: Bearer ${K}` } })} />); expect(container.textContent).not.toContain(K); });
  test("B7 authorization_endpoint stays readable", () => expect(recordedDetail({ authorization_endpoint: "https://x.example/as/authorize" }).authorization_endpoint).toContain("https"));
  test("B8 an agent access key header", () => {
    expect(JSON.stringify(recordedDetail({ headers: { "X-Agent-Access-Key": "REALKEY9" } }))).not.toContain("REALKEY9");
    expect(recordedDetail("X-Agent-Access-Key: REALKEY9")).not.toContain("REALKEY9");
    expect(recordedDetail({ aws_secret_access_key: "REALKEY9" }).aws_secret_access_key).toBe("<hidden>");
  });
  test("B9 a password in URL userinfo", () => {
    expect(JSON.stringify(recordedDetail("https://u:REALPW9@x.example/a"))).not.toContain("REALPW9");
    const { container } = render(<CallLine hop={H(1, { request: { method: "GET", url: "https://u:REALPW9@x.example/a" } })} />);
    expect(container.textContent).not.toContain("REALPW9");
  });
  test("B10 a Basic credential in a header with any name", () => expect(JSON.stringify(recordedDetail({ headers: { "X-Upstream": "Basic UkVBTFBXOQ==" } }))).not.toContain("UkVBTFBXOQ"));
  test("B11 client_assertion in a form body and in JSON", () => {
    expect(JSON.stringify(recordedDetail("client_assertion=eyJREAL&x=1"))).not.toContain("eyJREAL");
    expect(recordedDetail({ client_assertion: "eyJREAL" }).client_assertion).toBe("<hidden>");
  });
  test("B9b a URL password with a raw @ is hidden whole", () => expect(recordedDetail("https://u:p@ss@x.example/a")).toBe("https://u:<hidden>@x.example/a"));
  test("B10c a lowercase basic scheme and unpadded base64 are hidden too (review of hitl #99)", () => {
    expect(recordedDetail("X-Upstream: basic dXNlcjpwYXNz")).not.toContain("dXNlcjpwYXNz");
    expect(recordedDetail("X-Upstream: Basic dXNlcjpwYXNzd29yZA")).not.toContain("dXNlcjpwYXNzd29yZA");
    expect(recordedDetail("basic settings applied")).toBe("basic settings applied");
  });
  test("B10b prose after Basic stays readable; a user:password credential is hidden", () => {
    expect(recordedDetail("Basic settings applied")).toBe("Basic settings applied");
    expect(recordedDetail("X-Upstream: Basic YWxhZGRpbjpvcGVuc2VzYW1l")).not.toContain("YWxhZGRpbjpvcGVuc2VzYW1l");
  });
  test("B13 names that contain a secret word stay hidden, as on main; metadata names stay readable", () => {
    const out = recordedDetail({ secret_key: "S1", secretKey: "S2", private_key_pem: "S3", password_confirmation: "S4", cookies: "S5", api_keys: "S6", client_secret_value: "S7",
      authorization_details: "R1", authorization_endpoint: "R2", client_assertion_type: "R3", token_endpoint_auth_methods_supported: "R4" });
    for (const k of ["secret_key", "secretKey", "private_key_pem", "password_confirmation", "cookies", "api_keys", "client_secret_value"]) expect(out[k]).toBe("<hidden>");
    for (const k of ["authorization_details", "authorization_endpoint", "client_assertion_type", "token_endpoint_auth_methods_supported"]) expect(out[k]).not.toBe("<hidden>");
  });
  test("B12 recorded tokens stay readable", () => {
    const out = recordedDetail({ access_token: "eyJTOKEN", subject_token: "eyJSUBJ", actor_token: "eyJACT", client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer" });
    expect(out.access_token).toBe("eyJTOKEN");
    expect(out.subject_token).toBe("eyJSUBJ");
    expect(out.actor_token).toBe("eyJACT");
    expect(out.client_assertion_type).toContain("jwt-bearer");
  });
});

describe("no invented labels", () => {
  test("C1 a REST tool step does not say tools/call in Sequence or the reel", () => {
    const h = H(1, { kind: "tool-dispatched", tool: "get_balance", request: { method: "GET", url: "https://bank.example/v1/accounts" } });
    render(<><SequenceView hops={[h]} selected={1} /><MovieReel hops={[h]} selected={1} /></>);
    expect(screen.getByTestId("sequence-call-1").textContent).not.toContain("tools/call");
    expect(screen.getByTestId("reel-call-1").textContent).not.toContain("tools/call");
  });
  test("C2 Sequence and the reel name the recorded tool", () => {
    const h = H(1, { kind: "tool-dispatched", tool: "get_balance", request: req("/mcp") });
    render(<><SequenceView hops={[h]} selected={1} /><MovieReel hops={[h]} selected={1} /></>);
    expect(screen.getByTestId("sequence-call-1")).toHaveTextContent("get_balance");
    expect(screen.getByTestId("reel-call-1")).toHaveTextContent("get_balance");
  });
  test("C5 a compact line carries the whole call for hover, so a cut-off path can still be read", () => {
    const h = H(1, { request: req(`/v1/${"long-segment/".repeat(12)}end`) });
    render(<CallLine hop={h} compact />);
    expect(screen.getByTestId("api-call").getAttribute("title")).toContain("end");
  });
});
