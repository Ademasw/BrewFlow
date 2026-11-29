import { beforeEach, describe, expect, it } from "vitest";
import { setCsrf } from "./api";
import { loadPending, savePending, type PendingSubmit } from "./session";
import { submitPending } from "./submit";
import { apiError, json, stubFetch, stubSessionStorage } from "./test-support";

const pending: PendingSubmit = {
  // a fixed, obviously fake idempotency key (not a credential)
  key: "00000000-0000-4000-8000-000000000001",
  quoteId: "q1",
  quoteRef: "Q-7K2M",
  body: { quoteId: "q1", paymentMethod: "TRAINING", externalReference: null, confirmedExternalAction: true },
};

beforeEach(() => {
  stubSessionStorage();
  setCsrf({ headerName: "X-CSRF-TOKEN", token: "t" });
  savePending(pending);
});

describe("submit with the original key (section 4.3)", () => {
  it("sends the stored key and body, then forgets them once the order exists", async () => {
    const calls = stubFetch([json(201, { id: "o1", humanNo: 1 })]);
    const out = await submitPending(pending);
    expect(out).toMatchObject({ kind: "created", order: { id: "o1" } });
    expect(calls[0].headers["Idempotency-Key"]).toBe(pending.key);
    expect(calls[0].body).toEqual(pending.body);
    expect(loadPending()).toBeNull();
  });

  it("keeps the key after a lost response, and the retry reuses it", async () => {
    const calls = stubFetch([new TypeError("network"), json(200, { id: "o1", humanNo: 1 })]);
    expect((await submitPending(pending)).kind).toBe("noResponse");
    expect(loadPending()?.key).toBe(pending.key);

    const again = await submitPending(loadPending()!);
    expect(again).toMatchObject({ kind: "created", order: { id: "o1" } });
    expect(calls.map((c) => c.headers["Idempotency-Key"])).toEqual([pending.key, pending.key]);
  });

  it("treats a 5xx as unknown and keeps the key", async () => {
    stubFetch([new Response("<html>504</html>", { status: 504 })]);
    expect((await submitPending(pending)).kind).toBe("noResponse");
    expect(loadPending()).not.toBeNull();
  });

  it("keeps the key on an expired quote so an admin recovery can store it", async () => {
    stubFetch([apiError(409, "QUOTE_EXPIRED")]);
    expect(await submitPending(pending)).toEqual({ kind: "expired", quoteRef: "Q-7K2M" });
    expect(loadPending()).not.toBeNull();
  });

  it("points at the existing order when the quote was already consumed", async () => {
    stubFetch([apiError(409, "QUOTE_ALREADY_CONSUMED", { orderId: "o9" })]);
    expect(await submitPending(pending)).toEqual({ kind: "consumed", orderId: "o9" });
    expect(loadPending()).toBeNull();
  });

  it("drops the key only when the server says nothing was written", async () => {
    stubFetch([apiError(409, "SHIFT_CLOSED")]);
    expect((await submitPending(pending)).kind).toBe("rejected");
    expect(loadPending()).toBeNull();
  });
});
