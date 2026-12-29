import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-ext-400.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "@fontsource/ibm-plex-mono/latin-ext-500.css";
import { initTheme } from "./lib/theme";
import { initFontSize } from "./lib/fontSize";
import "./index.css";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";

initTheme();
initFontSize();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary quelle="app-root">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
