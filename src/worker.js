// Temp Mail Agent v2 — site + archive
// Inbox GuerrillaMail se banta hai, har mail KV archive me copy hota hai.
const GM = "https://api.guerrillamail.com/ajax.php";

async function gm(params) {
  const url = GM + "?" + new URLSearchParams(params).toString();
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error("mail service " + r.status);
  return r.json();
}
function rand(n) {
  const c = "abcdefghijklmnopqrstuvwxyz0123456789";
  const buf = new Uint8Array(n); crypto.getRandomValues(buf);
  return [...buf].map(b => c[b % c.length]).join("");
}
function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
function cleanBody(raw) {
  if (!raw) return "";
  let s = String(raw)
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
  return s;
}
function extractOtp(subject, body) {
  const text = (subject || "") + " " + (body || "");
  const near = text.match(/(?:code|otp|confirm|verification|pin)[^0-9]{0,40}(\d{4,8})/i);
  if (near) return near[1];
  const all = text.match(/\b\d{4,8}\b/g) || [];
  return all.find(x => !/^(19|20)\d{2}$/.test(x)) || "";
}
async function loadInbox(env, id) {
  const raw = await env.ARCHIVE.get("inbox:" + id);
  return raw ? JSON.parse(raw) : null;
}
async function saveInbox(env, id, inbox) {
  await env.ARCHIVE.put("inbox:" + id, JSON.stringify(inbox));
}
async function pollInbox(env, id, inbox) {
  let changed = false;
  // Purane duplicate saaf karo
  const seen = new Set(); const before = inbox.mails.length;
  inbox.mails = inbox.mails.filter(m => { if (seen.has(m.key)) return false; seen.add(m.key); return true; });
  if (inbox.mails.length !== before) changed = true;
  try {
    const data = await gm({ f: "check_email", seq: 0, sid_token: inbox.sid });
    if (data.sid_token && data.sid_token !== inbox.sid) { inbox.sid = data.sid_token; changed = true; }
    for (const m of (data.list || [])) {
      if (m.mail_from === "no-reply@guerrillamail.com") continue;
      const key = m.mail_from + "|" + m.mail_subject + "|" + m.mail_timestamp;
      const existing = inbox.mails.find(x => x.key === key);
      if (existing && existing.body) continue;
      let body = "";
      try {
        const full = await gm({ f: "fetch_email", email_id: m.mail_id, sid_token: inbox.sid });
        if (full.sid_token) inbox.sid = full.sid_token;
        body = cleanBody(full.mail_body || full.mail_excerpt || m.mail_excerpt || "");
        if (body.length < 20) body = cleanBody(m.mail_excerpt || "") || body;
      } catch (e) {}
      const otp = extractOtp(m.mail_subject, body);
      if (existing) {
        if (body) existing.body = body.slice(0, 8000);
        existing.otp = otp; delete existing.dbg; changed = true; continue;
      }
      inbox.mails.unshift({ key, from: m.mail_from, subject: m.mail_subject || "(bina subject)",
        body: body.slice(0, 8000), otp, at: Date.now() });
      changed = true;
    }
    inbox.mails = inbox.mails.slice(0, 50);
  } catch (e) {}
  if (changed) await saveInbox(env, id, inbox);
  return inbox;
}

