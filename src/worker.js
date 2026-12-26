// Temp Mail Agent v6 — site + archive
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

async function maildrop(query) {
  const r = await fetch("https://api.maildrop.cc/graphql", {
    method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" },
    body: JSON.stringify({ query }), signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error("maildrop " + r.status);
  return (await r.json()).data;
}
async function pollMaildrop(env, id, inbox) {
  let changed = false;
  try {
    const data = await maildrop('query { inbox(mailbox:"' + inbox.mailbox + '") { id headerfrom subject date } }');
    for (const m of (data.inbox || [])) {
      const key = "md|" + m.id;
      const existing = inbox.mails.find(x => x.key === key);
      if (existing && existing.body) continue;
      let body = "";
      try {
        const full = await maildrop('query { message(mailbox:"' + inbox.mailbox + '", id:"' + m.id + '") { html } }');
        body = cleanBody(full.message ? full.message.html : "");
      } catch (e) {}
      const otp = extractOtp(m.subject, body);
      if (existing) { if (body) existing.body = body.slice(0, 8000); existing.otp = otp; changed = true; continue; }
      inbox.mails.unshift({ key, from: m.headerfrom || "", subject: m.subject || "(bina subject)",
        body: body.slice(0, 8000), otp, at: Date.parse(m.date) || Date.now() });
      changed = true;
    }
    inbox.mails.sort((a, b) => b.at - a.at);
    inbox.mails = inbox.mails.slice(0, 50);
  } catch (e) {}
  if (changed) await saveInbox(env, id, inbox);
  return inbox;
}

async function pollInbox(env, id, inbox) {
  if (inbox.provider === "maildrop") return pollMaildrop(env, id, inbox);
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


// ---- Optional account: username + password, saare inbox ek jagah ----
async function hashPass(password, salt) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: new TextEncoder().encode(salt), iterations: 100000, hash: "SHA-256" }, key, 256);
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, "0")).join("");
}
async function sessionUser(env, req) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!/^[a-z0-9]{40}$/.test(token)) return null;
  const raw = await env.ARCHIVE.get("session:" + token);
  if (!raw) return null;
  const sess = JSON.parse(raw);
  if (sess.exp < Date.now()) { await env.ARCHIVE.delete("session:" + token); return null; }
  return sess.username;
}
async function makeSession(env, username) {
  const token = rand(40);
  await env.ARCHIVE.put("session:" + token, JSON.stringify({ username, exp: Date.now() + 30 * 864e5 }), { expirationTtl: 30 * 86400 });
  return token;
}

