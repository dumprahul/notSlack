import { test } from "node:test";
import assert from "node:assert/strict";
import { toWire, fromWire, signBody, verifyBody } from "../src/index.ts";

test("bigint wire round-trip", () => {
  const v = { a: 1n, b: [2n, "x"], c: { d: 10n ** 30n } };
  assert.deepEqual(fromWire(toWire(v)), v);
});
test("hmac auth: valid, tampered, stale, missing", () => {
  const h = signBody("s3cret", '{"x":1}', 1000);
  assert.ok(verifyBody("s3cret", '{"x":1}', h, 1010));
  assert.ok(!verifyBody("s3cret", '{"x":2}', h, 1010), "tampered body");
  assert.ok(!verifyBody("other", '{"x":1}', h, 1010), "wrong secret");
  assert.ok(!verifyBody("s3cret", '{"x":1}', h, 1000 + 61), "stale");
  assert.ok(!verifyBody("s3cret", '{"x":1}', undefined));
  assert.ok(!verifyBody("s3cret", '{"x":1}', "1000.zz"));
});
