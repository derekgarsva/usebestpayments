/** Domain types for the UBP reconciliation engine. Mirrors db/001_init.sql. */

export type Currency = string;

export type IntentStatus =
  | "pending"
  | "matched"
  | "confirmed"
  | "review"
  | "rejected"
  | "expired";

export type EvidenceSource =
  | "android"
  | "ios_shortcut"
  | "bank_connector"
  | "statement";

export type Direction = "in" | "out" | "unknown";

export type Tier = "T1" | "T2" | "T3";

export type PaymentIntent = {
  id: string;
  storeId: string;
  accountId: string;
  shortCode: string;
  amountMinor: number;
  currency: Currency;
  bankCode?: string;
  accountNumber?: string;
  expiresAt: number; // epoch ms
  status: IntentStatus;
};

export type Evidence = {
  id: string;
  storeId: string;
  source: EvidenceSource;
  bankCode?: string;
  direction: Direction;
  amountMinor?: number;
  currency?: Currency;
  reference?: string;
  concept?: string;
  destinationAccount?: string;
  capturedAt: number; // epoch ms
  parserVersion?: string;
};

export type MatchRule = {
  code: string;
  detail?: string;
};

export type MatchResult = {
  tier: Tier;
  score: number;
  rules: MatchRule[];
  reasons: string[];
};
