export const page = () => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Paid: the agent that chases your invoices</title>
<style>
:root{--bg:#f5f4ef;--card:#fff;--ink:#16181d;--mute:#666b73;--line:#e3e2dc;--acc:#0b6b4f;--warn:#b54708;--bad:#b42318;--ok:#067647}
@media (prefers-color-scheme:dark){:root{--bg:#121417;--card:#1b1e23;--ink:#eceef1;--mute:#9aa1aa;--line:#2b2f36;--acc:#3ccf9a;--warn:#f79009;--bad:#f97066;--ok:#47cd89}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif}
.wrap{max-width:1100px;margin:0 auto;padding:24px 16px 80px}
header{display:flex;flex-wrap:wrap;gap:12px;align-items:end;justify-content:space-between;margin-bottom:18px}
h1{margin:0;font-size:30px;letter-spacing:-.02em}h1 b{color:var(--acc)}.sub{color:var(--mute);margin:2px 0 0}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
button{font:inherit;border:1px solid var(--line);background:var(--card);color:var(--ink);padding:7px 12px;border-radius:8px;cursor:pointer}
button.pri{background:var(--acc);border-color:var(--acc);color:#fff}button:disabled{opacity:.5}
.clock{font-variant-numeric:tabular-nums;color:var(--mute);font-size:13px}
.grid{display:grid;grid-template-columns:2fr 1fr;gap:16px}@media(max-width:860px){.grid{grid-template-columns:1fr}}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px}
.card h2{margin:0 0 10px;font-size:15px;text-transform:uppercase;letter-spacing:.06em;color:var(--mute)}
.inv{border-top:1px solid var(--line);padding:12px 0}.inv:first-of-type{border-top:0}
.row{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
.cl{font-weight:600}.num{color:var(--mute);font-size:13px}
.pill{font-size:12px;padding:2px 8px;border-radius:99px;border:1px solid currentColor;white-space:nowrap}
.open{color:var(--mute)}.overdue{color:var(--warn)}.paid{color:var(--ok)}.disputed,.verify{color:var(--bad)}
.money{font-variant-numeric:tabular-nums;text-align:right}.money small{display:block;color:var(--mute)}
.next{font-size:13px;color:var(--mute);margin-top:4px}
details{margin-top:6px}summary{cursor:pointer;color:var(--acc);font-size:13px}
.tl{list-style:none;margin:8px 0;padding:0 0 0 12px;border-left:2px solid var(--line);font-size:13px}
.tl li{margin:6px 0}.tl .t{color:var(--mute)}.tl pre{white-space:pre-wrap;background:var(--bg);padding:8px;border-radius:8px;margin:4px 0;font:13px/1.45 inherit}
textarea,input,select{font:inherit;width:100%;padding:8px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink)}
.acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.mail{border-top:1px solid var(--line);padding:8px 0;font-size:13px}.mail b{display:block}
.how{font-size:13px;color:var(--mute)}.how ol{padding-left:18px;margin:6px 0}
.toast{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);background:var(--ink);color:var(--bg);padding:8px 14px;border-radius:8px;font-size:14px;display:none}
.f2{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:6px}
</style></head><body><div class="wrap">
<header><div><h1>Paid<b>.</b></h1><p class="sub">An autonomous agent that chases late invoices, applies the late-payment law, and stops the moment you're paid.</p></div>
<div class="bar"><span class="clock" id="clock"></span>
<button onclick="shift(1)">+1 day</button><button onclick="shift(7)">+1 week</button><button onclick="shift(-off)">Today</button>
<button class="pri" id="run" onclick="run()">Run agent now</button><button onclick="resetDemo()" title="Restore the demo invoices">Reset demo</button></div></header>
<div class="grid"><div class="card"><h2>Invoices</h2><div id="list">Loading…</div></div>
<div><div class="card"><h2>Add an invoice</h2><textarea id="paste" rows="5" placeholder="Paste invoice text, or an email with the invoice details. The agent reads it."></textarea>
<div class="acts"><button onclick="extract()">Read invoice</button></div><div id="form"></div></div>
<div class="card" style="margin-top:16px"><h2>Outbox</h2><div id="outbox" class="how">Nothing sent yet.</div></div>
<div class="card how" style="margin-top:16px"><h2>How it works</h2><ol>
<li><b>Decide</b>: a rule engine picks the next step on the escalation ladder (heads-up, due today, +3, +10, +21 days). One step per run, never repeats.</li>
<li><b>Calculate</b>: statutory late interest and flat fees for the debtor's jurisdiction (Czech NV 351/2013, EU Directive 2011/7/EU, or your contract).</li>
<li><b>Write</b>: Llama 3.3 70B on Workers AI drafts the email in the right tone, from verified numbers only.</li>
<li><b>Listen</b>: paste a client's reply and the agent classifies it. A promise pauses chasing until that date, a dispute hands it to you, a payment stops everything.</li>
<li>Runs every hour on its own (Cloudflare cron). Demo mode keeps emails in the outbox.</li></ol></div></div></div></div>
<div class="toast" id="toast"></div>
<script>
let off=0,S=null;const q=new URLSearchParams(location.search);const ws=q.get('ws')||'demo';
const api=(p,o={})=>fetch(p+(p.includes('?')?'&':'?')+'ws='+ws+'&offset='+off,o).then(r=>r.json());
const post=(p,b)=>api(p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b||{})});
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const fmt=(n,c)=>Number(n).toLocaleString('en-US',{maximumFractionDigits:2})+' '+c;
function toast(t){const e=document.getElementById('toast');e.textContent=t;e.style.display='block';setTimeout(()=>e.style.display='none',2600)}
async function load(){S=await api('/api/state');render()}
function render(){document.getElementById('clock').textContent='Agent clock: '+S.now.slice(0,10)+(off?' (+'+off+'d)':'');
document.getElementById('list').innerHTML=S.invoices.map(i=>{const c=i.charges;return '<div class="inv"><div class="row"><div><div class="cl">'+esc(i.client)+'</div><div class="num">#'+esc(i.number)+' · due '+i.dueDate.slice(0,10)+' · '+esc((S.profiles[i.jurisdiction]||{}).label||i.jurisdiction)+'</div></div>'+
'<div class="money">'+fmt(c.totalOwed,c.currency)+(c.overdueDays>0&&i.status!=='paid'?'<small>'+fmt(i.amount,c.currency)+' + '+fmt(c.interest+c.flatFee,c.currency)+' late charges · '+c.overdueDays+'d late</small>':'')+'</div></div>'+
'<div class="row" style="margin-top:4px"><span class="pill '+i.status+'">'+i.status+'</span><span class="next">'+esc(i.next.action==='send'?'Next run: send "'+i.next.stage+'"':i.next.why)+'</span></div>'+
'<details><summary>Timeline ('+i.history.filter(h=>h.type!=='decision').length+')</summary><ul class="tl">'+i.history.filter(h=>h.type!=='decision'||h.action==='send').map(h=>'<li><span class="t">'+h.at.slice(0,10)+' · '+h.type+(h.stage?' · '+h.stage:'')+(h.intent?' · '+h.intent:'')+'</span><br>'+esc(h.why||h.subject||'')+(h.body?'<pre>'+esc(h.body)+'</pre>':'')+(h.text?'<pre>'+esc(h.text)+'</pre>':'')+'</li>').join('')+'</ul>'+
(i.status!=='paid'?'<div class="acts"><button onclick="paid(\\''+i.id+'\\')">Payment received</button><button onclick="reply(\\''+i.id+'\\')">Paste client reply</button></div>':'')+'</details></div>'}).join('')||'No invoices yet.';
document.getElementById('outbox').innerHTML=S.outbox.length?S.outbox.map(m=>'<div class="mail"><b>'+esc(m.subject)+'</b>To '+esc(m.to)+' · '+m.at.slice(0,10)+' · '+esc(m.stage)+'</div>').join(''):'Nothing sent yet.'}
async function run(){const b=document.getElementById('run');b.disabled=true;b.textContent='Agent working…';const r=await post('/api/tick');b.disabled=false;b.textContent='Run agent now';const n=r.report.filter(x=>x.action==='send').length;toast(n?n+' reminder(s) sent':'Nothing due right now');load()}
function shift(d){off+=d;load()}
async function resetDemo(){off=0;await post('/api/reset');setTimeout(load,1500);toast('Demo restored')}
async function paid(id){await post('/api/invoices/'+id+'/paid');toast('Marked paid. Chasing stopped.');load()}
async function reply(id){const t=prompt('Paste what the client wrote back:');if(!t)return;const r=await post('/api/invoices/'+id+'/reply',{text:t});const h=r.history[r.history.length-1];toast('Read as: '+h.intent);load()}
async function extract(){const t=document.getElementById('paste').value.trim();if(!t)return;document.getElementById('form').innerHTML='<p class="how">Reading…</p>';const x=await post('/api/extract',{text:t});if(x.error){document.getElementById('form').innerHTML='<p class="how">'+esc(x.error)+'</p>';return}
const f=['number','client','contactName','clientEmail','amount','currency','dueDate','jurisdiction'];document.getElementById('form').innerHTML='<div class="f2">'+f.map(k=>'<label class="how">'+k+'<input id="f_'+k+'" value="'+esc(x[k]??'')+'"></label>').join('')+'</div><div class="acts"><button class="pri" onclick="save()">Start chasing</button></div>'}
async function save(){const b={};['number','client','contactName','clientEmail','amount','currency','dueDate','jurisdiction'].forEach(k=>b[k]=document.getElementById('f_'+k).value);b.sender='You';const r=await post('/api/invoices',b);if(r.error)return toast(r.error);document.getElementById('form').innerHTML='';document.getElementById('paste').value='';toast('Added. The agent has it.');load()}
load();
</script></body></html>`;
