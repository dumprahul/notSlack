// BullMQ wiring. jobId = "<requestId>.<kind>" (BullMQ forbids ":") so a double click / retried webhook can't enqueue twice.
// Retries re-run the whole job, which re-prepares the meta-tx with a fresh nonce and deadline: that is the
// "re-sign" path for an expired or out-of-order signature.
import { Queue, Worker, type ConnectionOptions, type Job } from "bullmq";
import { toWire, fromWire } from "@notslack/shared";
import type { Relayer, RelayJob } from "./relayer.ts";

export const RELAY_QUEUE = "notslack-relay";

export function relayQueue(connection: ConnectionOptions) {
  const q = new Queue(RELAY_QUEUE, { connection });
  return {
    queue: q,
    enqueue: (job: RelayJob) =>
      q.add(job.intent.kind, { wire: toWire(job) }, {
        jobId: `${job.requestId}.${job.intent.kind}`,
        attempts: 3,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: 1000,
        removeOnFail: 1000,
      }),
  };
}

export function relayWorker(relayer: Relayer, connection: ConnectionOptions, concurrency = 8) {
  const w = new Worker(
    RELAY_QUEUE,
    async (job: Job<{ wire: string }>) => toWire(await relayer.process(fromWire<RelayJob>(job.data.wire))),
    { connection, concurrency },
  );
  w.on("failed", async (job, err) => {
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) await relayer.giveUp(fromWire<RelayJob>(job.data.wire), err);
  });
  return w;
}
