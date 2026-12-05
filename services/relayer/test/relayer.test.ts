import { test } from "node:test";
import assert from "node:assert/strict";
import { KeyedMutex } from "../src/mutex.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("same signer runs strictly one at a time, in order", async () => {
  const m = new KeyedMutex();
  const log: string[] = [];
  const job = (k: string, id: number, ms: number) => m.run(k, async () => { log.push(`start ${k}${id}`); await sleep(ms); log.push(`end ${k}${id}`); });
  await Promise.all([job("a", 1, 30), job("a", 2, 5), job("a", 3, 1)]);
  assert.deepEqual(log, ["start a1", "end a1", "start a2", "end a2", "start a3", "end a3"]);
});

test("different signers run in parallel; a failure releases the lock", async () => {
  const m = new KeyedMutex();
  const log: string[] = [];
  const t0 = Date.now();
  await Promise.all([m.run("a", () => sleep(40)), m.run("b", () => sleep(40))]);
  assert.ok(Date.now() - t0 < 75, "a and b overlapped");
  await assert.rejects(m.run("a", async () => { throw new Error("boom"); }));
  await m.run("a", async () => log.push("after failure"));
  assert.deepEqual(log, ["after failure"]);
});
