import { describe, expect, it } from "vitest";
import { governanceOf } from "./governance";

const check = (extra = {}) => ({ n: 1, from: "agent", to: "gateway", kind: "gateway-check", verdict: "ok", mock: false, ...extra });
describe("governance", () => {
  it("never describes inferred evidence as a Ping check", () => {
    expect(governanceOf([check({ basis: "inferred" })]).text).toBe("Inferred by this lab: PERMIT");
  });
  it("keeps positive real and mock evidence wording", () => {
    expect(governanceOf([check()]).text).toBe("Ping checked this run: PERMIT");
    expect(governanceOf([check({ mock: true })]).text).toBe("Simulated check (mock gateway and policy): PERMIT");
  });
});
