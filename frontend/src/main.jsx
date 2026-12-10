import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import "./glass.css"; // glass map controls: the default look; ?ui=classic for solid (lib/preview.js)
import App from "./App.jsx";
import { startAlertMirror } from "./lib/alerts";
import { applyPreview } from "./lib/preview";

applyPreview(); // glass by default; ?ui=classic keeps the solid panels for the tab (lib/preview.js)

startAlertMirror();

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>
);
