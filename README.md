# Speak Easy POC

Proof of concept for English voice conversation with Gemini Live.

The long-lived Gemini API key is never part of the web page. The page asks a server for a one-use, short-lived token:

- **Local:** `server.mjs` on `127.0.0.1`, key read from `.env`.
- **GitHub Pages:** a Cloudflare Worker (`token-broker/`), key stored as a Worker secret. Visitors type a shared access code.

## Run locally

Put only `GEMINI_API_KEY=...` in `.env` (ignored by Git), then:

```bash
npm run dev
```

Open `http://127.0.0.1:8788`. No access code is needed. `npm run dev` polls only `server.mjs` and `live-config.mjs`; restart it after changing other server code. After a browser-only change, refresh the page.

Before starting, choose **Manual button** (click `I'm done speaking` after each answer) or **Automatic VAD** (650 ms or 1,400 ms wait).

## Deploy the token server

You need your own Cloudflare account. Run these inside `token-broker/`. The commands follow Cloudflare's documentation and have not been run from this repository yet; `wrangler login` in particular was not checked against the docs.

```bash
npx wrangler login
```

```bash
npx wrangler deploy
```

```bash
npx wrangler secret put GEMINI_API_KEY
```

```bash
npx wrangler secret put ACCESS_CODE
```

Type each secret only at Wrangler's prompt. Never put it in a file, a commit or a chat. `ACCESS_CODE` must be a random string of at least 20 characters (ASCII, no spaces), otherwise the Worker refuses every request. This prints a suitable one:

```bash
openssl rand -hex 16
```

After the first deploy, put the Worker address followed by `/api/live-token` into `tokenBrokerUrl` in `app.js`, update the `?v=` value in `index.html`, then publish the page. If your Pages address changes, update `allowedOrigin` in `token-broker/worker.mjs`.

**To revoke access:** run `npx wrangler secret put ACCESS_CODE` with a new value and send it to the people who should keep access. The old code stops working for everyone.

## Security limits

- Anyone who has the access code can use your Gemini quota. The code can be passed on.
- The origin check is not authentication: tools outside a browser can fake it.
- Cloudflare rate limiting (10 tokens per 60 seconds, shared by the group) is approximate and counted per Cloudflare location. It is not a daily cap. In a real test, 30 requests within about 55 seconds all succeeded, so do not rely on it to protect your quota.
- Old API keys remain in this repository's Git history. Revoke them in Google AI Studio.

## Test

```bash
npm test
```

The tests use fake keys. They do not prove that Gemini audio or the deployed Worker works.
