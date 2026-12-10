import React from "react";
import ReactDOM from "react-dom/client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import App from "./App";
import "./styles/index.css";

declare global {
  interface Window {
    __RDS_BUILD_COMMIT__?: string;
  }
}

window.__RDS_BUILD_COMMIT__ = import.meta.env.VITE_RDS_BUILD_COMMIT ?? "unknown";

function Studio() {
  React.useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    void invoke<boolean>("studio_startup_paint", { painted: false }).then(coordinated => {
      if (!active || !coordinated) return;
      // The first callback can run before the window has drawn the mounted
      // shell. The second gives WebKit a frame to present it.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (active) void invoke("studio_startup_paint", { painted: true }).catch(console.error);
      }));
    }).catch(console.error);
    return () => { active = false; };
  }, []);
  return <App />;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Studio />
  </React.StrictMode>,
);
