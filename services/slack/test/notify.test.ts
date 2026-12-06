import { test } from "node:test";
import assert from "node:assert/strict";
import { pingText, whoToTag } from "../src/notify.js";
import type { Person } from "../src/slack/provision.js";

const p = (name: string, roles: string[], slackUserId: string | null, extra: Partial<Person> = {}): Person => ({ kind: "member", id: name, name, email: null, roles, slackUserId, status: "active", ...extra });
const people: Person[] = [
  p("Owner", ["OWNER"], "UOWN", { kind: "owner" }),
  p("Priya", ["FAST_APPROVER"], "UPRIYA"),
  p("Dev", ["REQUESTER"], "UDEV"),
  p("Meera", ["VETOER"], "UMEERA"),
  p("Gone", ["FAST_APPROVER"], "UGONE", { status: "revoked" }),
  p("NoSlack", ["FAST_APPROVER"], null),
  p("Bot", ["AI_AGENT"], null, { kind: "agent" }),
];
const req = { id: "r1", fn: "pay", status: "PENDING", amount: "500 USDC", supplier: "Acme", requester: "Dev" };

test("a normal payment tags the owner and the finance approver, not the requester, revoked or unlinked people", () => {
  assert.deepEqual(new Set(whoToTag(people, req).users), new Set(["UOWN", "UPRIYA"]));
  assert.equal(whoToTag(people, req).role, "approve");
  assert.deepEqual(whoToTag(people, { ...req, requester: "Priya" }).users, ["UOWN"], "the requester is never tagged");
});

test("a large payment tags the owner and the vetoers", () => {
  const large = { ...req, fn: "payLarge", amount: "5,000 USDC", releaseAt: "2026-12-08T10:00:00Z" };
  const r = whoToTag(people, large);
  assert.equal(r.role, "veto-or-release");
  assert.deepEqual(new Set(r.users), new Set(["UOWN", "UMEERA"]));
  assert.match(pingText(large, r.users, r.role), /<@UOWN>.*time-locked.*veto until/);
});

test("nobody linked means nobody is tagged", () => {
  assert.deepEqual(whoToTag([p("Priya", ["FAST_APPROVER"], null)], req).users, []);
});
