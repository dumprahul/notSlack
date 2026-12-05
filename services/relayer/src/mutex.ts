// Per-key async mutex. Bloxchain nonces are per signer and baked in when a meta-tx is prepared, so
// prepare → sign → broadcast must never overlap for the same signer. One relayer process owns the queue
// (MVP); scaling out needs a Redis lock with the same key.
export class KeyedMutex {
  private tails = new Map<string, Promise<void>>();
  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((r) => (release = r));
    const tail = prev.then(() => next);
    this.tails.set(key, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }
}
