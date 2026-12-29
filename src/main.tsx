import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { installGlobalDiagnosticsHooks } from "./utils/diagnostics";
import "./index.css";

installGlobalDiagnosticsHooks();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary scopeLabel="SnappyPDF">
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
