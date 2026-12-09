import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import CallLine from "./CallLine";
import { callOf, headerText, recordedDetail, statusOf } from "./calls";
import StepDetailPanel from "./StepDetailPanel";
import SequenceView from "./SequenceView";
import MovieReel from "./MovieReel";
import CopyButton from "../agent-run/CopyButton";
// The raw CSS wrap contract is checked by test/evidence.test.mjs (Vite does not expose imported CSS here).

const call = { n: 1, from: "agent", to: "gateway", kind: "gateway-check", title: "Call", narrative: "Call", fact: "sent", request: { method: "POST", url: "https://id.example/v1/check", headers: { Authorization: "Bearer actual-key-that-must-not-appear", "X-Trace": "abc" }, body: { amount: 120 } }, response: { status: 202 } };
const answer = { n: 2, from: "gateway", to: "agent", kind: "gateway-check", title: "Answer", narrative: "Answer", fact: "received", response: { status: 403, error: "insufficient_scope" }, answers: 1 };

afterEach(cleanup);
describe("recorded API call lines", () => {
  test("draws the recorded route, tool, answer, status and a hidden secret, never the secret value", () => {
    const h = { ...call, tool: "tools/call", request: { ...call.request, url: `https://id.example/${"long/".repeat(40)}`, headers: { ...call.request.headers, "X-Api-Key": "another-hidden-secret" } } };
    render(<CallLine hop={h} tool={h.tool} />);
    const line = screen.getByTestId("api-call");
    expect(line).toHaveTextContent("POST https://id.example/long/long/");
    expect(line).toHaveTextContent("202");
    expect(line).toHaveTextContent("Authorization: <hidden>");
    expect(line).toHaveTextContent("X-Api-Key: <hidden>");
    expect(line).toHaveTextContent("X-Trace: abc");
    expect(line).not.toHaveTextContent("actual-key-that-must-not-appear");
    expect(line).not.toHaveTextContent("another-hidden-secret");
    expect(line.querySelector(".ev-call__request").className).toContain("ev-call__request");
  });
  test("textual transcripts redact named secrets everywhere without hiding benign tokens", () => {
    const requestText = "POST /token HTTP/1.1\nAuthorization: Bearer wire-auth-secret\nCookie: session=wire-cookie-secret\nX-Trace: retained\n\nclient_id=public-client&client_secret=wire-client-secret&code_verifier=wire-verifier-secret&access_token=visible-access-token";
    const responseText = 'HTTP/1.1 200 OK\nSet-Cookie: wire-response-cookie\nContent-Type: application/json\n\n{"access_token":"visible-response-token","client_secret":"wire-json-secret"}';
    const safeRequest = recordedDetail(requestText);
    const safeResponse = recordedDetail(responseText);
    expect(safeRequest).toContain("Authorization: <hidden>");
    expect(safeRequest).toContain("Cookie: <hidden>");
    expect(safeRequest).toContain("client_secret=<hidden>");
    expect(safeRequest).toContain("code_verifier=<hidden>");
    expect(safeRequest).toContain("client_id=public-client");
    expect(safeRequest).toContain("access_token=visible-access-token");
    expect(safeResponse).toContain("Set-Cookie: <hidden>");
    expect(safeResponse).toContain('"client_secret":"<hidden>"');
    expect(safeResponse).toContain('"access_token":"visible-response-token"');
    for (const secret of ["wire-auth-secret", "wire-cookie-secret", "wire-client-secret", "wire-verifier-secret", "wire-response-cookie", "wire-json-secret"]) {
      expect(safeRequest).not.toContain(secret);
      expect(safeResponse).not.toContain(secret);
    }
    const nested = recordedDetail({ access_token: "visible-object-token", client_secret: "object-secret", nested: { code_verifier: "verifier-secret" } });
    expect(nested).toEqual({ access_token: "visible-object-token", client_secret: "<hidden>", nested: { code_verifier: "<hidden>" } });
    expect(recordedDetail({ nested: "client_secret=nested-text-secret&access_token=visible", records: ["Authorization: array-text-secret"] })).toEqual({ nested: "client_secret=<hidden>&access_token=visible", records: ["Authorization: <hidden>"] });
    expect(recordedDetail('{"response":{"client_secret":"nested-wire-secret"}}')).toBe('{"response":{"client_secret":"<hidden>"}}');
    expect(recordedDetail('POST /token?client_secret=url-secret&access_token=visible-url-token HTTP/1.1')).toBe('POST /token?client_secret=<hidden>&access_token=visible-url-token HTTP/1.1');
    expect(recordedDetail('[{"client_secret":"array-json-secret"},{"access_token":"still-visible"}]')).toBe('[{"client_secret":"<hidden>"},{"access_token":"still-visible"}]');
    expect(recordedDetail('{ "client_secret" : "spaced-secret", "code_verifier" : "spaced-verifier", "access_token" : "visible" }')).toBe('{ "client_secret" : "<hidden>", "code_verifier" : "<hidden>", "access_token" : "visible" }');
    expect(recordedDetail('{ "password": unquoted-secret, "client_secret": "quoted-ignored-secret" }')).toBe('{ "password": "<hidden>", "client_secret": "<hidden>" }');
    const wire = JSON.stringify({ inner: JSON.stringify({ code_verifier: "recursive-verifier-secret", access_token: "visible-inner-access", actor_token: "visible-inner-actor", subject_token: "visible-inner-subject" }), outer: [JSON.stringify({ Authorization: "Bearer recursive-header-secret", client_secret: "recursive-client-secret", access_token: "visible-array-access" })] });
    const safeWire = recordedDetail(wire);
    for (const secret of ["recursive-verifier-secret", "recursive-header-secret", "recursive-client-secret"]) expect(safeWire).not.toContain(secret);
    for (const token of ["visible-inner-access", "visible-inner-actor", "visible-inner-subject", "visible-array-access"]) expect(safeWire).toContain(token);
    expect(safeWire.match(/<hidden>/g)).toHaveLength(3);
    let deep = JSON.stringify({ code_verifier: "deep-fixture-verifier", access_token: "deep-visible-access" });
    for (let depth = 0; depth < 6; depth++) deep = JSON.stringify({ inner: deep, records: [deep] });
    const safeDeep = recordedDetail(deep);
    expect(safeDeep).not.toContain("deep-fixture-verifier");
    expect(safeDeep).toContain("deep-visible-access");
    expect(safeDeep.match(/<hidden>/g).length).toBeGreaterThan(12);
    expect(recordedDetail(JSON.stringify({ body: '{\\"Authorization\\":\\"Bearer escaped-header-fixture\\",\\"code_verifier\\":\\"escaped-pkce-fixture\\"}' }))).not.toMatch(/escaped-header-fixture|escaped-pkce-fixture/);
  });

  test("textual request and response details and copied JSON carry the same redaction", async () => {
    const write = vi.fn().mockResolvedValue();
    Object.assign(navigator, { clipboard: { writeText: write } });
    const hop = { ...call, request: "POST /token HTTP/1.1\nAuthorization: Bearer copied-wire-secret\n\nclient_secret=copied-form-secret", response: 'HTTP/1.1 200 OK\nCookie: copied-response-secret' };
    const copied = {};
    function CopyableJson({ value, label }) {
      const key = String(label).includes("request") ? "request" : "response";
      copied[key] = JSON.stringify(value ?? "");
      return <><pre>{copied[key]}</pre><CopyButton text={copied[key]} label={`Copy recorded ${key}`} /></>;
    }
    render(<StepDetailPanel hops={[hop]} selected={1} JsonView={CopyableJson} />);
    expect(screen.getByTestId("step-detail")).not.toHaveTextContent(/copied-wire-secret|copied-form-secret|copied-response-secret/);
    fireEvent.click(screen.getByRole("button", { name: "Copy recorded request" }));
    expect(write).toHaveBeenLastCalledWith(copied.request);
    for (const text of [copied.request, write.mock.calls.at(-1)[0]]) {
      expect(text).toContain("Authorization: <hidden>");
      expect(text).toContain("client_secret=<hidden>");
      expect(text).not.toMatch(/copied-wire-secret|copied-form-secret/);
    }
    expect(await screen.findByText("Copied to the clipboard")).toBeTruthy();
    const recursive = { ...call, request: JSON.stringify({ inner: JSON.stringify({ code_verifier: "copied-recursive-secret", access_token: "copied-recursive-visible" }) }) };
    cleanup();
    render(<StepDetailPanel hops={[recursive]} selected={1} JsonView={CopyableJson} />);
    expect(copied.request).not.toContain("copied-recursive-secret");
    expect(copied.request).toContain("copied-recursive-visible");
  });

  test("quoted textual headers and structured header values share recursive redaction in details and copies", async () => {
    const write = vi.fn().mockResolvedValue();
    Object.assign(navigator, { clipboard: { writeText: write } });
    expect(recordedDetail('Authorization: "Bearer quoted-secret"')).toBe("Authorization: <hidden>");
    expect(recordedDetail('Cookie: "session=quoted-cookie-secret"')).toBe("Cookie: <hidden>");
    for (const text of ['aUtHoRiZaTiOn: "Bearer quoted-upper-secret"', 'cOoKiE: "session=quoted-mixed-cookie"']) expect(recordedDetail(text)).not.toMatch(/quoted-upper-secret|quoted-mixed-cookie/);
    expect(recordedDetail('X-Trace: "ordinary quoted text"')).toBe('X-Trace: "ordinary quoted text"');
    const headers = { "X-Debug": '{"client_secret":"header-serialized-secret","access_token":"header-visible-access","actor_token":"header-visible-actor"}', "X-Trace": "benign" };
    const safeHeaders = headerText(headers);
    expect(safeHeaders).toContain("X-Trace: benign");
    expect(safeHeaders).toContain("header-visible-access");
    expect(safeHeaders).toContain("header-visible-actor");
    expect(safeHeaders).not.toContain("header-serialized-secret");
    expect(safeHeaders).toContain("X-Debug: {\"client_secret\":\"<hidden>\"");
    const hop = {
      n: 1, from: "agent", to: "gateway", title: "Synthetic redaction", response: JSON.stringify({ nested: { code_verifier: "quoted-response-verifier", subject_token: "visible-subject" } }),
      request: { method: "POST", url: "/token", headers, body: JSON.stringify({ Authorization: 'Bearer nested-request-secret', "X-Note": 'Cookie: "session=nested-quoted-cookie"', access_token: "visible-request-access" }) },
    };
    const copied = {};
    function CopyableJson({ value, label }) {
      const key = label.includes("request") ? "request" : "response";
      copied[key] = JSON.stringify(value ?? "");
      return <><pre>{copied[key]}</pre><CopyButton text={copied[key]} label={`Copy ${key}`} /></>;
    }
    render(<><StepDetailPanel hops={[hop]} selected={1} JsonView={CopyableJson} /><CallLine hop={hop} /></>);
    const rendered = document.body.textContent;
    expect(rendered).not.toMatch(/header-serialized-secret|nested-request-secret|nested-quoted-cookie|quoted-response-verifier/);
    expect(rendered).toContain("header-visible-access");
    fireEvent.click(screen.getByRole("button", { name: "Copy request" }));
    expect(write).toHaveBeenCalledWith(copied.request);
    for (const text of [copied.request, copied.response, write.mock.calls.at(-1)[0]]) {
      expect(text).not.toMatch(/header-serialized-secret|nested-request-secret|nested-quoted-cookie|quoted-response-verifier/);
    }
    for (const token of ["visible-request-access", "header-visible-access", "header-visible-actor", "visible-subject"]) expect(copied.request + copied.response).toContain(token);
  });

  test("explicit reverse answers ignore null candidates before and after the actual source", () => {
    const actual = { ...call, n: 2 };
    const explicit = { n: 3, from: "gateway", to: "agent", answers: 2, response: { status: 201 } };
    const wrongNumber = { ...call, n: 9, request: { ...call.request, url: "/wrong-explicit" } };
    for (const hops of [[null, actual, explicit], [actual, explicit, null], [null, wrongNumber, actual, explicit, null]]) {
      const paired = callOf(explicit, hops);
      expect(paired.hop).toBe(actual);
      expect(paired.response.status).toBe(201);
    }
    expect(() => render(<CallLine hop={explicit} hops={[null, actual, explicit, null]} />)).not.toThrow();
    expect(screen.getByTestId("api-call")).toHaveTextContent("POST https://id.example/v1/check");
    expect(screen.getByTestId("api-call")).toHaveTextContent("201");
    expect(callOf({ ...explicit, answers: 8 }, [null, actual, wrongNumber, explicit, null])).toEqual({ kind: "none" });
    expect(callOf(explicit, [null, { ...actual, from: "idp", to: "factor" }, explicit, null])).toEqual({ kind: "none" });
  });

  test("an explicit reverse answer names its call and retains its own 403", () => {
    render(<CallLine hop={answer} hops={[call, answer]} />);
    expect(screen.getByTestId("api-call")).toHaveTextContent("Answer to call 1");
    expect(screen.getByTestId("api-call")).toHaveTextContent("POST https://id.example/v1/check");
    expect(screen.queryByTestId("api-call").textContent).not.toContain("202");
    expect(screen.getByText("403")).toHaveClass("ev-call__status--error");
    expect(callOf(answer, [call, answer]).response.status).toBe(403);
  });
  test("an empty object is no recorded request, a hold waits, and textual records show only their first request line", () => {
    const { rerender } = render(<CallLine hop={{ n: 1, request: {} }} />);
    expect(screen.getByTestId("api-call")).toHaveTextContent("No API call");
    expect(screen.getByTestId("api-call")).toHaveTextContent("No recorded request");
    rerender(<CallLine hop={{ ...call, response: null, verdict: "held" }} />);
    expect(screen.getByTestId("api-call")).toHaveTextContent("No answer yet");
    rerender(<CallLine hop={{ n: 4, request: "PUT /resource/next\nAuthorization: actual-key-that-must-not-appear" }} compact />);
    expect(screen.getByTestId("api-call")).toHaveTextContent("PUT /resource/next");
    rerender(<CallLine hop={{ n: 5, request: "Internal mock policy check" }} />);
    expect(screen.getByTestId("api-call")).toHaveTextContent("Internal mock policy check");
    rerender(<CallLine hop={{ n: 6, fact: "The mock policy runs inside the lab" }} />);
    expect(screen.getByTestId("api-call")).toHaveTextContent("No API call");
    expect(screen.getByTestId("api-call")).toHaveTextContent("The mock policy runs inside the lab");
  });
  test("only a unique reverse-actor hop pairs implicitly; unresolved and ambiguous answers invent no route", () => {
    expect(callOf({ n: 2, from: "gateway", to: "agent", response: { status: 200 } }, [call, { n: 2, from: "gateway", to: "agent" }]).hop).toBe(call);
    expect(callOf({ n: 3, from: "gateway", to: "agent", response: { status: 200 } }, [call, { ...call, n: 2 }, { n: 3, from: "gateway", to: "agent" }]).kind).toBe("none");
    expect(callOf({ n: 3, from: "idp", to: "agent", response: { status: 200 }, narrative: "POST /invented" }, [call, { n: 3, from: "idp", to: "agent" }]).kind).toBe("none");
    expect(callOf({ ...answer, answers: 99 }, [call, answer]).kind).toBe("none");
    expect(callOf({ ...answer, from: "unrelated", answers: 1 }, [call, answer]).kind).toBe("none");
    const independent = { ...call, n: 2, from: "agent", to: "policy" };
    const first = { ...answer, n: 3, answers: undefined };
    const second = { ...answer, n: 4, from: "policy", to: "agent", answers: undefined };
    expect(callOf(first, [call, independent, first, second]).hop).toBe(call);
    expect(callOf(second, [call, independent, first, second]).hop).toBe(independent);
  });
  test("an explicitly answered source never leaks into implicit pairing, including missing and null records", () => {
    const gatewayCall = { n: 1, from: "agent", to: "gateway", request: { method: "GET", url: "https://id.example/first" } };
    const explicit = { n: 2, from: "gateway", to: "agent", answers: 1, response: { status: 200 } };
    const unrelated = { n: 3, from: "gateway", to: "factor", response: { status: 204 } };
    expect(callOf(unrelated, [gatewayCall, explicit, unrelated])).toEqual({ kind: "none" });
    expect(callOf(null, [gatewayCall, null])).toEqual({ kind: "none" });
    expect(callOf({ n: 3, answers: 1, to: "agent" }, [gatewayCall, { n: 3, answers: 1, to: "agent" }])).toEqual({ kind: "none" });
    const reply = { n: 2, from: "gateway", to: "agent", response: { status: 200 } };
    expect(callOf(reply, [gatewayCall, null, reply]).hop).toBe(gatewayCall);
    expect(callOf(reply, [null, reply, gatewayCall]).hop).toBe(gatewayCall);
    expect(callOf(reply, [gatewayCall, null, reply, null]).hop).toBe(gatewayCall);
    const wrongNumber = { ...gatewayCall, n: 9, request: { ...gatewayCall.request, url: "/wrong-implicit" } };
    const laterWrongNumber = callOf(reply, [null, wrongNumber, gatewayCall, reply, null]);
    expect(laterWrongNumber.hop).toBe(gatewayCall);
    expect(laterWrongNumber.request.url).toBe("https://id.example/first");
  });

  test("only recorded positive integer HTTP statuses render", () => {
    for (const status of [null, undefined, "", "   ", 0, "0", -1, 99, 600, "unknown", {}, 200.5]) {
      expect(statusOf({ response: { status } }), String(status)).toBeNull();
    }
    for (const status of [200, 204, 404, "202", "403", " 201 "]) {
      expect(statusOf({ response: { status } })).toBe(String(status).trim());
    }
    expect(callOf({ request: { method: "GET", url: "https://id.example/status" }, response: { status: null } }).response.status).toBeUndefined();
    for (const response of ["HTTP/1.1 2000 OK", "HTTP/1.1 200.5 Weird", "HTTP/1.1 200garbage", "HTTP/1.1 600 Nope", "HTTP/1.1 099 Nope"]) expect(callOf({ request: { method: "GET", url: "/status" }, response }).response.status).toBeUndefined();
    for (const response of ["HTTP/1.1 200", "HTTP/1.1 404 Not Found", "HTTP/2 599 Boundary"]) expect(callOf({ request: { method: "GET", url: "/status" }, response }).response.status).toBe(Number(response.match(/\s(\d{3})/)[1]));
  });

  test("compact long method/path content is intact; CSS permits it to wrap in test/evidence.test.mjs", () => {
    const endpoint = "authentication-context/authorize/refresh";
    render(<CallLine hop={{ ...call, request: { method: "POST", url: `https://id.example/${endpoint}` } }} compact />);
    expect(screen.getByTestId("api-call").querySelector(".ev-call__request")).toHaveTextContent(endpoint);
  });

  test("the detail, sequence and movie reel reuse the same line", () => {
    const { rerender } = render(<StepDetailPanel hops={[call]} selected={1} />);
    expect(screen.getByTestId("step-call")).toHaveTextContent("POST https://id.example/v1/check");
    rerender(<SequenceView hops={[call]} selected={1} />);
    expect(screen.getByTestId("sequence-call-1")).toHaveTextContent("POST /v1/check");
    rerender(<MovieReel hops={[call]} selected={1} />);
    expect(screen.getByTestId("reel-call-1")).toHaveTextContent("POST /v1/check");
    expect(screen.getByTestId("frame-1")).toHaveTextContent("Call"); // a filmstrip frame: number, verdict, title, route (criterion 26)
    // criterion 26: the reel is a player; the request line sits on its stage, under the step it belongs to, never inside a filmstrip frame
    expect(screen.getByTestId("reel-stage")).toContainElement(screen.getByTestId("reel-call-1"));
    expect(screen.getByTestId("frame-1")).not.toHaveTextContent("POST /v1/check");
    rerender(<StepDetailPanel hops={[{ ...call, request: {} }]} selected={1} />);
    expect(screen.getByText("No recorded request.")).toBeTruthy();
  });
});
