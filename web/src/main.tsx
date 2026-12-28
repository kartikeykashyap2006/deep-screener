import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./styles.css";
// A tab left open while the app was updated asks for files that are gone. Loading the page again brings the new version;
// once a minute at most, so that a file that is really missing doesn't make it reload forever.
addEventListener("vite:preloadError", (e) => {
  // Without a connection, loading again would swap the app for the browser's own error page.
  if (!navigator.onLine) return;
  const last = Number(sessionStorage.getItem("reloaded") ?? 0);
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem("reloaded", String(Date.now()));
  e.preventDefault(); location.reload();
});
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
