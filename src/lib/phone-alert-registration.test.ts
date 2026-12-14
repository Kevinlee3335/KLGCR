import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetPhoneRegistration, savePhoneSubscription } from "./phone-alert-registration";

const account = "staff-device";
const original = {
  endpoint: "https://push.example/device",
  keys: { auth: "auth-secret", p256dh: "public-key" },
};
const save = (owner = account, registration = original, force = false) =>
  savePhoneSubscription(owner, registration as unknown as PushSubscription, { force });
const post = vi.fn();

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", post.mockReset().mockImplementation(async () => Response.json({ ok: true })));
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("saves once across document reloads, retains no raw keys, and rechecks after one minute", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const now = Date.now();
  await save();
  for (let page = 1; page <= 5; page++) {
    vi.setSystemTime(now + page * 10_000);
    vi.resetModules();
    const nextPage = await import("./phone-alert-registration");
    await nextPage.savePhoneSubscription(account, original as unknown as PushSubscription);
  }
  expect(post).toHaveBeenCalledTimes(1);
  expect(Object.values(localStorage)).toEqual([expect.stringMatching(/^[\da-f]{64}:\d+$/)]);
  vi.setSystemTime(now + 60_000);
  await save();
  expect(post).toHaveBeenCalledTimes(2);
  vi.setSystemTime(now);
  await save();
  expect(post).toHaveBeenCalledTimes(3);
});

it("always saves on user, key, endpoint, sign-out or explicit setup changes", async () => {
  await save();
  await save("another");
  await save();
  const changed = { ...original, keys: { ...original.keys, auth: "rotated" } };
  await save(account, changed);
  const newEndpoint = { ...changed, endpoint: "https://push.example/other" };
  await save(account, newEndpoint);
  await save(account, newEndpoint, true);
  forgetPhoneRegistration();
  await save(account, newEndpoint);
  expect(post).toHaveBeenCalledTimes(7);
});

it("does not suppress a retry after a failed save", async () => {
  await save();
  post.mockResolvedValueOnce({ ok: false, json: async () => ({ error: "Offline" }) });
  await expect(save(account, original, true)).rejects.toThrow("Offline");
  await save();
  await save();
  expect(post).toHaveBeenCalledTimes(3);
});

it("does not let a late response displace the active account's confirmation", async () => {
  let complete!: (response: Response) => void;
  post.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
  const first = save();
  await vi.waitFor(() => expect(post).toHaveBeenCalledOnce());
  await save("second");
  complete(Response.json({ ok: true }));
  await first;
  await save("second");
  expect(post).toHaveBeenCalledTimes(2);
});

it("keeps registering with the server when local storage is unavailable", async () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("Unavailable"); });
  await save();
  await save();
  expect(post).toHaveBeenCalledTimes(2);
  expect(localStorage.length).toBe(0);
});
