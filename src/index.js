import { tick, classifyReply, extractInvoice, decide, LADDER } from "./agent.js";
import { lateCharges, PROFILES } from "./law.js";
import { page } from "./page.js";

// ---------- storage (KV, one key per invoice; workspace-scoped) ----------
function store(env, ws) {
  // One document per workspace: KV list() is eventually consistent, a single key is not.
  const key = `ws:${ws}:invoices`;
  const all = async () => (await env.KV.get(key, "json")) || {};
  return {
    async list() {
      return Object.values(await all()).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    },
    get: async (id) => (await all())[id] || null,
    async put(inv) { const a = await all(); a[inv.id] = inv; await env.KV.put(key, JSON.stringify(a)); },
    async putMany(invs) { const a = await all(); for (const i of invs) a[i.id] = i; await env.KV.put(key, JSON.stringify(a)); },
    async del(id) { const a = await all(); delete a[id]; await env.KV.put(key, JSON.stringify(a)); },
    seeded: async () => !!(await env.KV.get(`ws:${ws}:seeded`)),
    markSeeded: () => env.KV.put(`ws:${ws}:seeded`, "1"),
    async outbox(inv, sent) {
      const key = `ws:${ws}:outbox`;
      const box = (await env.KV.get(key, "json")) || [];
      box.unshift({ invoice: inv.number, client: inv.client, ...sent });
      await env.KV.put(key, JSON.stringify(box.slice(0, 200)));
    },
    getOutbox: async () => (await env.KV.get(`ws:${ws}:outbox`, "json")) || [],
    async clear() {
      await Promise.all([key, `ws:${ws}:outbox`, `ws:${ws}:seeded`].map((x) => env.KV.delete(x)));
    },
  };
}

const json = (d, s = 200) => new Response(JSON.stringify(d, null, 2), { status: s, headers: { "content-type": "application/json" } });
const id = () => crypto.randomUUID().slice(0, 8);
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

// "Now" can be shifted for the demo (fast-forward the clock to watch the ladder).
function clock(url) {
  const off = Number(url.searchParams.get("offset") || 0);
  return new Date(Date.now() + off * 86400000);
}

function seed() {
  const me = "Alex Novak";
  return [
    { number: "2026-11-004", client: "Brightline Studio s.r.o.", contactName: "Petra", clientEmail: "petra@brightline.example", amount: 15737.5, currency: "CZK", jurisdiction: "CZ", issueDate: day(-20), dueDate: day(-12) },
    { number: "2026-11-007", client: "Nordwind GmbH", contactName: "Jonas", clientEmail: "ap@nordwind.example", amount: 2400, currency: "EUR", jurisdiction: "EU", issueDate: day(-10), dueDate: day(-4) },
    { number: "2026-11-009", client: "Kestrel Labs Inc.", contactName: "Dana", clientEmail: "dana@kestrel.example", amount: 3200, currency: "USD", jurisdiction: "CONTRACT", rateOverride: 18, issueDate: day(-5), dueDate: day(2) },
    { number: "2026-10-002", client: "Old Town Café", contactName: "Marek", clientEmail: "marek@oldtown.example", amount: 8000, currency: "CZK", jurisdiction: "CZ", issueDate: day(-40), dueDate: day(-25) },
  ].map((x) => ({ id: id(), sender: me, status: "open", history: [], paymentDetails: "Bank transfer, reference = invoice number", ...x }));
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const ws = (url.searchParams.get("ws") || "demo").replace(/[^a-z0-9-]/gi, "").slice(0, 32) || "demo";
    const s = store(env, ws);
    const now = clock(url);
    const p = url.pathname;

    if (p === "/" && req.method === "GET") return new Response(page(), { headers: { "content-type": "text/html; charset=utf-8" } });

    if (p === "/api/state") {
      let invs = await s.list();
      if (!invs.length && ws === "demo" && !(await s.seeded())) { await s.putMany(seed()); await s.markSeeded(); invs = await s.list(); }
      return json({
        now: now.toISOString(), ladder: LADDER, profiles: PROFILES,
        invoices: invs.map((i) => ({ ...i, charges: lateCharges(i, now), next: decide(i, now) })),
        outbox: (await s.getOutbox()).slice(0, 30),
      });
    }

    if (p === "/api/tick" && req.method === "POST") return json({ report: await tick(env, s, now) });

    if (p === "/api/reset" && req.method === "POST") { await s.clear(); return json({ ok: true }); }

    if (p === "/api/extract" && req.method === "POST") {
      const { text } = await req.json();
      try { return json(await extractInvoice(env, text || "")); } catch (e) { return json({ error: "Could not read that invoice." }, 422); }
    }

    if (p === "/api/invoices" && req.method === "POST") {
      const b = await req.json();
      if (!b.number || !b.amount || !b.dueDate) return json({ error: "number, amount and dueDate are required" }, 400);
      const inv = { id: id(), status: "open", history: [], jurisdiction: "CONTRACT", currency: "USD", ...b, amount: Number(b.amount) };
      await s.put(inv);
      return json(inv, 201);
    }

    const m = p.match(/^\/api\/invoices\/([a-z0-9-]+)\/(paid|reply|delete)$/);
    if (m && req.method === "POST") {
      const inv = await s.get(m[1]);
      if (!inv) return json({ error: "not found" }, 404);
      if (m[2] === "delete") { await s.del(inv.id); return json({ ok: true }); }
      if (m[2] === "paid") {
        // Same path a bank feed / Stripe webhook would hit.
        inv.status = "paid";
        inv.history.push({ at: now.toISOString(), type: "payment", why: "Payment received. Chasing stopped." });
      } else {
        const { text } = await req.json();
        const c = await classifyReply(env, inv, text || "", now);
        inv.history.push({ at: now.toISOString(), type: "reply", text, intent: c.intent, why: c.summary });
        if (c.intent === "paid") inv.status = "verify";
        if (c.intent === "dispute") inv.status = "disputed";
        if (c.intent === "promise" && c.promiseDate) inv.promiseUntil = c.promiseDate;
      }
      await s.put(inv);
      return json(inv);
    }

    // Payment webhook: POST /api/webhook/payment {"ws":"...","reference":"2026-11-004"}
    if (p === "/api/webhook/payment" && req.method === "POST") {
      const b = await req.json();
      const inv = (await store(env, b.ws || ws).list()).find((i) => i.number === b.reference);
      if (!inv) return json({ matched: false }, 404);
      inv.status = "paid";
      inv.history.push({ at: new Date().toISOString(), type: "payment", why: `Bank feed matched reference ${b.reference}.` });
      await store(env, b.ws || ws).put(inv);
      return json({ matched: true, invoice: inv.number });
    }

    return json({ error: "not found" }, 404);
  },

  // The agent runs on its own every hour across every workspace.
  async scheduled(event, env, ctx) {
    const keys = await env.KV.list({ prefix: "ws:" });
    const wss = [...new Set(keys.keys.map((k) => k.name.split(":")[1]))].filter((w) => w !== "demo");
    for (const ws of wss) ctx.waitUntil(tick(env, store(env, ws)));
  },
};
