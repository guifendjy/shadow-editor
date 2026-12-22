import panels from "./panels.js";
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

const compactLayout = () => window.matchMedia("(max-width: 767px), (max-width: 960px) and (pointer: coarse)").matches;

export default function () {
  // Keep xterm, DOM and stream objects outside reactive arrays.
  const sessions = new Map();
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
    sessions: () => sessions,
    createTerminal: () => ({ terminal: new Terminal(TERMINAL_OPTIONS), fit: new FitAddon() }),
    sessionIds: [],
    activeSession: 0,
    nextSession: 1,
    spawningShell: false,
    activeBottomTab: "terminal",
    installStatus: "",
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
    canImportFolder: "webkitdirectory" in document.createElement("input"),
    supportsFolders: typeof window.showDirectoryPicker === "function",
    diskPanelOpen: false,
    compact: compactLayout(),
    async saveCurrentProject() {
      if (this.supportsFolders) return this.saveWorkspace();
      if (await this.persistProject()) {
        this.browserSaved = true;
        setTimeout(() => { this.browserSaved = false; }, 1800);
      }
    },
    browserSaved: false,
    toggleKeyboard() {
      const input = this.Terminal.textarea;
      if (document.activeElement === input) this.Terminal.blur();
      else this.Terminal.focus();
    },
    positionActions(event) {
      const rect = event.currentTarget.getBoundingClientRect();
      const menu = document.getElementById("file-actions");
      menu.style.right = Math.max(8, window.innerWidth - rect.right) + "px";
      menu.style.top = Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 206)) + "px";
    },
    selectPanel(panel) {
      this.isMobile = panel !== "files";
      this.previewExpanded = false;
      this.showPreview = panel === "preview";
      this.showTerminal = panel === "terminal";
      if (this.showTerminal) requestAnimationFrame(() => this.fitAddon.fit());
    },
    isMobile: compactLayout(),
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
      if (this.showPreview) this.minimizePreview();
      else this.showPreview = true;
    },
    ...panels,
    handleWindowResizeEffect() {
      const cleanupKeybindings = this.installKeybindings();
      const cleanupPersistence = this.initializePersistence();
      const observer = new ResizeObserver(() => {
        if (this.runtime.terminalOpened && this.showTerminal && terminal.clientWidth && terminal.clientHeight)
          this.fitAddon.fit();
      });
      const terminal = document.getElementById("terminal-container");
      if (terminal) observer.observe(terminal);
      const handler = () => {
        const compact = compactLayout();
        if (this.compact === compact) return;
        this.compact = compact;
        this.previewExpanded = false;
        this.isMobile = compact;
        this.diskPanelOpen = false;
      };
      // Some mobile keyboards resize only the visual viewport.
      const viewport = window.visualViewport;
      const fitViewport = () => {
        if (viewport?.scale === 1) {
          document.documentElement.style.setProperty("--visible-height", viewport.height + "px");
        }
      };
      fitViewport();
      viewport?.addEventListener("resize", fitViewport);
      window.addEventListener("resize", handler);

      return () => {
        window.removeEventListener("resize", handler);
        viewport?.removeEventListener("resize", fitViewport);
        document.documentElement.style.removeProperty("--visible-height");
        observer.disconnect();
        cleanupKeybindings();
        cleanupPersistence();
      };
    },
  };
}
