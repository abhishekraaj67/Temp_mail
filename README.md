# Temp Mail Agent

Apne app ki testing ke liye temp inbox — site, archive aur CLI agent.

Live: https://tempmail.bholu12.workers.dev/

## Kaise kaam karta hai

- Inbox GuerrillaMail se banta hai.
- Har mail Cloudflare KV archive me copy ho jata hai, isliye mail
  gayab nahi hota. Site band ho tab bhi har 5 minute cron check
  karke archive karta hai.
- Address kuch samay baad naya mail lena band kar sakta hai;
  permanent address ke liye apna domain chahiye hoga.

## Site (Cloudflare Worker)

- `src/worker.js` — page + API (`/api/new`, `/api/inbox`, `/api/delete`)
- `wrangler.jsonc` — worker `tempmail`, KV binding `ARCHIVE`, cron `*/5`
- GitHub se Cloudflare sync: Cloudflare dashboard me Workers Builds
  ko is repo se jodo, push par auto deploy hoga.

## CLI agent

    python3 tempmail.py new        # naya inbox
    python3 tempmail.py inbox      # mail list
    python3 tempmail.py wait-otp   # OTP nikalo
    python3 tempmail.py wait-link  # verification link nikalo
    python3 tempmail.py delete     # inbox band

Sirf apne app/service ki testing ke liye hai.
