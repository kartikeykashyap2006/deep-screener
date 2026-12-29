import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { startOver } from "./kept.ts";
import { loadRestSoon } from "./ready.tsx";
import { who } from "./who.ts";
import "./styles.css";
const mayReload = () => {
  if (Date.now() - Number(sessionStorage.getItem("reloaded") ?? 0) < 60_000) return false;
  sessionStorage.setItem("reloaded", String(Date.now()));
  return true;
};
// A tab left open while the app was updated asks for files that are gone. Loading the page again brings the new version;
// once a minute at most, so that a file that is really missing doesn't make it reload forever.
addEventListener("vite:preloadError", (e) => {
  // Without a connection, loading again would swap the app for the browser's own error page.
  if (!navigator.onLine) return;
  if (mayReload()) { e.preventDefault(); void startOver(); }
});
// The copy on this device can't tell whose lists to show if the browser lost that cookie. The server sets it again.
if (!who && navigator.serviceWorker?.controller && navigator.onLine && mayReload()) void startOver();
else {
  createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
  loadRestSoon();
}
