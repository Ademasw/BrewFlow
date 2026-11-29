import { beforeEach, describe, expect, it } from "vitest";
import { api, ApiError, NoResponseError, setCsrf } from "./api";
import { csrf, apiError, json, stubFetch } from "./test-support";

beforeEach(() => setCsrf(null));

describe("api client", () => {
  it("sends the CSRF token on mutations and not on reads", async () => {
    const calls = stubFetch([csrf(), json(200, { ok: 1 }), json(200, [])]);
    await api.post("/admin/shifts/open");
    await api.get("/menu");
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ["GET", "/api/v1/auth/csrf"],
      ["POST", "/api/v1/admin/shifts/open"],
      ["GET", "/api/v1/menu"],
    ]);
    expect(calls[1].headers["X-CSRF-TOKEN"]).toBe("t1");
    expect(calls[2].headers["X-CSRF-TOKEN"]).toBeUndefined();
  });

  it("retries a refused CSRF token exactly once with a fresh token", async () => {
    const calls = stubFetch([
      csrf(),
      apiError(403, "CSRF_INVALID"),
      json(200, { headerName: "X-CSRF-TOKEN", token: "t2" }),
      json(201, { id: "s1" }),
    ]);
    await expect(api.post("/admin/shifts/open")).resolves.toEqual({ id: "s1" });
    expect(calls[3].headers["X-CSRF-TOKEN"]).toBe("t2");
  });

  it("does not retry a second CSRF refusal", async () => {
    stubFetch([csrf(), apiError(403, "CSRF_INVALID"), csrf(), apiError(403, "CSRF_INVALID")]);
    await expect(api.post("/x")).rejects.toMatchObject({ code: "CSRF_INVALID" });
  });

  it("reports a network drop as no response, never as a refusal", async () => {
    setCsrf({ headerName: "X-CSRF-TOKEN", token: "t" });
    stubFetch([new TypeError("network")]);
    await expect(api.post("/orders", {})).rejects.toBeInstanceOf(NoResponseError);
  });

  it("turns an HTML proxy error page into an ApiError with the status", async () => {
    stubFetch([new Response("<html>Bad Gateway</html>", { status: 502, statusText: "Bad Gateway" })]);
    const e = await api.get("/menu").catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ status: 502, code: "HTTP_502" });
  });

  it("keeps the server's error code and details", async () => {
    stubFetch([apiError(409, "QUOTE_ALREADY_CONSUMED", { orderId: "o1" })]);
    await expect(api.get("/x")).rejects.toMatchObject({ status: 409, details: { orderId: "o1" } });
  });
});