const PAGE = `<!DOCTYPE html>
<html lang="hi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Temp Mail Agent</title>
<style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#0b0e1a;color:#eef1ff}
.wrap{max-width:640px;margin:0 auto;padding:20px 16px 40px}
h1{font-size:26px;margin:4px 0 2px}.sub{color:#9aa3c7;font-size:14px;margin-bottom:18px;line-height:1.5}
.card{background:#161b31;border:1px solid #262e52;border-radius:16px;padding:16px;margin-bottom:14px}
button{background:#ffb020;color:#1a1200;border:0;border-radius:12px;padding:13px 18px;font-size:16px;font-weight:800;cursor:pointer;min-height:48px}
button:active{transform:scale(.98)}button:disabled{opacity:.55}
button.ghost{background:#232a4d;color:#eef1ff}button.danger{background:#3a1d2b;color:#ffb3c2}
.addr{font-size:19px;font-weight:800;word-break:break-all;background:#0b0e1a;border:1.5px dashed #ffb020;border-radius:12px;padding:14px;margin:12px 0;line-height:1.4}
.row{display:flex;gap:10px;flex-wrap:wrap}.row button{flex:1}
.otp{background:#0f2e1c;border:1.5px solid #2e7d4f;color:#b8ffd2;border-radius:14px;padding:16px;text-align:center;margin:12px 0;cursor:pointer}
.otp .label{font-size:12px;letter-spacing:2px;opacity:.85}.otp .code{font-size:38px;font-weight:900;letter-spacing:6px}
.mail{border-top:1px solid #262e52;padding:14px 4px;cursor:pointer}
.mail:first-of-type{border-top:0}
.mail b{display:block;font-size:16px;line-height:1.4}.mail span{color:#9aa3c7;font-size:13px}
.mail .dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#ffb020;margin-right:8px}
.body{white-space:pre-wrap;word-break:break-word;background:#0b0e1a;border-radius:12px;padding:14px;font-size:15px;line-height:1.6;margin-top:10px}
.note{color:#9aa3c7;font-size:13px;line-height:1.6}
.empty{text-align:center;padding:26px 10px;color:#9aa3c7}
#toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%) translateY(80px);background:#ffb020;color:#1a1200;
  padding:12px 22px;border-radius:999px;font-weight:800;transition:transform .25s;z-index:9;max-width:92vw;text-align:center}
#toast.show{transform:translateX(-50%) translateY(0)}
.head{display:flex;justify-content:space-between;align-items:center}
.badge{background:#232a4d;border-radius:999px;padding:3px 12px;font-size:13px;font-weight:700}
</style></head><body><div class="wrap">
<h1>📧 Temp Mail Agent</h1>
<div class="sub">Apne app ki testing ke liye temp inbox. Mail archive me save rehta hai, gayab nahi hota.</div>
<div class="card">
<button id="newBtn" style="width:100%">➕ Naya Inbox Banao</button>
<div id="addrBox" style="display:none">
<div class="addr" id="addr"></div>
<div id="otpBox"></div>
<div class="row">
<button class="ghost" id="copyBtn">📋 Copy Address</button>
<button class="ghost" id="refreshBtn">🔄 Inbox Check</button>
</div>
<div class="row" style="margin-top:10px"><button class="danger" id="delBtn">🗑 Inbox Band Karo</button></div>
</div>
</div>
<div class="card">
<div class="head"><b style="font-size:18px">Inbox</b><span class="badge" id="count">0 mail</span></div>
<div id="list"><div class="empty">Pehle naya inbox banao.</div></div>
</div>
<div class="card" id="readCard" style="display:none">
<b id="rSub" style="font-size:18px;line-height:1.4"></b>
<p class="note" id="rFrom"></p>
<div class="body" id="rBody"></div>
</div>
<p class="note">Sach: address kuch samay baad naya mail lena band kar sakta hai, par jo mail aa gaya wo archive me hamesha rahega. Sirf apne app ki testing ke liye use karo. Kuch bade service (jaise Meta) ka mail andar se khaali aa sakta hai — wo peeche wali mail service ki seema hai.</p>
</div>
<div id="toast"></div>
<script>
let cur = JSON.parse(localStorage.getItem("tm_inbox") || "null");
let readKeys = JSON.parse(localStorage.getItem("tm_read") || "[]");
const $ = id => document.getElementById(id);
function toast(msg){ const t=$("toast"); t.textContent=msg; t.classList.add("show"); setTimeout(()=>t.classList.remove("show"),2200); }
function esc(s){return (s||"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}
function showAddr(){ if(!cur) return; $("addrBox").style.display="block"; $("addr").textContent=cur.address; }
async function refresh(silent){
  if(!cur) return;
  if(!silent) $("refreshBtn").textContent="Check kar raha hu...";
  try{
    const r = await fetch("/api/inbox?id="+encodeURIComponent(cur.id));
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||"error");
    $("count").textContent = d.mails.length + " mail";
    if(!d.mails.length){
      $("list").innerHTML='<div class="empty">📭 Abhi koi mail nahi aaya.<br>Mail bhejo, 30 second me khud check hoga.</div>';
      $("otpBox").innerHTML=""; return;
    }
    $("list").innerHTML = d.mails.map((m,i)=>
      '<div class="mail" data-i="'+i+'"><b>'+(readKeys.includes(m.key)?"":'<span class="dot"></span>')+esc(m.subject)+'</b>'+
      '<span>'+esc(m.from)+' · '+new Date(m.at).toLocaleString("hi-IN")+'</span></div>').join("");
    document.querySelectorAll(".mail").forEach(el=>el.onclick=()=>{
      const m=d.mails[+el.dataset.i];
      if(!readKeys.includes(m.key)){ readKeys.push(m.key); localStorage.setItem("tm_read",JSON.stringify(readKeys)); }
      $("readCard").style.display="block"; $("rSub").textContent=m.subject;
      $("rFrom").textContent=m.from+" · "+new Date(m.at).toLocaleString("hi-IN");
      $("rBody").textContent=m.body||"(Is mail ka andar wala hissa mail service ne nahi diya. Subject upar hai.)";
      $("readCard").scrollIntoView({behavior:"smooth"});
      refresh(true);
    });
    const top = d.mails[0];
    $("otpBox").innerHTML = top.otp ?
      '<div class="otp" id="otpCard"><div class="label">OTP — TAP KARKE COPY KARO</div><div class="code">'+esc(top.otp)+'</div></div>' : "";
    const oc=$("otpCard"); if(oc) oc.onclick=()=>{ navigator.clipboard.writeText(top.otp); toast("OTP copy ho gaya ✓"); };
  }catch(e){ if(!silent) toast("Check nahi ho paya, phir try karo"); }
  finally{ $("refreshBtn").textContent="🔄 Inbox Check"; }
}
$("newBtn").onclick = async ()=>{
  if(cur && !confirm("Naya inbox banane se purana address badal jayega. Pakka?")) return;
  $("newBtn").disabled=true; $("newBtn").textContent="Bana raha hu...";
  try{
    const r = await fetch("/api/new",{method:"POST"}); const d = await r.json();
    if(!r.ok) throw new Error();
    cur = d; localStorage.setItem("tm_inbox", JSON.stringify(cur));
    showAddr(); toast("Naya inbox taiyaar ✓"); refresh(true);
  }catch(e){ toast("Inbox nahi bana, phir try karo"); }
  finally{ $("newBtn").disabled=false; $("newBtn").textContent="➕ Naya Inbox Banao"; }
};
$("copyBtn").onclick = ()=>{ navigator.clipboard.writeText(cur.address); toast("Address copy ho gaya ✓"); };
$("refreshBtn").onclick = ()=>refresh(false);
$("delBtn").onclick = async ()=>{
  if(!confirm("Inbox band kar du? Archive ke mail bhi hat jayenge.")) return;
  await fetch("/api/delete?id="+encodeURIComponent(cur.id),{method:"POST"});
  cur=null; localStorage.removeItem("tm_inbox"); location.reload();
};
showAddr(); if(cur) refresh(true);
setInterval(()=>{ if(cur && !document.hidden) refresh(true); }, 30000);
</script></body></html>`;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/") {
      return new Response(PAGE, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/api/new" && req.method === "POST") {
      try {
        let data = await gm({ f: "get_email_address", lang: "en" });
        const user = "test-" + rand(10);
        data = await gm({ f: "set_email_user", email_user: user, lang: "en", sid_token: data.sid_token });
        const id = rand(24);
        const inbox = { address: data.email_addr, sid: data.sid_token, created: Date.now(), mails: [] };
        await saveInbox(env, id, inbox);
        return json({ id, address: inbox.address });
      } catch (e) { return json({ error: "inbox nahi bana" }, 502); }
    }
    if (url.pathname === "/api/inbox") {
      const id = url.searchParams.get("id") || "";
      if (!/^[a-z0-9]{24}$/.test(id)) return json({ error: "galat id" }, 400);
      let inbox = await loadInbox(env, id);
      if (!inbox) return json({ error: "inbox nahi mila" }, 404);
      inbox = await pollInbox(env, id, inbox);
      return json({ address: inbox.address, mails: inbox.mails });
    }
    if (url.pathname === "/api/delete" && req.method === "POST") {
      const id = url.searchParams.get("id") || "";
      if (!/^[a-z0-9]{24}$/.test(id)) return json({ error: "galat id" }, 400);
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
    const list = await env.ARCHIVE.list({ prefix: "inbox:" });
    for (const k of list.keys) {
      const id = k.name.slice(6);
      const inbox = await loadInbox(env, id);
      if (inbox) await pollInbox(env, id, inbox);
    }
  }
};
