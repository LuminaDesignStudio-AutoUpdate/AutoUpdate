import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { initPortableStorage } from "./bridge/portableStorage";
import "./styles/app.css";

function renderApp(): void {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <ErrorBoundary scope="LUMINA">
        <App />
      </ErrorBoundary>
    </React.StrictMode>
  );
}

// Desktop build: load portable LUMINA-Data settings into localStorage before the UI reads them.
// Browser build: resolves immediately.
void initPortableStorage().finally(renderApp);
