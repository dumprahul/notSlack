// Shared between services: bigint-safe JSON and HMAC request auth (mTLS replaces/augments it in prod).
import { createHmac, timingSafeEqual } from "node:crypto";

/** JSON that survives bigint round-trips: bigints are written as {"$bigint":"123"}. */
export const toWire = (v: unknown): string =>
  JSON.stringify(v, (_, x) => (typeof x === "bigint" ? { $bigint: x.toString() } : x));
export const fromWire = <T = unknown>(s: string): T =>
  JSON.parse(s, (_, x) => (x && typeof x === "object" && typeof x.$bigint === "string" && Object.keys(x).length === 1 ? BigInt(x.$bigint) : x));

export const AUTH_HEADER = "x-notslack-auth";
export const MAX_SKEW_SEC = 60;

/** Header value "<unixSec>.<hex hmac(secret, unixSec + '.' + body)>". */
export function signBody(secret: string, body: string, now = Math.floor(Date.now() / 1000)): string {
  const mac = createHmac("sha256", secret).update(`${now}.${body}`).digest("hex");
  return `${now}.${mac}`;
}
export function verifyBody(secret: string, body: string, header: string | undefined, now = Math.floor(Date.now() / 1000)): boolean {
  if (!header) return false;
  const [ts, mac] = header.split(".");
  const t = Number(ts);
  if (!Number.isInteger(t) || Math.abs(now - t) > MAX_SKEW_SEC || !mac) return false;
  const want = createHmac("sha256", secret).update(`${t}.${body}`).digest();
  const got = Buffer.from(mac, "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Tiny JSON-over-HTTP client with HMAC auth. */
export async function postSigned<T>(url: string, secret: string, payload: unknown): Promise<T> {
  const body = toWire(payload);
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", [AUTH_HEADER]: signBody(secret, body) }, body });
  const text = await res.text();
  if (!res.ok) throw new Error(`${url} → ${res.status}: ${text.slice(0, 500)}`);
  return fromWire<T>(text);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
