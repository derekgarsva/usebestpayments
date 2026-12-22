import type { Evidence, MatchResult, PaymentIntent } from "./domain.js";

/**
 * Pure matching rules for one piece of evidence against one open intent.
 * The caller is responsible for picking candidates and for duplicate checks
 * across already-matched evidence.
 *
 * T1: everything that can be checked matches on a trusted source.
 * T2: plausible but incomplete or ambiguous - needs a human.
 * T3: incompatible - reject.
 */
export function matchEvidence(
  intent: PaymentIntent,
  evidence: Evidence,
  now: number,
  alreadyMatched = false,
): MatchResult {
  const rules: MatchResult["rules"] = [];
  const reasons: string[] = [];
  let score = 0;

  const reject = (code: string, reason: string): MatchResult => {
    rules.push({ code });
    reasons.push(reason);
    return { tier: "T3", score: 0, rules, reasons };
  };

  const review = (code: string, reason: string): MatchResult => {
    rules.push({ code });
    reasons.push(reason);
    return { tier: "T2", score, rules, reasons };
  };

  if (evidence.storeId !== intent.storeId) {
    return reject("store_mismatch", "La evidencia pertenece a otra tienda.");
  }
  if (alreadyMatched) {
    return reject("duplicate", "La evidencia ya fue utilizada en otro pago.");
  }
  if (evidence.direction === "out") {
    return reject("outgoing", "Es un pago saliente, no un cobro.");
  }
  if (evidence.direction === "unknown") {
    rules.push({ code: "direction_unknown" });
    reasons.push("No se pudo determinar si el pago es entrante.");
    score -= 20;
  }
  if (
    evidence.destinationAccount &&
    intent.accountNumber &&
    normalizeAccount(evidence.destinationAccount) !== normalizeAccount(intent.accountNumber)
  ) {
    return reject("destination_mismatch", "La cuenta destino no es la de la intención.");
  }
  if (!evidence.destinationAccount) {
    rules.push({ code: "destination_missing" });
    reasons.push("La notificación no trae cuenta destino.");
    score -= 10;
  } else {
    rules.push({ code: "destination_ok" });
    score += 25;
  }

  if (intent.bankCode && evidence.bankCode) {
    if (intent.bankCode !== evidence.bankCode) {
      return reject("bank_mismatch", "El banco de la evidencia no es el de la intención.");
    }
    rules.push({ code: "bank_ok" });
    score += 10;
  }

  const codePresent = conceptContainsCode(evidence.concept, intent.shortCode);
  if (codePresent) {
    rules.push({ code: "short_code_ok" });
    score += 40;
  } else {
    rules.push({ code: "short_code_missing" });
    reasons.push("La evidencia no trae el código del pedido.");
    score -= 15;
  }

  if (evidence.amountMinor === undefined) {
    return review("amount_missing", "La notificación no trae monto.");
  }
  if (evidence.amountMinor === intent.amountMinor) {
    rules.push({ code: "amount_exact" });
    score += 40;
  } else if (evidence.amountMinor < intent.amountMinor) {
    return review("amount_underpaid", "El monto recibido es menor al esperado.");
  } else {
    return review("amount_overpaid", "El monto recibido es mayor al esperado.");
  }

  if (evidence.currency && evidence.currency !== intent.currency) {
    return review("currency_mismatch", "La moneda no coincide con la intención.");
  }

  if (now > intent.expiresAt) {
    const lateByMs = now - intent.expiresAt;
    if (lateByMs > 24 * 60 * 60 * 1000) {
      return reject("out_of_window", "El pago llegó más de 24 horas después de expirar.");
    }
    return review("late_payment", "El pago llegó después de la expiración de la intención.");
  }
  rules.push({ code: "within_window" });

  const trustedSource = evidence.source === "bank_connector" || evidence.source === "android" || evidence.source === "ios_shortcut";
  if (!trustedSource) {
    rules.push({ code: "weak_source" });
    reasons.push("Fuente de evidencia débil (extracto).");
    score -= 15;
  }

  const solid =
    codePresent &&
    evidence.amountMinor === intent.amountMinor &&
    Boolean(evidence.destinationAccount) &&
    evidence.direction === "in" &&
    trustedSource;

  if (solid) {
    rules.push({ code: "t1_auto" });
    reasons.push("Todas las señales coinciden.");
    return { tier: "T1", score, rules, reasons };
  }
  return review("needs_review", "Coincidencia parcial; requiere revisión.");
}

function normalizeAccount(value: string): string {
  return value.replace(/[^0-9]/g, "");
}

function conceptContainsCode(concept: string | undefined, shortCode: string): boolean {
  if (!concept) return false;
  const normalize = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return normalize(concept).includes(normalize(shortCode));
}
