import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import "./glass.css"; // preview only: applies under ?ui=glass (lib/preview.js)
import App from "./App.jsx";
import { startAlertMirror } from "./lib/alerts";
import { applyPreview } from "./lib/preview";

applyPreview(); // ?ui=glass: the off-by-default design preview (lib/preview.js)

startAlertMirror();

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>
);
