// @vitest-environment node
import QRCode from "qrcode";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const token = "0123456789abcdef".repeat(4);
const origin = "https://klgcr-maintenance-system.vercel.app";
const get = (value = token) => GET(new Request(`${origin}/api/membership/renewal-qr/${value}`), { params: Promise.resolve({ token: value }) });

beforeEach(() => {
  vi.stubEnv("KLGCR_MEMBERSHIP_ENABLED", "true");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", origin);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

function expectPrivate(response: Response) {
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("x-robots-tag")).toContain("noindex");
}

describe("personal membership renewal QR image", () => {
  it("encodes the recipient's manage URL locally as a real PNG, not a registration/card link", async () => {
    const encode = vi.spyOn(QRCode, "toBuffer");
    const response = await get();
    expect(response.status).toBe(200);
    expectPrivate(response);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(encode).toHaveBeenCalledExactlyOnceWith(`${origin}/membership/manage/${token}`, expect.objectContaining({ type: "png", width: 720, margin: 4, errorCorrectionLevel: "M" }));
    const png = Buffer.from(await response.arrayBuffer());
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(png.subarray(12, 16).toString()).toBe("IHDR");
    expect(png.readUInt32BE(16)).toBe(720);
    expect(png.readUInt32BE(20)).toBe(720);
    expect(png.length).toBeGreaterThan(1000);
  });

  it.each(["short", "A".repeat(64), "01234567-0000-4000-8000-000000000001", "https://outside.example/", "a".repeat(65)])("rejects an invalid bearer value without encoding: %s", async value => {
    const encode = vi.spyOn(QRCode, "toBuffer");
    const response = await get(value);
    expect(response.status).toBe(400);
    expectPrivate(response);
    expect(encode).not.toHaveBeenCalled();
    expect(await response.text()).not.toContain(value);
  });

  it("does not reveal a renewal image while membership is disabled", async () => {
    vi.stubEnv("KLGCR_MEMBERSHIP_ENABLED", "false");
    const encode = vi.spyOn(QRCode, "toBuffer");
    const response = await get();
    expect(response.status).toBe(404);
    expectPrivate(response);
    expect(encode).not.toHaveBeenCalled();
  });

  it("uses the formal origin even if an old localhost configuration remains", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
    const encode = vi.spyOn(QRCode, "toBuffer");
    expect((await get()).status).toBe(200);
    expect(encode.mock.calls[0][0]).toBe(`${origin}/membership/manage/${token}`);
  });

  it("returns a private recoverable error without exposing the token or encoder details", async () => {
    vi.spyOn(QRCode, "toBuffer").mockRejectedValueOnce(new Error(`private ${token}`));
    const response = await get();
    expect(response.status).toBe(503);
    expectPrivate(response);
    expect(await response.text()).toBe("Renewal QR code is temporarily unavailable");
  });
});
