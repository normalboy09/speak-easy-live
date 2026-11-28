# Speak Easy POC

Local proof of concept for English voice conversation with Gemini Live.

## Run

```bash
npm run dev
```

`npm run dev` polls only `server.mjs` and `live-config.mjs`, then restarts the server when either changes. Keep that terminal open once. After a browser-only change, refresh the page.

Open `http://127.0.0.1:8788` in a browser. To test Gemini Live, set `GEMINI_API_KEY` only in the terminal environment that starts this server. Do not put it in a file or browser.

## Test

```bash
npm test
```

Put only `GEMINI_API_KEY=...` in `.env`; it is ignored by Git and never reaches the browser. Before starting, choose **Manual button** to click `I'm done speaking` at the end of every answer, or **Automatic VAD** with a selected wait (650 ms or 1,400 ms). The page asks the server for a one-use token constrained to that mode. The API key never reaches the browser. Without `GEMINI_API_KEY`, the page exposes the missing-key error path; that cannot prove Gemini audio works.
