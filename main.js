import "./style.css";
import "@xterm/xterm/css/xterm.css";
import Realm, { Shadow } from "@guifendjy/shadow-realm";

import TabViewPlugin from "./plugins/tab-view-plugin.js";
Shadow.use(TabViewPlugin);

import TooltipPlugin from "./plugins/tooltip-plugin.js";
Shadow.use(TooltipPlugin);

// stores
import ThemeStore from "./stores/themeStore";
Shadow.store("ThemeStore", ThemeStore);

// states
import WorkSpace from "./state/index";
Shadow.state("Workspace", WorkSpace);

async function startEditor() {
  if (import.meta.env.PROD && window.crossOriginIsolated && navigator.serviceWorker) {
    navigator.serviceWorker.register(import.meta.env.BASE_URL + "isolation-sw.js").catch(console.warn);
  }
  if (import.meta.env.PROD && !window.crossOriginIsolated) {
    const workers = navigator.serviceWorker;
    if (workers && !workers.controller) {
      const controlled = new Promise(resolve =>
        workers.addEventListener("controllerchange", resolve, { once: true })
      );
      await workers.register(import.meta.env.BASE_URL + "isolation-sw.js");
      // The first navigation needs to pass through the worker for isolation.
      await Promise.race([controlled, new Promise(resolve => setTimeout(resolve, 10000))]);
      if (workers.controller) {
        location.reload();
        return;
      }
    }
    throw new Error("WebContainer isolation unavailable");
  }
  new Realm().initialize();
  document.getElementById("launch")?.remove();
}

startEditor().catch(error => {
  console.error(error);
  document.body.textContent = "Shadow Code could not start. Open this page directly in Chrome with site data and service workers enabled, then reload.";
});
