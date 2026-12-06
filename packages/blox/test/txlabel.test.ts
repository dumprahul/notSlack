import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionData, erc20Abi, parseEther, parseUnits, type Address } from "viem";
import { guardControllerAbi } from "@bloxchain/sdk/abi";
import { TOKENS, labelTx, unsignedCancel, unsignedRequest, vaultCall } from "../src/index.ts";

const gov = "0x00000000000000000000000000000000000000a1" as Address;
const vault = "0x00000000000000000000000000000000000000b2" as Address;
const owner = "0x00000000000000000000000000000000000000c3" as Address;
const supplier = "0xA2fB9872Ec75dE09d3c39f0aDAD63DCD614C28E1" as Address;
const ctx = { gov, vault, names: { [owner]: "Owner", [supplier]: "Sumsub" } };

test("owner request carries the vault call: set_recipient.request", () => {
  const tx = unsignedRequest(gov, vaultCall(vault, "setRecipient", [supplier, true] as any));
  const l = labelTx({ from: owner, to: tx.to, input: tx.data, value: 0n }, ctx);
  assert.equal(l.tag, "set_recipient.request");
  assert.equal(l.label, "Request: add supplier Sumsub");
  assert.deepEqual(l.inner, { fn: "setRecipient", args: { supplier, allow: "true" } });
});

test("release / cancel take the fn from the linked request", () => {
  const tx = unsignedCancel(gov, 7n);
  assert.equal(labelTx({ from: owner, to: gov, input: tx.data, value: 0n }, { ...ctx, fnHint: "setRecipient" }).tag, "set_recipient.cancel");
  const rel = encodeFunctionData({ abi: guardControllerAbi, functionName: "approveTimeLockExecution", args: [8n] });
  const l = labelTx({ from: owner, to: gov, input: rel, value: 0n }, ctx);
  assert.equal(l.tag, "timelock.release");
  assert.equal(l.txId, "8");
});

test("gas, deposits, unknown calls", () => {
  assert.equal(labelTx({ from: owner, to: supplier, input: "0x", value: parseEther("0.001") }, ctx).tag, "gas.fund");
  assert.equal(labelTx({ from: owner, to: vault, input: "0x", value: parseEther("1") }, ctx).tag, "deposit.eth");
  const dep = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [vault, parseUnits("250", 6)] });
  const l = labelTx({ from: owner, to: TOKENS.USDC, input: dep, value: 0n }, ctx);
  assert.equal(l.tag, "deposit.token");
  assert.equal(l.label, "Deposit 250 USDC into the treasury");
  assert.equal(labelTx({ from: owner, to: supplier, input: "0xdeadbeef", value: 0n }, ctx).tag, "call.unknown");
});
