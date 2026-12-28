const escaped = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** `next` is the page to open after logging in. */
export const loginPage = (message: string, nonce: string, next = "/") => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Log in · Deep Screener</title>
<link rel="icon" href="/icon.svg"><style nonce="${nonce}">
:root{color-scheme:light dark;--bg:#f7f7f9;--card:#fff;--ink:#191922;--dim:#62626e;--line:#dedee5;--brand:#6a4ce2;--on:#fff;--bad:#b3261e}
@media(prefers-color-scheme:dark){:root{--bg:#111116;--card:#191920;--ink:#efeff3;--dim:#a0a0ad;--line:#303039;--brand:#a99bf3;--on:#14121f;--bad:#ff9087}}
*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:20px;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
form{width:min(360px,100%);display:grid;gap:12px}h1{margin:0;font-size:1.6rem}p{margin:0;color:var(--dim)}
input,button{font:inherit;min-height:46px;border-radius:6px;padding:8px 12px}input{border:1px solid var(--line);background:var(--card);color:var(--ink)}
button{border:0;background:var(--brand);color:var(--on);font-weight:600;cursor:pointer}:focus-visible{outline:3px solid var(--brand);outline-offset:2px}
.bad{color:var(--bad)}</style></head><body><form method="post" action="/login"><h1>Deep Screener</h1>${next === "/" ? "" : "<p>Log in to go on. You'll return to the page you were on.</p>"}
<input type="hidden" name="next" value="${escaped(next)}"><label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required autofocus>
<button>Log in</button>${message ? `<p class="bad" role="alert">${message}</p>` : ""}</form></body></html>`;
