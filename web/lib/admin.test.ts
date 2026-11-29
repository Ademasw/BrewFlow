import { describe, expect, it } from "vitest";
import { MONEY, isStale, temporaryCredential, twoDecimals } from "./admin";
import { ApiError } from "./api";

describe("money input", () => {
  it("accepts up to two decimals and nothing else", () => {
    for (const ok of ["0", "500", "500.5", "500.50", "1234567890.99"]) expect(MONEY.test(ok)).toBe(true);
    for (const bad of ["", "-1", "1,50", "1.505", ".5", "12345678901", "1e3", " 5"]) expect(MONEY.test(bad)).toBe(false);
  });

  it("pads to exactly two decimals for the recovery comparison", () => {
    expect(twoDecimals("300")).toBe("300.00");
    expect(twoDecimals("300.5")).toBe("300.50");
    expect(twoDecimals(" 300.50 ")).toBe("300.50");
  });
});

describe("temporary credential", () => {
  it("is a six-digit PIN for staff", () => {
    for (let i = 0; i < 200; i++) {
      expect(temporaryCredential("CASHIER")).toMatch(/^[1-9]\d{5}$/);
      expect(temporaryCredential("BARISTA")).toMatch(/^[1-9]\d{5}$/);
    }
  });

  it("is a password of at least 12 characters for an admin (section 8)", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const p = temporaryCredential("ADMIN");
      expect(p.length).toBeGreaterThanOrEqual(12);
      seen.add(p);
    }
    expect(seen.size).toBe(50);
  });
});

describe("stale detection", () => {
  it("treats revision and version conflicts as reload-and-repeat", () => {
    expect(isStale(new ApiError(409, "MENU_CHANGED", "x"))).toBe(true);
    expect(isStale(new ApiError(409, "VERSION_CONFLICT", "x"))).toBe(true);
    expect(isStale(new ApiError(409, "ALREADY_VOIDED", "x"))).toBe(false);
    expect(isStale(new Error("x"))).toBe(false);
  });
});
