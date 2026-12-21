import { normalizeProject } from "./storage-status.js";
import { flatten } from "./disk-reconcile.js";
import { createProject, initializeFileStates } from "./project-state.js";
import { WebContainer } from "@webcontainer/api";
import { createRuntimeOutputMonitor } from "./runtime-compatibility.js";
import { ENV_MODES } from "./constants.js";

export default {
  bootWebContainer() {
    return WebContainer.boot({ workdirName: "shadow-workspace" });
  },

  async initWorkspace(fileSystemTree = null, mode = "SCRATCH", projectOptions = {}) {
    if (this.runtime.boot) return this.runtime.boot;
    if (this.WebContainerInstance) return true;
    const selectedMode = Object.hasOwn(ENV_MODES, mode)
      ? ENV_MODES[mode]
      : Object.values(ENV_MODES).find((value) => value === mode);
    if (!selectedMode) {
      this.raiseError({
        code: "WORKSPACE_MODE_INVALID",
        source: "Workspace",
        title: "Workspace could not start",
        message: "Choose one of the available workspace options.",
        cause: `Unknown workspace mode: ${mode}`,
      });
      return false;
    }
    this.loadingWorkspace = true;
    let stage = "runtime";
    const boot = (async () => {
      try {
        this.logToOutput("System", "Booting WebContainer runtime...");
        this.WebContainerInstance = await this.bootWebContainer();
        stage = "mount";
        await this.WebContainerInstance.mount(fileSystemTree || {});
        const restored = projectOptions.snapshot;
        this.runtime.fileStates = new Map(restored?.fileStates || []);
        this.diskConflicts = restored?.diskConflicts || [];
        this.runtime.diskDirectories = restored?.diskDirectories || (selectedMode === ENV_MODES.WORKSPACE ? [...flatten(fileSystemTree || {})].filter(([, entry]) => entry.directory).map(([path]) => path) : []);
        if (restored) for (const state of this.runtime.fileStates.values()) {
          if (!state.deleted) state.runtimeRevision = state.revision;
        }
        if (!restored) initializeFileStates(this.runtime, fileSystemTree, selectedMode === ENV_MODES.WORKSPACE);
        this.runtime.recoveryVersion = 0;
        this.runtime.persistedVersion = restored ? 0 : -1;
        this.runtime.storedRevision = restored?.revision || 0;
        this.runtime.restoring = !!restored;
        this.recoveryState = restored ? "saved" : "pending";
        this.project = restored ? { ...normalizeProject(restored.project), lastOpenedAt: Date.now() } : createProject({
          name: projectOptions.name || (selectedMode === ENV_MODES.SCRATCH ? "Untitled project" : this.workspaceName),
          origin: selectedMode === ENV_MODES.WORKSPACE ? "device" : selectedMode === ENV_MODES.TEMPLATE ? "template" : "empty",
          template: projectOptions.template || null,
          directoryHandle: projectOptions.directoryHandle || null,
        });
        this.workspaceName = this.project.name;
        this.diskPending = restored ? !!restored.diskPending : !this.project.directoryHandle;
        this.mode = this.project.directoryHandle ? ENV_MODES.WORKSPACE : selectedMode;
        this.diskPanelOpen = false;
        if (this.compact) this.isMobile = true;
        this.isAppReady = true;
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
        stage = "shell";
        await this.bootTerminalShell();
        stage = "files";
        await this.refreshWorkspaceFiles();
        for (const code of [
          "WORKSPACE_BOOT_FAILED",
          "WORKSPACE_MOUNT_FAILED",
          "SHELL_BOOT_FAILED",
          "WORKSPACE_READ_FAILED",
          "FOLDER_CANCELLED",
          "FOLDER_OPEN_FAILED",
          "WORKSPACE_MODE_INVALID",
          "TEMPLATE_INVALID",
        ])
          this.clearError(code);
        if (!projectOptions.snapshot) {
          this.queueRecovery?.();
          await this.persistProject?.();
        }
        this.logToOutput("Workspace", "Ready.", "success");
        return true;
      } catch (cause) {
        // Cleanup failures must never mask the original startup failure.
        this.cleanupWorkspaceRuntime();
        this.mode = null;
        this.isAppReady = false;
        this.files = [];
        const failures = {
          runtime: [
            "WORKSPACE_BOOT_FAILED",
            "Workspace could not start",
            "The runtime could not start. Try opening the workspace again.",
          ],
          mount: [
            "WORKSPACE_MOUNT_FAILED",
            "Workspace files could not load",
            "The selected files could not be loaded. Try opening the folder again.",
          ],
          shell: [
            "SHELL_BOOT_FAILED",
            "Terminal could not start",
            "The workspace could not connect to its terminal. Try starting the workspace again.",
          ],
          files: [
            "WORKSPACE_READ_FAILED",
            "Workspace could not be read",
            "The file explorer could not load. Try opening the workspace again.",
          ],
        };
        const [code, title, message] = failures[stage];
        this.raiseError({
          code,
          source: stage === "shell" ? "Terminal" : "Workspace",
          title,
          message,
          cause,
        });
        return false;
      }
    })();
    this.runtime.boot = boot;
    try {
      return await boot;
    } finally {
      this.loadingWorkspace = false;
      this.runtime.boot = null;
    }
  },

  cleanupWorkspaceRuntime() {
    this.runtime.workspaceGeneration = (this.runtime.workspaceGeneration || 0) + 1;
    this.runtime.entryOperation = null;
    clearTimeout(this.runtime.recoveryTimer);
    this.runtime.recoveryInFlight = null;
    this.runtime.restoring = false;
    this.recoveryState = "idle";
    this.recoveryMessage = "";
    for (const save of this.runtime.saves?.values() || []) clearTimeout(save.timer);
    this.runtime.saves?.clear();
    this.runtime.fileStates?.clear();
    this.runtime.diskSaveInProgress = false;
    this.project = null;
    this.checkingDisk = false;
    this.diskConflicts = [];
    this.diskSyncMessage = "";
    this.runtime.diskSyncApplying = false;
    this.runtime.diskDirectories = [];
    this.runtime.scanSequence = (this.runtime.scanSequence || 0) + 1;
    this.runtime.openSequence = (this.runtime.openSequence || 0) + 1;
    this.entryCreation = null;
    this.compatibilityWarning = null;
    const container = this.WebContainerInstance;
    const process = this.shellProcess;
    const watcher = this.runtime.watcher;
    const disposables = this.runtime.disposables.splice(0);

    this.WebContainerInstance = null;
    this.shellProcess = null;
    this.runtime.watcher = null;
    this.previewUrl = null;
    this.showPreview = false;
    for (const cleanup of [
      ...disposables,
      () => watcher?.close(),
      () => process?.kill(),
      () => container?.teardown(),
    ]) {
      try {
        cleanup();
      } catch (err) {
        this.logToOutput("Cleanup", err?.message || String(err), "warn");
      }
    }
  },

  async bootTerminalShell() {
    const terminalEl = document.getElementById("terminal-container");
    if (!terminalEl) throw new Error("Terminal element is unavailable.");
    if (!this.runtime.terminalOpened) {
      this.Terminal.loadAddon(this.fitAddon);
      this.Terminal.open(terminalEl);
      this.runtime.terminalOpened = true;
    }
    this.shellProcess = await this.startShell(
      this.WebContainerInstance,
      this.Terminal,
    );
    await this.setupFileSystemWatcher();
    this.logToOutput("Terminal", "Shell connected.", "success");
  },

  async startShell(webcontainerInstance, terminal) {
    const unsubscribe = webcontainerInstance.on("server-ready", (port, url) => {
      this.previewUrl = url;
      if (this.compact) this.selectPanel("preview");
      else this.showPreview = true;
      this.logToOutput(
        "System",
        `Server ready at ${url} (port ${port})`,
        "success",
      );
    });
    this.runtime.disposables.push(unsubscribe);
    const shellProcess = await webcontainerInstance.spawn("jsh", {
      terminal: { cols: terminal.cols, rows: terminal.rows },
    });
    let connected = true;
    let reported = false;
    this.runtime.disposables.push(() => {
      connected = false;
    });
    const reportConnectionFailure = (cause) => {
      if (
        !connected ||
        reported ||
        this.WebContainerInstance !== webcontainerInstance
      )
        return;
      reported = true;
      this.raiseError({
        code: "SHELL_CONNECTION_LOST",
        source: "Terminal",
        title: "Terminal connection lost",
        message:
          "The terminal is no longer responding. Save your workspace before reloading the app.",
        cause,
      });
    };
    const monitor = createRuntimeOutputMonitor((warning) => {
      if (!connected || this.WebContainerInstance !== webcontainerInstance) return;
      this.compatibilityWarning = warning;
      this.logToOutput("Compatibility", `${warning.title}: ${warning.message} ${warning.help}`, "warn");
    });
    void shellProcess.output
      .pipeTo(new WritableStream({ write: (data) => {
        terminal.write(data);
        monitor.push(data);
      } }))
      .catch(reportConnectionFailure);
    const input = shellProcess.input.getWriter();
    const data = terminal.onData((value) => {
      // Start fresh on submission/interrupt so earlier failures do not classify
      // later commands. A dismissed hint may return for a new failing command.
      if (/[\r\n\x03]/.test(value)) {
        monitor.reset();
        this.compatibilityWarning = null;
      }
      void input.write(value).catch(reportConnectionFailure);
    });
    const resize = terminal.onResize((size) => {
      try {
        shellProcess.resize(size);
      } catch (err) {
        reportConnectionFailure(err);
      }
    });
    this.runtime.disposables.push(
      () => data.dispose(),
      () => resize.dispose(),
      () => input.releaseLock(),
    );
    void shellProcess.exit
      .then((code) => {
        if (!connected) return;
        if (code !== 0)
          reportConnectionFailure(new Error(`Shell exited with code ${code}.`));
        else this.logToOutput("Terminal", "Shell session ended.");
        connected = false;
        data.dispose();
        resize.dispose();
        if (this.shellProcess === shellProcess) this.shellProcess = null;
      })
      .catch(reportConnectionFailure);
    return shellProcess;
  },

  dismissCompatibilityWarning() {
    this.compatibilityWarning = null;
  },

  toggleTerminal() {
    this.showTerminal = !this.showTerminal;
    if (this.showTerminal && this.shellProcess)
      requestAnimationFrame(() => this.fitAddon.fit());
  },
};
