import assert from "node:assert/strict";
import { test } from "node:test";
import type { Evidence, PaymentIntent } from "./domain.js";
import { matchEvidence } from "./matching.js";

const NOW = 1_766_400_000_000;
const HOUR = 60 * 60 * 1000;

const intent: PaymentIntent = {
  id: "int_1",
  storeId: "store_1",
  accountId: "acc_1",
  shortCode: "UBP-7F3K2",
  amountMinor: 124000,
  currency: "VES",
  bankCode: "0102",
  accountNumber: "01020000000000000000",
  expiresAt: NOW + HOUR,
  status: "pending",
};

function evidence(overrides: Partial<Evidence> = {}): Evidence {
  return {
    id: "ev_1",
    storeId: "store_1",
    source: "android",
    bankCode: "0102",
    direction: "in",
    amountMinor: 124000,
    currency: "VES",
    reference: "0004832910",
    concept: "Pago pedido UBP-7F3K2",
    destinationAccount: "0102-0000-0000-0000-0000",
    capturedAt: NOW,
    ...overrides,
  };
}

test("T1: incoming, exact amount, code and account match", () => {
  const result = matchEvidence(intent, evidence(), NOW);
  assert.equal(result.tier, "T1");
});

test("T3: outgoing payment is rejected", () => {
  const result = matchEvidence(intent, evidence({ direction: "out" }), NOW);
  assert.equal(result.tier, "T3");
  assert.ok(result.rules.some((r) => r.code === "outgoing"));
});

test("T3: evidence from another store is rejected", () => {
  const result = matchEvidence(intent, evidence({ storeId: "store_2" }), NOW);
  assert.equal(result.tier, "T3");
});

test("T3: destination account mismatch is rejected", () => {
  const result = matchEvidence(intent, evidence({ destinationAccount: "0102-9999" }), NOW);
  assert.equal(result.tier, "T3");
  assert.ok(result.rules.some((r) => r.code === "destination_mismatch"));
});

test("T3: already matched evidence is a duplicate", () => {
  const result = matchEvidence(intent, evidence(), NOW, true);
  assert.equal(result.tier, "T3");
  assert.ok(result.rules.some((r) => r.code === "duplicate"));
});

test("T2: underpaid goes to review", () => {
  const result = matchEvidence(intent, evidence({ amountMinor: 100000 }), NOW);
  assert.equal(result.tier, "T2");
  assert.ok(result.rules.some((r) => r.code === "amount_underpaid"));
});

test("T2: exact amount without the short code needs review", () => {
  const result = matchEvidence(intent, evidence({ concept: undefined }), NOW);
  assert.equal(result.tier, "T2");
});

test("T2: exact amount and code without destination needs review", () => {
  const result = matchEvidence(intent, evidence({ destinationAccount: undefined }), NOW);
  assert.equal(result.tier, "T2");
});

test("T2: payment right after expiry needs review", () => {
  const result = matchEvidence(intent, evidence(), NOW + HOUR + 1000);
  assert.equal(result.tier, "T2");
  assert.ok(result.rules.some((r) => r.code === "late_payment"));
});

test("T3: payment more than 24h after expiry is rejected", () => {
  const result = matchEvidence(intent, evidence(), NOW + 2 * HOUR + 24 * HOUR);
  assert.equal(result.tier, "T3");
  assert.ok(result.rules.some((r) => r.code === "out_of_window"));
});

test("T2: weak source (statement) cannot auto-confirm", () => {
  const result = matchEvidence(intent, evidence({ source: "statement" }), NOW);
  assert.equal(result.tier, "T2");
});

test("T3: bank mismatch is rejected", () => {
  const result = matchEvidence(intent, evidence({ bankCode: "0134" }), NOW);
  assert.equal(result.tier, "T3");
  assert.ok(result.rules.some((r) => r.code === "bank_mismatch"));
});