const PAGE = `<!DOCTYPE html>
<html lang="hi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Temp Mail</title>
<style>
*{box-sizing:border-box}body{margin:0;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;background:#0a0a0a;color:#f5f5f2;padding-bottom:84px}
.wrap{max-width:560px;margin:0 auto;padding:28px 20px}
.top{display:flex;align-items:baseline;justify-content:space-between;margin-bottom:28px}
.top h1{font-size:22px;margin:0;font-weight:700;letter-spacing:-.02em}
.top span{color:#8f8f89;font-size:13px}
.card{background:#141414;border:1px solid #262626;border-radius:16px;padding:22px;margin-bottom:16px}
.label{font-size:12px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#8f8f89;margin-bottom:10px}
.addr{font-size:clamp(17px,5vw,21px);font-weight:650;word-break:break-all;line-height:1.4;letter-spacing:-.01em}
.sub{color:#8f8f89;font-size:14px;margin:8px 0 20px}
.btn{width:100%;background:#f5f5f2;color:#0a0a0a;border:0;border-radius:12px;padding:15px;font-size:15px;font-weight:600;cursor:pointer;min-height:52px}
.btn:active{opacity:.85}
.btn.light{background:#141414;color:#f5f5f2;border:1px solid #333}
.btn.danger{background:#141414;color:#ff8a80;border:1px solid #4a2622}
.change{display:block;margin:16px auto 0;background:none;border:0;color:#b5b5ae;font-size:14px;font-weight:600;cursor:pointer;padding:8px}
.otp{border:1px solid #1f4030;background:#0d1f16;border-radius:12px;padding:16px;text-align:center;margin-top:16px;cursor:pointer}
.otp .label{color:#5cb887;margin-bottom:4px}.otp .code{font-size:36px;font-weight:750;letter-spacing:6px;color:#7ee2ae}
h2{margin:0;font-size:17px;font-weight:700}
.head{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}
.badge{background:#222;border-radius:999px;padding:4px 12px;font-size:12px;font-weight:600;color:#b5b5ae}
.mail{border-top:1px solid #232323;padding:15px 2px;cursor:pointer}
.mail b{display:block;font-size:15px;font-weight:600;line-height:1.45}.mail span{color:#8f8f89;font-size:13px}
.dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#1a9e5c;margin-right:8px;vertical-align:2px}
.empty{text-align:center;padding:36px 10px;color:#8f8f89;font-size:15px;line-height:1.7}
.body{white-space:pre-wrap;word-break:break-word;background:#0a0a0a;border-radius:12px;padding:14px;font-size:14px;line-height:1.65;margin-top:10px}
.note{color:#8f8f89;font-size:13px;line-height:1.65}
input{width:100%;padding:14px;border-radius:12px;border:1px solid #333;background:#0a0a0a;color:#f5f5f2;font-size:15px;margin-bottom:12px;outline:none}
input:focus{border-color:#f5f5f2}
.row{display:flex;gap:10px}.row button{flex:1}
.tabs{position:fixed;left:0;right:0;bottom:0;background:rgba(10,10,10,.96);border-top:1px solid #262626;display:flex;z-index:8}
.tabs button{flex:1;background:none;border:0;color:#8f8f89;padding:13px 0 17px;font-size:13px;font-weight:600;cursor:pointer}
.tabs button.on{color:#f5f5f2}
.view{display:none}.view.on{display:block}
#toast{position:fixed;left:50%;top:18px;transform:translateX(-50%) translateY(-90px);background:#f5f5f2;color:#0a0a0a;
  padding:12px 22px;border-radius:999px;font-weight:600;font-size:14px;transition:transform .25s;z-index:9;max-width:92vw;text-align:center}
#toast.show{transform:translateX(-50%) translateY(0)}
</style></head><body><div class="wrap">
<div class="top"><h1>Temp Mail</h1><span>Testing ke liye</span></div>

<section class="view on" id="view-email">
<div class="card">
<div class="label">Your temporary email address</div>
<div class="addr" id="addr">Inbox bana raha hu...</div>
<div class="sub">Mail archive me save rehta hai, gayab nahi hota.</div>
<button class="btn" id="copyBtn">Copy email</button>
<div id="otpBox"></div>
</div>
<button class="change" id="changeBtn">Change email</button>
</section>

<section class="view" id="view-inbox">
<div class="card">
<div class="head"><h2>Inbox</h2><span class="badge" id="count">0 mail</span></div>
<div id="list"><div class="empty">Your inbox is empty<br>Waiting for incoming emails</div></div>
</div>
<div class="card" id="readCard" style="display:none">
<b id="rSub" style="font-size:16px;line-height:1.45"></b>
<p class="note" id="rFrom"></p>
<div class="body" id="rBody"></div>
</div>
<div class="row">
<button class="btn light" id="refreshBtn">Refresh</button>
<button class="btn danger" id="delBtn">Delete</button>
</div>
</section>

<section class="view" id="view-account">
<div class="card" id="authOut">
<h2>Account</h2>
<p class="note">Optional hai. Signup kar lo to saare temp email ek jagah dikhenge, dusre phone se bhi. Bina signup bhi chalega.</p>
<input id="uName" placeholder="Username" autocomplete="username">
<input id="uPass" type="password" placeholder="Password (kam se kam 6 akshar)" autocomplete="current-password">
<div class="row"><button class="btn" id="loginBtn">Login</button><button class="btn light" id="signupBtn">Signup</button></div>
</div>
<div class="card" id="authIn" style="display:none">
<div class="head"><h2 id="who"></h2><button class="btn light" id="logoutBtn" style="width:auto;min-height:40px;padding:8px 18px">Logout</button></div>
<p class="note">Mere saare temp email — tap karke kholo:</p>
<div id="myInboxes"></div>
</div>
<p class="note">Sach: address kuch samay baad naya mail lena band kar sakta hai, par jo mail aa gaya wo archive me hamesha rahega. Sirf apne app ki testing ke liye use karo. Kuch bade service (jaise Meta) ka mail andar se khaali aa sakta hai — wo peeche wali mail service ki seema hai.</p>
</section>
</div>

<nav class="tabs">
<button data-view="email" class="on">Email</button>
<button data-view="inbox">Inbox</button>
<button data-view="account">Account</button>
</nav>
<div id="toast"></div>
<script>
let cur = JSON.parse(localStorage.getItem("tm_inbox") || "null");
let readKeys = JSON.parse(localStorage.getItem("tm_read") || "[]");
const $ = id => document.getElementById(id);
function toast(msg){ const t=$("toast"); t.textContent=msg; t.classList.add("show"); setTimeout(()=>t.classList.remove("show"),2200); }
function esc(s){return (s||"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}
function authHeaders(){ const t=localStorage.getItem("tm_token"); return t?{"Authorization":"Bearer "+t}:{}; }
function showView(name){
  document.querySelectorAll(".view").forEach(v=>v.classList.toggle("on", v.id==="view-"+name));
  document.querySelectorAll(".tabs button").forEach(b=>b.classList.toggle("on", b.dataset.view===name));
  if(name==="inbox") refresh(true);
  if(name==="account") loadMe();
  window.scrollTo({top:0});
}
document.querySelectorAll(".tabs button").forEach(b=>b.onclick=()=>showView(b.dataset.view));
function showAddr(){ if(cur) $("addr").textContent=cur.address; }
async function refresh(silent){
  if(!cur) return;
  try{
    const r = await fetch("/api/inbox?id="+encodeURIComponent(cur.id));
    const d = await r.json(); if(!r.ok) throw new Error();
    $("count").textContent = d.mails.length + " mail";
    if(!d.mails.length){
      $("list").innerHTML='<div class="empty">Your inbox is empty<br>Waiting for incoming emails</div>';
      $("otpBox").innerHTML=""; return;
    }
    $("list").innerHTML = d.mails.map((m,i)=>
      '<div class="mail" data-i="'+i+'"><b>'+(readKeys.includes(m.key)?"":'<span class="dot"></span>')+esc(m.subject)+'</b>'+
      '<span>'+esc(m.from)+' · '+new Date(m.at).toLocaleString("hi-IN")+'</span></div>').join("");
    document.querySelectorAll("#list .mail").forEach(el=>el.onclick=()=>{
      const m=d.mails[+el.dataset.i];
      if(!readKeys.includes(m.key)){ readKeys.push(m.key); localStorage.setItem("tm_read",JSON.stringify(readKeys)); }
      $("readCard").style.display="block"; $("rSub").textContent=m.subject;
      $("rFrom").textContent=m.from+" · "+new Date(m.at).toLocaleString("hi-IN");
      $("rBody").textContent=m.body||"(Is mail ka andar wala hissa mail service ne nahi diya. Subject upar hai.)";
      $("readCard").scrollIntoView({behavior:"smooth"}); refresh(true);
    });
    const top=d.mails[0];
    $("otpBox").innerHTML = top.otp ?
      '<div class="otp" id="otpCard"><div class="label">OTP — tap karke copy karo</div><div class="code">'+esc(top.otp)+'</div></div>' : "";
    const oc=$("otpCard"); if(oc) oc.onclick=()=>{ navigator.clipboard.writeText(top.otp); toast("OTP copy ho gaya"); };
  }catch(e){ if(!silent) toast("Check nahi ho paya, phir try karo"); }
}
async function newInbox(ask){
  if(ask && cur && !confirm("Naya email banane se purana address badal jayega. Pakka?")) return;
  $("addr").textContent="Bana raha hu...";
  try{
    const r=await fetch("/api/new",{method:"POST",headers:authHeaders()}); const d=await r.json();
    if(!r.ok) throw new Error();
    cur=d; localStorage.setItem("tm_inbox",JSON.stringify(cur));
    showAddr(); toast("Naya email taiyaar"); refresh(true); loadMe();
  }catch(e){ toast("Email nahi bana, phir try karo"); showAddr(); }
}
$("changeBtn").onclick=()=>newInbox(true);
$("copyBtn").onclick=()=>{ if(!cur) return; navigator.clipboard.writeText(cur.address); toast("Email copy ho gaya"); };
$("refreshBtn").onclick=()=>refresh(false);
$("delBtn").onclick=async()=>{
  if(!cur || !confirm("Inbox delete kar du? Archive ke mail bhi hat jayenge.")) return;
  await fetch("/api/delete?id="+encodeURIComponent(cur.id),{method:"POST"});
  cur=null; localStorage.removeItem("tm_inbox"); toast("Delete ho gaya"); newInbox(false);
};
async function loadMe(){
  const t=localStorage.getItem("tm_token"); if(!t) return;
  try{
    const r=await fetch("/api/me",{headers:authHeaders()}); const d=await r.json();
    if(!r.ok) throw new Error();
    $("authOut").style.display="none"; $("authIn").style.display="block"; $("who").textContent=d.username;
    $("myInboxes").innerHTML = d.inboxes.length ? d.inboxes.map(x=>
      '<div class="mail" data-id="'+x.id+'" data-addr="'+esc(x.address)+'"><b>'+esc(x.address)+'</b><span>'+x.mails+' mail · '+new Date(x.created).toLocaleDateString("hi-IN")+'</span></div>').join("")
      : '<p class="note">Abhi koi email nahi. Email tab se Change dabao, yahi jud jayega.</p>';
    document.querySelectorAll("#myInboxes .mail").forEach(el=>el.onclick=()=>{
      cur={id:el.dataset.id,address:el.dataset.addr};
      localStorage.setItem("tm_inbox",JSON.stringify(cur)); showAddr(); refresh(true);
      toast("Email khul gaya"); showView("email");
    });
  }catch(e){ localStorage.removeItem("tm_token"); }
}
async function doAuth(path){
  const username=$("uName").value.trim(), password=$("uPass").value;
  if(!username||!password){ toast("Username aur password dono bharo"); return; }
  try{
    const r=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({username,password})});
    const d=await r.json(); if(!r.ok) throw new Error(d.error||"nahi hua");
    localStorage.setItem("tm_token",d.token); toast("Ho gaya, "+d.username);
    if(cur){ try{ await fetch("/api/attach?id="+encodeURIComponent(cur.id),{method:"POST",headers:authHeaders()}); }catch(e){} }
    loadMe();
  }catch(e){ toast(e.message); }
}
$("loginBtn").onclick=()=>doAuth("/api/login");
$("signupBtn").onclick=()=>doAuth("/api/signup");
$("logoutBtn").onclick=async()=>{
  await fetch("/api/logout",{method:"POST",headers:authHeaders()});
  localStorage.removeItem("tm_token"); location.reload();
};
if(cur){ showAddr(); refresh(true); } else newInbox(false);
loadMe();
setInterval(()=>{ if(cur && !document.hidden) refresh(true); }, 30000);
</script></body></html>`;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/") {
      return new Response(PAGE, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
    }

    if ((url.pathname === "/api/signup" || url.pathname === "/api/login") && req.method === "POST") {
      let body; try { body = await req.json(); } catch (e) { return json({ error: "galat data" }, 400); }
      const username = String(body.username || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!/^[a-z0-9_]{3,24}$/.test(username)) return json({ error: "Username 3-24 akshar, sirf a-z 0-9 _" }, 400);
      if (password.length < 6) return json({ error: "Password kam se kam 6 akshar" }, 400);
      const raw = await env.ARCHIVE.get("user:" + username);
      if (url.pathname === "/api/signup") {
        if (raw) return json({ error: "Ye username pehle se hai, login karo" }, 409);
        const salt = rand(16);
        const user = { username, salt, hash: await hashPass(password, salt), inboxes: [], created: Date.now() };
        await env.ARCHIVE.put("user:" + username, JSON.stringify(user));
        return json({ username, token: await makeSession(env, username) });
      }
      if (!raw) return json({ error: "Username ya password galat" }, 401);
      const user = JSON.parse(raw);
      if (await hashPass(password, user.salt) !== user.hash) return json({ error: "Username ya password galat" }, 401);
      return json({ username, token: await makeSession(env, username) });
    }
    if (url.pathname === "/api/logout" && req.method === "POST") {
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      if (/^[a-z0-9]{40}$/.test(token)) await env.ARCHIVE.delete("session:" + token);
      return json({ ok: true });
    }
    if (url.pathname === "/api/me") {
      const username = await sessionUser(env, req);
      if (!username) return json({ error: "login nahi hai" }, 401);
      const user = JSON.parse(await env.ARCHIVE.get("user:" + username));
      const inboxes = [];
      for (const id of user.inboxes) {
        const inbox = await loadInbox(env, id);
        if (inbox) inboxes.push({ id, address: inbox.address, mails: inbox.mails.length, created: inbox.created });
      }
      return json({ username, inboxes });
    }

    if (url.pathname === "/api/attach" && req.method === "POST") {
      const username = await sessionUser(env, req);
      if (!username) return json({ error: "login nahi hai" }, 401);
      const id = url.searchParams.get("id") || "";
      if (!/^[a-z0-9]{24}$/.test(id) || !(await loadInbox(env, id))) return json({ error: "inbox nahi mila" }, 404);
      const user = JSON.parse(await env.ARCHIVE.get("user:" + username));
      if (!user.inboxes.includes(id)) { user.inboxes.unshift(id); user.inboxes = user.inboxes.slice(0, 50);
        await env.ARCHIVE.put("user:" + username, JSON.stringify(user)); }
      return json({ ok: true });
    }
    if (url.pathname === "/api/new" && req.method === "POST") {
      try {
        const mailbox = "test" + rand(12);
        const id = rand(24);
        const inbox = { provider: "maildrop", mailbox, address: mailbox + "@maildrop.cc", created: Date.now(), mails: [] };
        await saveInbox(env, id, inbox);
        const username = await sessionUser(env, req);
        if (username) {
          const user = JSON.parse(await env.ARCHIVE.get("user:" + username));
          user.inboxes.unshift(id); user.inboxes = user.inboxes.slice(0, 50);
          await env.ARCHIVE.put("user:" + username, JSON.stringify(user));
        }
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
        if (inbox.sid) { try { await gm({ f: "forget_me", email_addr: inbox.address, sid_token: inbox.sid }); } catch (e) {} }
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
