// The copy of the app kept on this device (see public/sw.js), seen from the page.
const NAME = "kept";
const worker = "serviceWorker" in navigator ? navigator.serviceWorker : undefined;

/** Loads the page again from the server. For when the login has ended or a file of this version is gone. */
export async function startOver() {
  try { await globalThis.caches?.delete(NAME); } catch { /* nothing was kept */ }
  location.reload();
}

/** A newer version of the app is on this device. The next page opened starts it. */
export let newVersion = false;
/** Calls back when a file shown from the copy turns out to have changed. */
export function onChanged(f: (path: string) => void) {
  worker?.addEventListener("message", ({ data }) => {
    if (data?.changed) f(data.changed);
    if (data?.newVersion) newVersion = true;
    if (data?.loggedOut) location.reload();
  });
}

/** Keeps what this visit loaded, so the next one starts from this device. */
export async function keepCopy() {
  if (!worker || !import.meta.env.PROD) return;
  try {
    await worker.register("/sw.js");
    const files = performance.getEntriesByType("resource").map((e) => new URL(e.name)).filter((u) => u.origin === location.origin).map((u) => u.pathname);
    (await worker.ready).active?.postMessage({ keep: [...new Set(files)] });
  } catch { /* the app works without it */ }
}
