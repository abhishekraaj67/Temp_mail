// Temp Mail Agent — site + archive
// Inbox GuerrillaMail se banta hai, par har mail hamare KV archive me
// copy ho jata hai, isliye mail gayab nahi hota.
const GM = "https://api.guerrillamail.com/ajax.php";

async function gm(params) {
  const url = GM + "?" + new URLSearchParams(params).toString();
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  return r.json();
}
function rand(n) {
  const c = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  const buf = new Uint8Array(n);
  crypto.getRandomValues(buf);
  for (const b of buf) s += c[b % c.length];
  return s;
}
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status, headers: { "Content-Type": "application/json" }
  });
}
async function loadInbox(env, id) {
  const raw = await env.ARCHIVE.get("inbox:" + id);
  return raw ? JSON.parse(raw) : null;
}
async function saveInbox(env, id, inbox) {
  await env.ARCHIVE.put("inbox:" + id, JSON.stringify(inbox));
}
async function pollInbox(env, id, inbox) {
  try {
    const data = await gm({ f: "check_email", seq: 0, sid_token: inbox.sid });
    if (data.sid_token && data.sid_token !== inbox.sid) { inbox.sid = data.sid_token; changedSid = true; }
    const list = data.list || [];
    let changed = false; let changedSid = false;
    for (const m of list) {
      if (m.mail_from === "no-reply@guerrillamail.com") continue;
      const key = m.mail_from + "|" + m.mail_subject + "|" + m.mail_timestamp;
      const existing = inbox.mails.find(x => x.key === key);
      if (existing && existing.body) continue;
      let body = ""; let dbg = "";
      try {
        const full = await gm({ f: "fetch_email", email_id: m.mail_id, sid_token: inbox.sid });
        if (full.sid_token) inbox.sid = full.sid_token;
        dbg = "raw:" + (full.mail_body || "").length + " excerpt:" + (m.mail_excerpt || "").length;
        body = (full.mail_body || full.mail_excerpt || m.mail_excerpt || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      } catch (e) { dbg = "error:" + String(e).slice(0, 80); }
      if (existing) {
        existing.dbg = dbg; changed = true;
        if (body) existing.body = body.slice(0, 8000);
        continue;
      }
      inbox.mails.unshift({
        key, from: m.mail_from, subject: m.mail_subject || "(bina subject)",
        body: body.slice(0, 8000), dbg, at: Date.now()
      });
      changed = true;
    }
    if (changed || changedSid) await saveInbox(env, id, inbox);
  } catch (e) {}
  return inbox;
}

const PAGE = `<!DOCTYPE html>
<html lang="hi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Temp Mail Agent</title>
<style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,sans-serif;background:#0f1220;color:#eef1ff}
.wrap{max-width:640px;margin:0 auto;padding:18px}
h1{font-size:24px;margin:6px 0 2px}.sub{color:#9aa3c7;font-size:14px;margin-bottom:16px}
.card{background:#1a1f38;border:1px solid #2a3157;border-radius:14px;padding:16px;margin-bottom:14px}
button{background:#ffb020;color:#1a1200;border:0;border-radius:10px;padding:12px 16px;font-size:16px;font-weight:700;cursor:pointer}
button.ghost{background:#262d52;color:#eef1ff}
.addr{font-size:18px;font-weight:700;word-break:break-all;background:#0f1220;border:1px dashed #ffb020;border-radius:10px;padding:12px;margin:10px 0}
.row{display:flex;gap:10px;flex-wrap:wrap}
.mail{border-top:1px solid #2a3157;padding:12px 2px;cursor:pointer}
.mail b{display:block}.mail span{color:#9aa3c7;font-size:13px}
.otp{background:#12351f;border:1px solid #2e7d4f;color:#b8ffd2;border-radius:10px;padding:12px;font-size:20px;font-weight:800;text-align:center;margin:10px 0}
.body{white-space:pre-wrap;word-break:break-word;background:#0f1220;border-radius:10px;padding:12px;font-size:14px;line-height:1.5}
.note{color:#9aa3c7;font-size:13px;line-height:1.6}
</style></head><body><div class="wrap">
<h1>📧 Temp Mail Agent</h1>
<div class="sub">Apne app ki testing ke liye temp inbox. Mail archive me save rehta hai, gayab nahi hota.</div>
<div class="card">
<button id="newBtn">➕ Naya Inbox Banao</button>
<div id="addrBox" style="display:none">
<div class="addr" id="addr"></div>
<div class="row">
<button class="ghost" id="copyBtn">Copy Address</button>
<button class="ghost" id="refreshBtn">🔄 Inbox Check</button>
<button class="ghost" id="delBtn">🗑 Band Karo</button>
</div>
<div id="otpBox"></div>
</div>
</div>
<div class="card"><b>Inbox</b><div id="list"><p class="note">Pehle naya inbox banao.</p></div></div>
<div class="card" id="readCard" style="display:none"><b id="rSub"></b><p class="note" id="rFrom"></p><div class="body" id="rBody"></div></div>
<p class="note">Sach: address kuch samay baad naya mail lena band kar sakta hai, par jo mail aa gaya wo archive me hamesha rahega. Sirf apne app ki testing ke liye use karo.</p>
</div>
<script>
let cur = JSON.parse(localStorage.getItem("tm_inbox") || "null");
const $ = id => document.getElementById(id);
function showAddr(){ if(!cur) return; $("addrBox").style.display="block"; $("addr").textContent=cur.address; }
async function refresh(){
  if(!cur) return;
  $("list").innerHTML='<p class="note">Check kar raha hu...</p>';
  const r = await fetch("/api/inbox?id="+cur.id); const d = await r.json();
  if(!d.mails || !d.mails.length){ $("list").innerHTML='<p class="note">Abhi koi mail nahi aaya. Thodi der me phir check karo.</p>'; $("otpBox").innerHTML=""; return; }
  $("list").innerHTML = d.mails.map((m,i)=>'<div class="mail" data-i="'+i+'"><b>'+esc(m.subject)+'</b><span>'+esc(m.from)+' · '+new Date(m.at).toLocaleString("hi-IN")+'</span></div>').join("");
  document.querySelectorAll(".mail").forEach(el=>el.onclick=()=>{
    const m=d.mails[+el.dataset.i];
    $("readCard").style.display="block"; $("rSub").textContent=m.subject;
    $("rFrom").textContent=m.from; $("rBody").textContent=m.body||"(khali)";
    window.scrollTo({top:document.body.scrollHeight,behavior:"smooth"});
  });
  const otp = (d.mails[0].subject+" "+d.mails[0].body).match(/\\b\\d{4,8}\\b/);
  $("otpBox").innerHTML = otp ? '<div class="otp">OTP: '+otp[0]+'</div>' : "";
}
function esc(s){return (s||"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}
$("newBtn").onclick = async ()=>{
  $("newBtn").textContent="Bana raha hu...";
  const r = await fetch("/api/new",{method:"POST"}); const d = await r.json();
  cur = d; localStorage.setItem("tm_inbox", JSON.stringify(cur));
  $("newBtn").textContent="➕ Naya Inbox Banao"; showAddr(); refresh();
};
$("copyBtn").onclick = ()=>{ navigator.clipboard.writeText(cur.address); $("copyBtn").textContent="Copy ho gaya ✓"; setTimeout(()=>$("copyBtn").textContent="Copy Address",1500); };
$("refreshBtn").onclick = refresh;
$("delBtn").onclick = async ()=>{
  if(!confirm("Inbox band kar du? Archive ke mail bhi hat jayenge.")) return;
  await fetch("/api/delete?id="+cur.id,{method:"POST"});
  cur=null; localStorage.removeItem("tm_inbox"); location.reload();
};
showAddr(); if(cur) refresh();
setInterval(()=>{ if(cur) refresh(); }, 30000);
</script></body></html>`;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/") {
      return new Response(PAGE, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    if (url.pathname === "/api/new" && req.method === "POST") {
      let data = await gm({ f: "get_email_address", lang: "en" });
      const user = "test-" + rand(10);
      data = await gm({ f: "set_email_user", email_user: user, lang: "en", sid_token: data.sid_token });
      const id = rand(24);
      const inbox = { address: data.email_addr, sid: data.sid_token, created: Date.now(), mails: [] };
      await saveInbox(env, id, inbox);
      return json({ id, address: inbox.address });
    }
    if (url.pathname === "/api/inbox") {
      const id = url.searchParams.get("id") || "";
      let inbox = await loadInbox(env, id);
      if (!inbox) return json({ error: "inbox nahi mila" }, 404);
      inbox = await pollInbox(env, id, inbox);
      return json({ address: inbox.address, mails: inbox.mails });
    }
    if (url.pathname === "/api/delete" && req.method === "POST") {
      const id = url.searchParams.get("id") || "";
      const inbox = await loadInbox(env, id);
      if (inbox) {
        try { await gm({ f: "forget_me", email_addr: inbox.address, sid_token: inbox.sid }); } catch (e) {}
        await env.ARCHIVE.delete("inbox:" + id);
      }
      return json({ ok: true });
    }
    return json({ error: "not found" }, 404);
  },
  async scheduled(event, env) {
    // Har 5 minute: saare inbox check karke mail archive me copy karo,
    // taaki site band ho tab bhi mail gayab na ho.
    const list = await env.ARCHIVE.list({ prefix: "inbox:" });
    for (const k of list.keys) {
      const id = k.name.slice(6);
      const inbox = await loadInbox(env, id);
      if (inbox) await pollInbox(env, id, inbox);
    }
  }
};
