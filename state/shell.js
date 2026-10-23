import { WebContainer } from "@webcontainer/api";
import { ENV_MODES } from "./constants.js";

export default {
  async initWorkspace(fileSystemTree = null, mode = "SCRATCH") {
    if (this.runtime.boot) return this.runtime.boot;
    if (this.WebContainerInstance) return;
    const selectedMode = ENV_MODES[mode] || Object.values(ENV_MODES).find(value => value === mode);
    if (!selectedMode) throw new Error(`Unknown workspace mode: ${mode}`);
    this.loadingWorkspace = true;
    this.runtime.boot = (async () => {
      try {
        this.logToOutput("System", "Booting WebContainer runtime...");
        this.WebContainerInstance = await WebContainer.boot({ workdirName: "shadow-workspace" });
        await this.WebContainerInstance.mount(fileSystemTree || {});
        this.mode = selectedMode;
        this.isAppReady = true;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await this.bootTerminalShell();
        await this.refreshWorkspaceFiles();
        this.logToOutput("Workspace", "Ready.", "success");
      } catch (err) {
        this.runtime.watcher?.close();
        this.runtime.watcher = null;
        this.runtime.disposables.splice(0).forEach(dispose => dispose());
        this.WebContainerInstance?.teardown();
        this.WebContainerInstance = null;
        this.shellProcess = null;
        this.mode = null;
        this.isAppReady = false;
        this.logToOutput("Workspace", `Initialization failed: ${err.message}`, "error");
        throw err;
      } finally {
        this.loadingWorkspace = false;
        this.runtime.boot = null;
      }
    })();
    return this.runtime.boot;
  },

  async bootTerminalShell() {
    const terminalEl = document.getElementById("terminal-container");
    if (!terminalEl) throw new Error("Terminal element is unavailable.");
    if (!this.runtime.terminalOpened) {
      this.Terminal.loadAddon(this.fitAddon);
      this.Terminal.open(terminalEl);
      this.runtime.terminalOpened = true;
    }
    this.shellProcess = await this.startShell(this.WebContainerInstance, this.Terminal);
    await this.setupFileSystemWatcher();
    this.logToOutput("Terminal", "Shell connected.", "success");
  },

  async startShell(webcontainerInstance, terminal) {
    const unsubscribe = webcontainerInstance.on("server-ready", (port, url) => {
      this.previewUrl = url;
      this.showPreview = true;
      this.logToOutput("System", `Server ready at ${url} (port ${port})`, "success");
    });
    this.runtime.disposables.push(unsubscribe);
    const shellProcess = await webcontainerInstance.spawn("jsh", {
      terminal: { cols: terminal.cols, rows: terminal.rows },
    });
    void shellProcess.output.pipeTo(new WritableStream({ write: data => terminal.write(data) }))
      .catch(err => this.logToOutput("Terminal", err.message, "error"));
    const input = shellProcess.input.getWriter();
    const data = terminal.onData(value => {
      void input.write(value).catch(err => this.logToOutput("Terminal", err.message, "error"));
    });
    const resize = terminal.onResize(size => shellProcess.resize(size));
    this.runtime.disposables.push(() => data.dispose(), () => resize.dispose(), () => input.releaseLock());
    return shellProcess;
  },

  toggleTerminal() {
    this.showTerminal = !this.showTerminal;
    if (this.showTerminal && this.shellProcess) requestAnimationFrame(() => this.fitAddon.fit());
  },
};
