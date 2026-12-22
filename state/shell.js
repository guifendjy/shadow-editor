import { normalizeProject } from "./storage-status.js";
import { flatten } from "./disk-reconcile.js";
import { createProject, initializeFileStates } from "./project-state.js";
import { WebContainer } from "@webcontainer/api";
import { createRuntimeOutputMonitor, missingTypeScriptWasm } from "./runtime-compatibility.js";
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
        await this.connectPreview?.(this.WebContainerInstance);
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
        if (projectOptions.importedFolder) this.project = { ...this.project, importedFolder: projectOptions.importedFolder };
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
        if (fileSystemTree?.["package.json"]?.file && !this.diskConflicts.length)
          void this.installDependencies(fileSystemTree);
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
    this.runtime.importedTree = null;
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
    const pool = this.sessions?.();
    const process = pool?.size ? null : this.shellProcess;
    if (pool) {
      for (const session of pool.values()) this.disposeSession(session);
      pool.clear();
    }
    this.spawningShell = false;
    this.sessionIds = [];
    this.activeSession = 0;
    this.nextSession = 1;
    this.installStatus = "";
    const watcher = this.runtime.watcher;
    const disposables = this.runtime.disposables.splice(0);

    this.WebContainerInstance = null;
    this.shellProcess = null;
    this.runtime.watcher = null;
    this.resetPreview?.();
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
    this.activeBottomTab = "terminal";
    this.showTerminal = this.project.origin !== "empty" || this.runtime.restoring;
    await this.addSession(true);
    await this.setupFileSystemWatcher();
    this.logToOutput("Terminal", "Shell connected.", "success");
  },

  async addSession(first = false) {
    if (this.spawningShell || !this.WebContainerInstance) return;
    const root = document.getElementById("terminal-container");
    if (!root) throw new Error("Terminal element is unavailable.");
    const container = this.WebContainerInstance;
    const id = this.nextSession++;
    const { terminal, fit } = first && !this.runtime.terminalOpened
      ? { terminal: this.Terminal, fit: this.fitAddon } : this.createTerminal();
    const host = document.createElement("div");
    host.style.height = "100%";
    const session = { id, host, terminal, fit, dispose: [] };
    this.spawningShell = true;
    try {
      root.append(host);
      terminal.loadAddon(fit);
      terminal.open(host);
      this.runtime.terminalOpened = true;
      if (root.clientWidth && root.clientHeight) fit.fit();
      if (first) terminal.writeln("\x1b[1;36mShadow\x1b[0m  Have a great coding session!\r\n");
      session.process = await this.startShell(container, terminal, session, first);
      if (this.WebContainerInstance !== container) {
        this.disposeSession(session);
        return;
      }
      this.sessions().set(id, session);
      this.sessionIds = [...this.sessions().keys()];
      this.switchSession(id);
    } catch (error) {
      this.disposeSession(session);
      if (first) throw error;
      this.raiseError({ code: "SHELL_BOOT_FAILED", source: "Terminal", title: "Could not open terminal", message: error.message, cause: error });
    } finally {
      if (this.WebContainerInstance === container) this.spawningShell = false;
    }
  },

  switchSession(id) {
    const selected = this.sessions().get(id);
    if (!selected) return;
    this.activeBottomTab = "terminal";
    this.activeSession = id;
    for (const session of this.sessions().values()) session.host.hidden = session !== selected;
    this.Terminal = selected.terminal;
    this.fitAddon = selected.fit;
    this.shellProcess = selected.process;
    const tab = document.querySelector(".session-tabs");
    if (tab && id === this.sessionIds.at(-1)) requestAnimationFrame(() => { tab.scrollLeft = tab.scrollWidth; });
    requestAnimationFrame(() => {
      if (selected.host.clientWidth && selected.host.clientHeight) selected.fit.fit();
    });
  },

  disposeSession(session) {
    for (const release of session.dispose.splice(0)) {
      try { release(); } catch { /* The stream may already be closed. */ }
    }
    try { session.process?.kill(); } catch { /* Already exited. */ }
    session.terminal.dispose();
    session.host.remove();
  },

  closeSession() {
    const pool = this.sessions();
    if (pool.size < 2 || this.spawningShell) return;
    const session = pool.get(this.activeSession);
    if (session.process && !window.confirm("Close terminal " + session.id + " and stop its running command?")) return;
    pool.delete(session.id);
    this.disposeSession(session);
    this.sessionIds = [...pool.keys()];
    this.switchSession(this.sessionIds.at(-1));
  },

  async startShell(webcontainerInstance, terminal, session = null, first = true) {
    if (first) {
      const unsubscribe = webcontainerInstance.on("server-ready", (port, url) => {
        this.resetPreview(url);
        if (this.compact) this.selectPanel("preview");
        else this.showPreview = true;
        this.logToOutput(
          "System",
          `Server ready at ${url} (port ${port})`,
          "success",
        );
      });
      this.runtime.disposables.push(unsubscribe);
    }
    const releases = session?.dispose || this.runtime.disposables;
    const shellProcess = await webcontainerInstance.spawn("jsh", {
      terminal: { cols: terminal.cols, rows: terminal.rows },
    });
    let connected = true;
    let reported = false;
    releases.push(() => {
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
    releases.push(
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
        if (session) {
          session.process = null;
          terminal.writeln("\r\nSession ended. Tap + to open another.");
        }
        if (this.shellProcess === shellProcess) this.shellProcess = null;
      })
      .catch(reportConnectionFailure);
    return shellProcess;
  },

  async installDependencies(tree) {
    const container = this.WebContainerInstance;
    const current = () => this.WebContainerInstance === container;
    try {
      const raw = tree["package.json"].file.contents;
      const pkg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
      if (!["dependencies", "devDependencies", "optionalDependencies"].some(key => Object.keys(pkg[key] || {}).length) && !pkg.workspaces) return;
      if ((pkg.packageManager && !pkg.packageManager.startsWith("npm@")) ||
          ["yarn.lock", "pnpm-lock.yaml", "bun.lock", "bun.lockb"].some(key => tree[key])) {
        this.installStatus = "Use this project's package manager to install dependencies.";
        return;
      }
      this.installStatus = "Installing dependencies…";
      const command = tree["package-lock.json"] || tree["npm-shrinkwrap.json"] ? "ci" : "install";
      const install = async (...extra) => {
        const task = await container.spawn("npm", [command, "--ignore-scripts", "--no-save", "--no-audit", "--no-fund", "--no-progress", ...extra]);
        if (!current()) { task.kill(); return {}; }
        let tail = "";
        const read = task.output.pipeTo(new WritableStream({ write: data => {
          if (!current()) return;
          const text = data.replace(/\x1b\[[0-9;]*m/g, "");
          tail = (tail + text).slice(-8192);
          if (text.trim()) this.logToOutput("npm", text);
        }}));
        const [code] = await Promise.all([task.exit, read]);
        return { code, tail };
      };
      let result = await install();
      if (!current()) return;
      const groups = [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies, pkg.peerDependencies];
      // Preserve explicit TypeScript choices, lockfiles and workspace resolution.
      const retry = result.code && missingTypeScriptWasm(result.tail) && command === "install" &&
        groups.some(group => group?.minibum) && !groups.some(group => group?.typescript) &&
        !pkg.overrides && !pkg.workspaces;
      if (retry) {
        this.installStatus = "Retrying with TypeScript 7.0.2…";
        this.logToOutput("npm", this.installStatus);
        result = await install("typescript@7.0.2");
        if (!current()) return;
      }
      if (result.code) {
        if (missingTypeScriptWasm(result.tail)) this.logToOutput("npm", "TypeScript 7.1.2 is unavailable in this WebContainer. Check your TypeScript constraints and lockfile.", "error");
        throw new Error("npm " + command + " exited with code " + result.code);
      }
      this.installStatus = retry ? "Dependencies ready · TypeScript 7.0.2 · scripts skipped" : "Dependencies ready · install scripts skipped";
      this.logToOutput("npm", this.installStatus, "success");
    } catch (error) {
      if (!current()) return;
      this.installStatus = "Install failed · see Output";
      this.logToOutput("npm", error.message, "error");
    }
  },

  dismissCompatibilityWarning() {
    this.compatibilityWarning = null;
  },

  sendTerminalKey(key) {
    if (!this.shellProcess || !this.showTerminal) return;
    const prefix = this.Terminal.modes.applicationCursorKeysMode ? "\x1bO" : "\x1b[";
    const keys = { up: prefix + "A", down: prefix + "B", right: prefix + "C", left: prefix + "D",
      enter: "\r", escape: "\x1b", tab: "\t", space: " ", interrupt: "\x03" };
    if (Object.hasOwn(keys, key)) this.Terminal.input(keys[key], true);
  },

  toggleTerminal() {
    this.showTerminal = !this.showTerminal;
    if (this.showTerminal && this.shellProcess)
      requestAnimationFrame(() => this.fitAddon.fit());
  },
};
