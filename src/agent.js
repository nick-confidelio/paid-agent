import { lateCharges, daysBetween } from "./law.js";

const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

function parseJSON(r) {
  let v = r?.response ?? r?.choices?.[0]?.message?.content ?? "";
  if (typeof v === "object" && v) return v;
  v = String(v).trim().replace(/^```(?:json)?/i, "").replace(/```$/, "");
  const a = v.indexOf("{"), b = v.lastIndexOf("}");
  return JSON.parse(v.slice(a, b + 1).replace(/[\u0000-\u001f]+/g, (m) => (m.includes("\n") ? "\\n" : " ")));
}


// Escalation ladder. `at` = days relative to the due date.
export const LADDER = [
  { stage: "heads_up", at: -3, tone: "friendly heads-up that the invoice is due in a few days" },
  { stage: "due_today", at: 0, tone: "short, polite note that the invoice is due today" },
  { stage: "gentle", at: 3, tone: "polite reminder that the invoice is a few days overdue" },
  { stage: "firm", at: 10, tone: "firm reminder that states the statutory late interest and flat collection fee now owed" },
  { stage: "final", at: 21, tone: "final notice before formal action: states the full amount owed and a 7-day deadline, calm and professional" },
];

// ---------- decide (deterministic, auditable) ----------
export function decide(inv, now = new Date()) {
  if (inv.status === "paid") return { action: "none", why: "Invoice is paid." };
  if (inv.status === "disputed") return { action: "none", why: "Client disputed it. Waiting for you to review." };
  if (inv.promiseUntil && new Date(inv.promiseUntil) >= now)
    return { action: "none", why: `Client promised payment by ${inv.promiseUntil.slice(0, 10)}. Holding until then.` };

  const rel = daysBetween(new Date(inv.dueDate), now);
  // A later stage supersedes earlier ones: never step back down the ladder.
  const sentIdx = Math.max(-1, ...(inv.history || []).filter((h) => h.type === "sent").map((h) => LADDER.findIndex((s) => s.stage === h.stage)));
  const done = new Set(LADDER.slice(0, sentIdx + 1).map((s) => s.stage));
  const due = LADDER.filter((s) => rel >= s.at && !done.has(s.stage));
  if (!due.length) {
    const next = LADDER.find((s) => !done.has(s.stage));
    return { action: "none", why: next ? `Next step "${next.stage}" in ${next.at - rel} day(s).` : "Ladder finished. Escalate manually." };
  }
  // Only send the most advanced pending step; never send two in one run.
  const step = due[due.length - 1];
  return { action: "send", stage: step.stage, tone: step.tone, why: `${rel >= 0 ? rel + " day(s) past due" : -rel + " day(s) before due"}; stage "${step.stage}" not yet sent.` };
}

