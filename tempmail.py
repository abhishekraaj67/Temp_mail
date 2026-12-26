#!/usr/bin/env python3
"""Temp Mail Agent — apne app ki testing ke liye.

Kaam:
  new         naya temp inbox banao, address milega
  inbox       aaye hue mail ki list
  read <id>   ek mail poora padho
  wait-otp    OTP aane ka intezaar karke OTP nikalo
  wait-link   verification link aane ka intezaar karke link nikalo
  status      current inbox ki haalat
  delete      inbox band karo

Sirf apne app/service ki testing ke liye. Dusri service par fake
account banane ke liye nahi.
"""
import json, os, re, secrets, string, sys, time, urllib.parse, urllib.request

API = "https://api.guerrillamail.com/ajax.php"
BASE = os.path.dirname(os.path.abspath(__file__))
SESSION = os.path.join(BASE, ".session.json")

def call(params):
    url = API + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url)
    req.add_header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode())

def save(s):
    with open(SESSION, "w") as f:
        json.dump(s, f)
    os.chmod(SESSION, 0o600)

def load():
    if not os.path.exists(SESSION):
        print("Koi inbox nahi hai. Pehle: python3 tempmail.py new")
        sys.exit(1)
    with open(SESSION) as f:
        return json.load(f)

def cmd_new():
    data = call({"f": "get_email_address", "lang": "en"})
    user = "test-" + "".join(secrets.choice(string.ascii_lowercase + string.digits) for _ in range(10))
    data = call({"f": "set_email_user", "email_user": user, "lang": "en",
                 "sid_token": data["sid_token"]})
    save({"address": data["email_addr"], "sid_token": data["sid_token"],
          "created": int(time.time())})
    print("Naya temp inbox taiyaar hai:")
    print(data["email_addr"])
    print("Ye address apne app ke signup/test me dalo.")
    print("Mail dekhne ke liye: python3 tempmail.py inbox")
    print("OTP ke liye: python3 tempmail.py wait-otp")

def messages(s):
    data = call({"f": "check_email", "seq": 0, "sid_token": s["sid_token"]})
    return data.get("list", [])

def cmd_inbox():
    s = load()
    msgs = messages(s)
    print("Inbox:", s["address"])
    real = [m for m in msgs if m.get("mail_from") != "no-reply@guerrillamail.com"]
    if not real:
        print("Abhi koi mail nahi aaya.")
    for m in msgs:
        print(f"[{m['mail_id']}] {m.get('mail_from','?')} | {m.get('mail_subject','(bina subject)')}")

def full_text(s, mid):
    m = call({"f": "fetch_email", "email_id": mid, "sid_token": s["sid_token"]})
    body = m.get("mail_body", "") or ""
    text = re.sub(r"<[^>]+>", " ", body)
    text = re.sub(r"\s+", " ", text).strip()
    return m, text

def cmd_read(mid):
    s = load()
    m, text = full_text(s, mid)
    print("From:", m.get("mail_from"))
    print("Subject:", m.get("mail_subject"))
    print("---")
    print(text[:4000])

def wait_for(pattern, label, timeout=180):
    s = load()
    print(f"{label} ka intezaar kar raha hu ({timeout} second tak)...")
    print("Inbox:", s["address"])
    seen = set()
    end = time.time() + timeout
    while time.time() < end:
        for m in messages(s):
            if m["mail_id"] in seen:
                continue
            seen.add(m["mail_id"])
            if m.get("mail_from") == "no-reply@guerrillamail.com":
                continue
            _, text = full_text(s, m["mail_id"])
            hay = (m.get("mail_subject", "") + "\n" + text)
            hit = re.search(pattern, hay)
            if hit:
                print(f"{label} mil gaya:")
                print(hit.group(0))
                print("Mail:", m.get("mail_subject"))
                return
        time.sleep(5)
    print(f"{label} nahi aaya. Inbox check karo: python3 tempmail.py inbox")
    sys.exit(2)

def cmd_status():
    s = load()
    age = int(time.time()) - s.get("created", 0)
    print("Inbox:", s["address"])
    print(f"Bana tha {age // 60} minute pehle")
    print("Mail:", len(messages(s)))

def cmd_delete():
    s = load()
    try:
        call({"f": "forget_me", "email_addr": s["address"], "sid_token": s["sid_token"]})
    except Exception:
        pass
    if os.path.exists(SESSION):
        os.remove(SESSION)
    print("Inbox band kar diya.")

if __name__ == "__main__":
    args = sys.argv[1:]
    if not args:
        print(__doc__)
        sys.exit(0)
    cmd = args[0]
    if cmd == "new":
        cmd_new()
    elif cmd == "inbox":
        cmd_inbox()
    elif cmd == "read" and len(args) > 1:
        cmd_read(args[1])
    elif cmd == "wait-otp":
        wait_for(r"\b\d{4,8}\b", "OTP", int(args[1]) if len(args) > 1 else 180)
    elif cmd == "wait-link":
        wait_for(r"https?://[^\s\"'<>]+", "Link", int(args[1]) if len(args) > 1 else 180)
    elif cmd == "status":
        cmd_status()
    elif cmd == "delete":
        cmd_delete()
    else:
        print(__doc__)
        sys.exit(1)
