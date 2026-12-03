import diskSyncModule from "./disk-sync.js";
import storageModule from "./storage-status.js";
import iconModule from "./icons.js";
import persistenceModule from "./persistence.js";
import { TERMINAL_OPTIONS } from "./constants.js";
import explorerModule from "./explorer.js";
import commandModule from "./commands.js";
import errorModule from "./errors.js";
import workspaceModule from "./workspace.js";
import shellModule from "./shell.js";
import tabsModule from "./tabs.js";
import editorModule from "./editor.js";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";

export default function () {
  return {
    // 1. Initial Local State Signatures
    runtime: {
      boot: null,
      workspaceGeneration: 0,
      entryOperation: null,
      watcher: null,
      terminalOpened: false,
      disposables: [],
      saves: new Map(),
      fileStates: new Map(),
      diskSaveInProgress: false,
      recoveryVersion: 0,
      persistedVersion: -1,
      storedRevision: 0,
      recoveryInFlight: null,
      recoveryTimer: null,
      restoring: false,
      opening: new Map(),
      openSequence: 0,
      syncing: new Set(),
      scanSequence: 0,
    },
    entryCreation: null,
    keybindingOverrides: {},
    ERROR: null,
    compatibilityWarning: null,
    mode: null,
    project: null,
    isAppReady: false,
    WebContainerInstance: null,
    Terminal: new Terminal(TERMINAL_OPTIONS), // Instantiated safely inside constructor limits
    shellProcess: null,
    fitAddon: new FitAddon(),
    outputLogs: [],
    workspaceName: "shadow-project-01",
    EditorInstances: {},
    files: [],
    activeFile: null,
    openTabs: [],
    loadingWorkspace: false,
    clickTimer: null,
    isMobile: window.innerWidth < 768,
    showTerminal: false,
    showPreview: false,
    previewUrl: null,
    draggedId: null,
    dropTargetId: null,

    // 2. Structural Composition
    ...errorModule,
    ...iconModule,
    ...persistenceModule,
    ...diskSyncModule,
    ...storageModule,
    ...workspaceModule,
    ...shellModule,
    ...editorModule,
    ...tabsModule,
    ...explorerModule,
    ...commandModule,

    // 3. Independent Window Context Methods
    togglePreview() {
      this.showPreview = !this.showPreview;
    },
    refreshPreview() {
      const iframe = document.getElementById("preview-iframe");
      if (!iframe || !iframe.src || !this.previewUrl) return;
      let url = new URL(iframe.src);
      url.searchParams.set("t", Date.now());
      iframe.src = url.toString();
      this.logToOutput("System", "Preview refreshed.", "info");
    },
    handleWindowResizeEffect() {
      const cleanupKeybindings = this.installKeybindings();
      const cleanupPersistence = this.initializePersistence();
      const observer = new ResizeObserver(() => {
        if (this.runtime.terminalOpened && this.showTerminal)
          this.fitAddon.fit();
      });
      const terminal = document.getElementById("terminal-container");
      if (terminal) observer.observe(terminal);
      const handler = this.$throttle(
        (e) => (this.isMobile = e.target.innerWidth < 768),
        250,
      );
      window.addEventListener("resize", handler);

      return () => {
        window.removeEventListener("resize", handler);
        observer.disconnect();
        cleanupKeybindings();
        cleanupPersistence();
      };
    },
  };
}
