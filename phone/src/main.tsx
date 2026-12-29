import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { startWorker } from "./alerts";
import { App } from "./app";
import "./styles.css";

void startWorker().catch(() => undefined);

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
