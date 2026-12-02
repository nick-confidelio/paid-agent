// Late-payment rules per jurisdiction. All amounts are what the debtor owes
// on top of the invoice once it is past due. Rates are annual percentages.
// Rates change; every profile exposes `rateNote` and the user can override.

export const PROFILES = {
  CZ: {
    label: "Czech Republic (B2B)",
    currency: "CZK",
    // Civil Code s.1970 + Government Regulation 351/2013: ČNB 2W repo rate + 8 pp.
    baseRate: 3.75,
    margin: 8,
    flatFee: 1200,
    rateNote: "ČNB repo rate valid on the first day of the half-year + 8 pp (NV 351/2013).",
    feeNote: "Flat 1,200 Kč collection cost per overdue invoice (NV 351/2013 s.3).",
  },
  EU: {
    label: "EU (Late Payment Directive)",
    currency: "EUR",
    // Directive 2011/7/EU: ECB main refinancing rate + 8 pp, EUR 40 fixed compensation.
    baseRate: 2.15,
    margin: 8,
    flatFee: 40,
    rateNote: "ECB reference rate + 8 pp (Directive 2011/7/EU art. 2).",
    feeNote: "Fixed EUR 40 compensation per invoice (Directive 2011/7/EU art. 6).",
  },
  CONTRACT: {
    label: "Contract terms",
    currency: "USD",
    baseRate: 0,
    margin: 18,
    flatFee: 0,
    rateNote: "Rate taken from the invoice or contract terms.",
    feeNote: "No statutory flat fee; only what the contract says.",
  },
};

export function daysBetween(a, b) {
  const MS = 86400000;
  const d = (x) => Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate());
  return Math.round((d(b) - d(a)) / MS);
}

// Simple (non-compounding) statutory interest, which is how both CZ and EU rules work.
export function lateCharges(inv, now = new Date()) {
  const p = PROFILES[inv.jurisdiction] || PROFILES.CONTRACT;
  const rate = inv.rateOverride ?? p.baseRate + p.margin;
  const overdue = Math.max(0, daysBetween(new Date(inv.dueDate), now));
  const interest = overdue > 0 ? round2((inv.amount * (rate / 100) * overdue) / 365) : 0;
  const fee = overdue > 0 ? p.flatFee : 0;
  return {
    overdueDays: overdue,
    annualRate: rate,
    interest,
    flatFee: fee,
    totalOwed: round2(inv.amount + interest + fee),
    currency: inv.currency || p.currency,
    rateNote: p.rateNote,
    feeNote: p.feeNote,
  };
}

const round2 = (n) => Math.round(n * 100) / 100;
