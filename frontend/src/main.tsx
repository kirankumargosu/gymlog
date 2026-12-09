import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { getLastTheme } from "./theme";
import "./styles.css";

document.documentElement.dataset.theme = getLastTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
