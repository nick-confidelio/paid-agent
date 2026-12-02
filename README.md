# Paid

An autonomous agent that chases late invoices for freelancers, applies the late-payment law of the debtor's jurisdiction, reads client replies, and stops the moment the money lands.

Live: https://paid-agent.lively-frost-fa7e.workers.dev

## Why
Freelancers lose money and hours chasing invoices. Most never charge the late interest and fixed fees the law already gives them, because working them out and writing a firm-but-polite email is awkward. Paid does the whole loop on its own.

## How it works

```
 cron (hourly) / "Run agent"
        │
        ▼
 ┌───────────────┐   per invoice   ┌──────────────┐   ┌───────────────────────┐
 │  tick()       │ ──────────────▶ │  decide()    │──▶│ lateCharges()          │
 │  loop over    │                 │  rule engine │   │ CZ NV 351/2013,        │
 │  workspace    │                 │  ladder      │   │ EU Dir. 2011/7/EU,     │
 └───────────────┘                 └──────┬───────┘   │ or contract rate       │
                                          │ send       └───────────┬───────────┘
                                          ▼                        │ verified numbers
                                   ┌──────────────┐◀───────────────┘
                                   │  draft()     │  Llama 3.3 70B (Workers AI), JSON output,
                                   │              │  template fallback if the model fails
                                   └──────┬───────┘
                                          ▼
                                   outbox + timeline (KV)

 client reply ──▶ classifyReply() ──▶ promise → pause until date
                                      dispute → hand to human
                                      paid    → verify
 bank feed / Stripe ──▶ POST /api/webhook/payment ──▶ status = paid, chasing stops
 pasted invoice ──▶ extractInvoice() ──▶ structured fields + jurisdiction
```

- **Decide is deterministic.** The LLM never chooses whether to send. A rule engine walks the escalation ladder (heads-up at -3 days, due today, +3, +10, +21), sends at most one step per run, never repeats a step and never steps back down.
- **Numbers never come from the model.** Interest and fees are computed in `law.js` and passed in as facts; the prompt forbids inventing numbers.
- **Failure handling.** Model output is parsed defensively; any failure falls back to a deterministic template so a run never stalls.
- **Autonomous.** Cloudflare cron runs the agent hourly for every workspace. The public demo workspace only runs on demand so visitors can watch it step by step, and a fast-forward clock shows the whole ladder in a minute.

## Stack
Cloudflare Workers, Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`), Workers KV, Cron Triggers. No framework, no build step.

## API
| Method | Path | |
|---|---|---|
| GET | `/api/state?ws=&offset=` | invoices, late charges, next action, outbox |
| POST | `/api/tick` | run the agent now |
| POST | `/api/invoices` | add an invoice |
| POST | `/api/extract` | invoice text → fields |
| POST | `/api/invoices/:id/reply` | classify a client reply |
| POST | `/api/invoices/:id/paid` | mark paid |
| POST | `/api/webhook/payment` | bank feed match by reference |

## Run it
```
npm i
npx wrangler kv namespace create PAID_KV   # put the id in wrangler.jsonc
npx wrangler deploy
```

## Limits and next steps
- Demo mode keeps emails in the outbox; production would send through an email provider from the user's own domain.
- Statutory rates are configurable defaults (ČNB repo 3.75%, ECB 2.15%) and change twice a year.
- Next: Gmail/IMAP reply ingestion, bank feed (Plaid / GoCardless) for the payment webhook, more jurisdictions (UK Late Payment Act, US state statutes).

## Disclosure
All application code, prompts and agent logic were written during the Zyrelyx sprint (1 to 7 Dec 2026). Third-party components: Cloudflare Workers runtime and Wrangler CLI, Meta Llama 3.3 70B via Workers AI, Playwright (demo recording only). Built with AI coding assistance.

License: MIT
