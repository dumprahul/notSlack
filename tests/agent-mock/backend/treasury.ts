/**
 * backend/treasury.ts — the MOCK backend.
 *
 * This pretends to be a real treasury + payment system. In the real app,
 * these functions would call the Uniswap API, a database, smart accounts, etc.
 * For now they just read/write in-memory fake data, instantly.
 *
 * KEEP THIS SEAM CLEAN: the agent only ever calls these functions. When the
 * real system is ready, we replace the bodies here and nothing else changes.
 */

// ---- fake "database" (in memory; resets when the process restarts) --------

type Balance = { token: string; amount: number; chain: string };
type Tx = {
  id: string;
  kind: "payment" | "swap";
  summary: string;
  status: "pending" | "executed" | "rejected";
  createdAt: string;
};

const balances: Balance[] = [
  { token: "USDC", amount: 12500, chain: "Base" },
  { token: "ETH", amount: 3.2, chain: "Mainnet" },
  { token: "DAI", amount: 4200, chain: "Arbitrum" },
];

const transactions: Tx[] = [
  {
    id: "tx_1001",
    kind: "payment",
    summary: "Paid 500 USDC to @designer",
    status: "executed",
    createdAt: "2026-12-01",
  },
  {
    id: "tx_1002",
    kind: "swap",
    summary: "Swapped 1 ETH → 3,200 USDC",
    status: "executed",
    createdAt: "2026-12-02",
  },
];

let nextId = 2000;

// ---- the functions the tools will call ------------------------------------

/** READ: current treasury balances. */
export async function getBalances(): Promise<Balance[]> {
  return balances;
}

/** READ: transactions still awaiting approval. */
export async function getPending(): Promise<Tx[]> {
  return transactions.filter((t) => t.status === "pending");
}

/** READ: completed/past transactions. */
export async function getHistory(): Promise<Tx[]> {
  return transactions.filter((t) => t.status !== "pending");
}

/**
 * ACTION (step 1 of 2): create a payment request in PENDING state.
 * Returns the pending tx. It is NOT executed until approved.
 */
export async function createPayment(input: {
  recipient: string;
  amount: number;
  token: string;
}): Promise<Tx> {
  const tx: Tx = {
    id: `tx_${nextId++}`,
    kind: "payment",
    summary: `Pay ${input.amount} ${input.token} to ${input.recipient}`,
    status: "pending",
    createdAt: new Date().toISOString().slice(0, 10),
  };
  transactions.push(tx);
  return tx;
}

/**
 * ACTION (step 2 of 2): approve a pending tx -> mark executed.
 * In the real app, THIS is where the Uniswap swap actually fires.
 */
export async function approvePayment(id: string): Promise<Tx | null> {
  const tx = transactions.find((t) => t.id === id);
  if (!tx) return null;
  tx.status = "executed";
  return tx;
}

/** ACTION: reject a pending tx. */
export async function rejectPayment(id: string): Promise<Tx | null> {
  const tx = transactions.find((t) => t.id === id);
  if (!tx) return null;
  tx.status = "rejected";
  return tx;
}
