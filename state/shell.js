import { WebContainer } from "@webcontainer/api";
import { ENV_MODES } from "./constants.js";

export default {
  async initWorkspace(fileSystemTree = null, mode) {
    if (this.WebContainerInstance) return;
    this.mode = ENV_MODES[mode];
    this.isAppReady = true;

    this.logToOutput("System", "Booting WebContainer runtime...", "info");
    this.WebContainerInstance = await WebContainer.boot({
      workdirName: this.workspaceName,
    });
    await this.WebContainerInstance.mount(fileSystemTree || {});
    this.logToOutput("Workspace", "Ready.", "success");

    await this.bootTerminalShell();
  },

  async bootTerminalShell() {
    const terminalEl = this.$refs?.terminal;

    if (terminalEl) {
      this.Terminal.loadAddon(this.fitAddon);
      this.Terminal.open(terminalEl);
      this.fitAddon.fit();

      this.shellProcess = await this.startShell(
        this.WebContainerInstance,
        this.Terminal,
      );
      await this.setupFileSystemWatcher();
      this.logToOutput("Terminal", "Shell connected.", "success");
    }
  },

  async startShell(webcontainerInstance, terminal) {
    const shellProcess = await webcontainerInstance.spawn("jsh", {
      terminal: { cols: terminal.cols, rows: terminal.rows },
    });

    shellProcess.output.pipeTo(
      new WritableStream({
        write(data) {
          terminal.write(data);
        },
      }),
    );
    const input = shellProcess.input.getWriter();
    terminal.onData((data) => {
      input.write(data);
    });
    terminal.onResize((size) => shellProcess.resize(size));

    webcontainerInstance.on("server-ready", (port, url) => {
      this.previewUrl = url;
      this.showPreview = true;
      this.logToOutput(
        "System",
        `Server is ready at ${url} at port: ${port}`,
        "success",
      );
    });
    return shellProcess;
  },

  toggleTerminal() {
    this.showTerminal = !this.showTerminal;
    if (this.showTerminal && this.shellProcess) {
      setTimeout(() => {
        this.fitAddon.fit();
        this.shellProcess.resize({
          cols: this.Terminal.cols,
          rows: this.Terminal.rows,
        });
      }, 50);
    }
  },
};