// ---------- draft (LLM) ----------
export async function draft(env, inv, step, now = new Date()) {
  const c = lateCharges(inv, now);
  const facts = {
    from: inv.sender || "the freelancer",
    client: inv.client,
    clientContact: inv.contactName || "",
    invoice: inv.number,
    amount: `${inv.amount} ${c.currency}`,
    dueDate: inv.dueDate.slice(0, 10),
    overdueDays: c.overdueDays,
    lateInterest: c.overdueDays > 0 ? `${c.interest} ${c.currency} at ${c.annualRate}% p.a. (${c.rateNote})` : "none yet",
    flatFee: c.flatFee ? `${c.flatFee} ${c.currency} (${c.feeNote})` : "none",
    totalOwed: `${c.totalOwed} ${c.currency}`,
    paymentDetails: inv.paymentDetails || "as stated on the invoice",
    lateInterestShort: `${c.interest} ${c.currency} (${c.annualRate}% a year)`,
    flatFeeShort: `${c.flatFee} ${c.currency}`,
  };
  const includeCharges = step.stage === "firm" || step.stage === "final";
  const sys = `You write payment reminder emails for a freelancer. Plain, human, short (under 120 words). No em dashes. No threats beyond what the facts state. Never invent numbers; use only the facts given. Format the body as an email: greeting on its own line, a blank line, the message, a blank line, then "Thanks," and the sender's name on separate lines (use \\n for line breaks). Output JSON only: {"subject": "...", "body": "..."}.`;
  const user = `Tone: ${step.tone}.\n${includeCharges ? "Include the late interest, flat fee and total owed." : "Do not mention interest or fees."}\nFacts: ${JSON.stringify(facts)}`;
  try {
    const r = await env.AI.run(MODEL, { messages: [{ role: "system", content: sys }, { role: "user", content: user }], max_tokens: 400 });
    const j = parseJSON(r);
    if (j.subject && j.body) return { subject: String(j.subject).trim(), body: String(j.body).split("\n").map((l) => l.trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim(), charges: c, model: MODEL };
  } catch (e) { console.log("draft fallback", String(e)); }
  // Deterministic fallback so the agent never stalls on a model hiccup.
  return { ...template(facts, step.stage, includeCharges), charges: c, model: "template" };
}

function template(f, stage, charges) {
  const hi = f.clientContact ? `Hi ${f.clientContact},` : "Hi,";
  const base = `invoice ${f.invoice} for ${f.amount}, due ${f.dueDate}`;
  const Base = base[0].toUpperCase() + base.slice(1);
  const lines = {
    heads_up: `Just a heads-up that ${base}, is coming up. Payment details: ${f.paymentDetails}.`,
    due_today: `A quick note that ${base}, is due today.`,
    gentle: `I haven't seen payment yet for ${base}. Could you check on it?`,
    firm: `${Base}, is now ${f.overdueDays} days overdue. Under the applicable rules it now carries late interest of ${f.lateInterestShort} and a flat collection fee of ${f.flatFeeShort}. Total owed: ${f.totalOwed}.`,
    final: `${Base}, is ${f.overdueDays} days overdue. The total now owed is ${f.totalOwed}. Please pay within 7 days, after which I will pursue it formally.`,
  };
  return { subject: `Invoice ${f.invoice}${stage === "final" ? ": final notice" : ""}`, body: `${hi}\n\n${lines[stage]}\n\nThanks,\n${f.from}` };
}

// ---------- read client replies (LLM classifier) ----------
export async function classifyReply(env, inv, text, now = new Date()) {
  const sys = `Classify a client's reply to a payment reminder. Output JSON only: {"intent": "paid"|"promise"|"dispute"|"question"|"other", "promiseDate": "YYYY-MM-DD or null", "summary": "one sentence"}. Today is ${now.toISOString().slice(0, 10)}. Resolve relative dates like "Friday" to an absolute date.`;
  try {
    const r = await env.AI.run(MODEL, { messages: [{ role: "system", content: sys }, { role: "user", content: `Invoice ${inv.number} for ${inv.amount}. Reply:\n${text}` }], max_tokens: 200 });
    return parseJSON(r);
  } catch (e) {
    return { intent: "other", promiseDate: null, summary: "Could not classify; flagged for you." };
  }
}

// ---------- extract an invoice from pasted text (LLM) ----------
export async function extractInvoice(env, text) {
  const sys = `Extract invoice fields from text. Output JSON only: {"number": "", "client": "", "contactName": "", "clientEmail": "", "amount": 0, "currency": "CZK|EUR|USD", "issueDate": "YYYY-MM-DD", "dueDate": "YYYY-MM-DD", "jurisdiction": "CZ|EU|CONTRACT", "paymentDetails": ""}. Use CZ for Czech businesses (IČO, Kč), EU for other EU, CONTRACT otherwise. Leave unknown strings empty.`;
  const r = await env.AI.run(MODEL, { messages: [{ role: "system", content: sys }, { role: "user", content: text.slice(0, 6000) }], max_tokens: 400 });
  return parseJSON(r);
}

// ---------- one agent tick over every invoice ----------
export async function tick(env, store, now = new Date()) {
  const invoices = await store.list();
  const report = [];
  for (const inv of invoices) {
    const d = decide(inv, now);
    const entry = { at: now.toISOString(), type: "decision", action: d.action, why: d.why };
    inv.history = [...(inv.history || []), entry];
    if (d.action === "send") {
      const mail = await draft(env, inv, d, now);
      const sent = { at: now.toISOString(), type: "sent", stage: d.stage, to: inv.clientEmail, subject: mail.subject, body: mail.body, model: mail.model, owed: mail.charges.totalOwed };
      inv.history.push(sent);
      inv.status = mail.charges.overdueDays > 0 ? "overdue" : "open";
      await store.outbox(inv, sent);
    }
    await store.put(inv);
    report.push({ invoice: inv.number, client: inv.client, ...d });
  }
  return report;
}
