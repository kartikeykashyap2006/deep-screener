// The pages shown before someone is logged in. Plain forms that work without scripts; enter.js only helps on a bad connection.
const escaped = (s: string) => s.replace(/[&<>"'`]/g, (c) => `&#${c.charCodeAt(0)};`);

const STYLE = `
:root{color-scheme:light dark;--bg:#f7f7f9;--card:#fff;--ink:#191922;--dim:#62626e;--line:#dedee5;--brand:#6a4ce2;--on:#fff;--bad:#b3261e}
@media(prefers-color-scheme:dark){:root{--bg:#111116;--card:#191920;--ink:#efeff3;--dim:#a0a0ad;--line:#303039;--brand:#a99bf3;--on:#14121f;--bad:#ff9087}}
*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:20px;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
main{width:min(360px,100%);display:grid;gap:12px;overflow-wrap:anywhere}form{display:grid;gap:12px}h1{margin:0;font-size:1.6rem;line-height:1.25}p{margin:0;color:var(--dim)}label{margin-bottom:-6px}
input,button{font:inherit;width:100%;min-height:46px;border-radius:6px;padding:8px 12px}input{border:1px solid var(--line);background:var(--card);color:var(--ink)}
input[readonly]{background:none;color:var(--dim)}button{border:0;background:var(--brand);color:var(--on);font-weight:600;cursor:pointer}a{color:var(--brand)}:focus-visible{outline:3px solid var(--brand);outline-offset:2px}
.bad{color:var(--bad)}.bad:empty{display:none}.bad.wait{color:var(--dim)}button:disabled{opacity:.7;cursor:default}.small{font-size:.875rem}`;
const page = (nonce: string, title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escaped(title)} · Deep Screener</title>
<link rel="icon" href="/icon.svg"><style nonce="${escaped(nonce)}">${STYLE}</style>${body.includes("<form") ? '<script src="/enter.js" defer></script>' : ""}</head><body><main>${body}</main></body></html>`;

const NAME = 'id="u" name="username" type="text" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="60" required';
const problem = (message = "") => `<p class="bad" role="alert">${escaped(message)}</p>`;

/** `next` is the page to open after logging in. */
export function loginPage({ nonce, next = "/", message, username = "" }: { nonce: string; next?: string; message?: string; username?: string }): string {
  return page(nonce, "Log in", `<h1>Deep Screener</h1>${next === "/" ? "" : "<p>Log in to go on. You'll return to the page you were on.</p>"}
<form method="post" action="/login"><input type="hidden" name="next" value="${escaped(next)}">
<label for="u">Username</label><input ${NAME} value="${escaped(username)}"${username ? "" : " autofocus"}>
<label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required${username ? " autofocus" : ""}>
<button data-busy="Logging in…">Log in</button>${problem(message)}</form>`);
}

/** For an invite link. With a `username` it sets a new password for that account, otherwise it makes a new account. */
export function joinPage({ nonce, token, label, username, typed = "", message }: { nonce: string; token: string; label: string; username: string | null; typed?: string; message?: string }): string {
  const fresh = username === null;
  return page(nonce, fresh ? "Join" : "New password", `<h1>${fresh ? `Welcome, ${escaped(label)}` : "Choose a new password"}</h1>
<p>${fresh ? "You're invited to Deep Screener. Choose a username and password to start. Your account works on one device at a time, so open this link on the one you'll use." : "This logs you out on all your other devices."}</p>
<form method="post" action="/join/${escaped(encodeURIComponent(token))}">
<label for="u">Username</label><input ${NAME} ${fresh ? `value="${escaped(typed)}" aria-describedby="uh"${typed ? "" : " autofocus"}` : `value="${escaped(username)}" readonly`}>
${fresh ? '<p class="small" id="uh">3 to 20 letters, numbers, dots or dashes.</p>' : ""}
<label for="p">Password</label><input id="p" name="password" type="password" autocomplete="new-password" minlength="10" maxlength="200" aria-describedby="ph" required${fresh && !typed ? "" : " autofocus"}>
<p class="small" id="ph">At least 10 characters. Don't reuse one from another website.</p>
<button data-busy="${fresh ? "Creating your account…" : "Saving…"}">${fresh ? "Create account" : "Save new password"}</button>${problem(message)}</form>
<p class="small">Your lists are kept apart from other people's, but the person who runs this site could technically reach what you save.</p>`);
}

/** A short message with a way back, such as for a link that has expired. */
export function notePage({ nonce, title, text }: { nonce: string; title: string; text: string }): string {
  return page(nonce, title, `<h1>${escaped(title)}</h1><p>${escaped(text)}</p><p><a href="/">Go to Deep Screener</a></p>`);
}
