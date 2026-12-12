import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import { APP_NAME } from "./config";
import "./index.css";

document.title = APP_NAME;

// Precaches the app shell so /crew opens with no signal; autoUpdate swaps in new builds quietly
registerSW({ immediate: true });

const root = document.getElementById("root");
if (!root) throw new Error("index.html is missing the #root element");

createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
