// Sends the login and join forms, and tries again by itself when the connection stalls.
// Sending a form twice is safe: the server treats the second one as the same login.
const form = document.querySelector("form"), button = form.querySelector("button"), note = form.querySelector(".bad"), label = button.textContent;
const LONGEST = [10, 12, 15, 20]; // seconds to wait for an answer, for each try
const say = (text, waiting = false) => { note.textContent = text; note.classList.toggle("wait", waiting); };
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

async function send(body) {
  for (const [i, seconds] of LONGEST.entries()) {
    const slow = setTimeout(() => say("The connection is slow. Still trying…", true), i ? 0 : 4000);
    try {
      const res = await fetch(form.action, { method: "POST", body, headers: { Accept: "application/json" }, signal: AbortSignal.timeout(seconds * 1000) });
      const answer = await res.json();
      if (res.status !== 503) return answer;
    } catch { /* no answer: try again */ } finally { clearTimeout(slow); }
    await pause(500);
  }
  return { error: "Couldn't reach Deep Screener. Check your connection and try again. Nothing is lost." };
}
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (button.disabled) return;
  const body = new URLSearchParams(new FormData(form));
  button.disabled = true; button.textContent = button.dataset.busy; say("");
  const { to, error } = await send(body);
  if (to) { button.textContent = "Opening Deep Screener…"; say(""); location.replace(to); return; }
  button.disabled = false; button.textContent = label; say(error ?? "That didn't work. Try again.");
});
// Coming back with the Back button shows the page as it was left.
addEventListener("pageshow", (e) => { if (e.persisted) { button.disabled = false; button.textContent = label; } });
