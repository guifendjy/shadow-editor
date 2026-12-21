import { isFileModified } from "./project-state.js";
import uniqid from "../utils.js";
import { IGNORED_NAMES } from "./constants.js";
import { createEntry, validateEntryName } from "./entry-creation.js";
export { CREATE_ENTRY_SCRIPT, validateEntryName } from "./entry-creation.js";

// we can use props like selecteExplorerId directly inside their own modules. they will be part of the entire workspace state anyway.
export default {
  selectedExplorerId: null,

  async refreshWorkspaceFiles({
    container = this.WebContainerInstance,
    generation = this.runtime.workspaceGeneration || 0,
    isCurrent = () => true,
  } = {}) {
    const current = () =>
      this.WebContainerInstance === container &&
      (this.runtime.workspaceGeneration || 0) === generation &&
      isCurrent();
    if (!container || !current()) return false;
    const sequence = ++this.runtime.scanSequence;
    const previous = new Map(this.files.map((file) => [file.path, file]));
    const files = [];
    const scan = async (path = "", depth = 0, visible = true) => {
      const entries = await container.fs.readdir(path || "/", {
        withFileTypes: true,
      });
      if (!current() || sequence !== this.runtime.scanSequence) return;
      entries.sort(
        (a, b) =>
          Number(b.isDirectory()) - Number(a.isDirectory()) ||
          a.name.localeCompare(b.name),
      );
      for (const entry of entries) {
        if (IGNORED_NAMES.includes(entry.name)) continue;
        const currentPath = path ? `${path}/${entry.name}` : entry.name;
        const old = previous.get(currentPath);
        const directory = entry.isDirectory();
        const file = {
          id: old?.id || uniqid("fl_s"),
          path: currentPath,
          name: entry.name,
          type: directory ? "folder" : "file",
          handle: old?.handle || null,
          depth,
          isOpen: old?.isOpen || false,
          isVisible: visible,
          isModified:
            !directory &&
            isFileModified(this.runtime, currentPath, old?.isModified || false),
          viewType: old?.viewType || null,
          previewUrl: old?.previewUrl || null,
          isSupported: directory || this.isSupported(entry.name),
        };
        files.push(file);
        if (directory)
          await scan(currentPath, depth + 1, visible && file.isOpen);
      }
    };
    await scan();
    if (!current() || sequence !== this.runtime.scanSequence) return false;
    this.files = files;
    const paths = new Set(files.map((file) => file.path));
    for (const tab of [...this.openTabs]) {
      // Preserve unsaved documents if a command removes their backing file.
      if (!paths.has(tab.path) && !this.runtime.saves.get(tab.id)?.dirty)
        this.closeTab(tab);
    }
    return true;
  },

  collapseAllExplorerFolders() {
    if (!this.files.length) return;
    this.files = this.files.map((f) => {
      if (f.type === "folder") {
        return { ...f, isOpen: false };
      }
      return f;
    });
    this.updateExplorerVisibility();
  },
  handleExplorerClickAction(item) {
    this.selectExplorerItem(item);
    if (this.isFile(item)) {
      this.handleFileClick(item);
      if (this.compact) this.selectPanel("editor");
    } else if (this.compact && this.isFolder(item)) {
      this.toggleExplorerFolder(item);
    }
  },

  selectExplorerItem(item = null) {
    this.selectedExplorerId = item?.id ?? null;
  },

  toggleExplorerFolder(item, event) {
    event?.stopPropagation();
    if (!this.isFolder(item)) return;
    this.selectExplorerItem(item);
    const current = this.files.find((file) => file.id === item.id);
    if (!current) return;
    this.files = this.files.map((file) =>
      file.id === item.id ? { ...file, isOpen: !current.isOpen } : file,
    );
    this.updateExplorerVisibility();
    this.queueRecovery?.();
  },

  updateExplorerVisibility() {
    const byPath = new Map(this.files.map((file) => [file.path, file]));
    this.files = this.files.map((file) => {
      const parts = file.path.split("/");
      parts.pop();
      let visible = true;
      while (parts.length) {
        if (!byPath.get(parts.join("/"))?.isOpen) visible = false;
        parts.pop();
      }
      return { ...file, isVisible: visible };
    });
  },

  expandExplorerPath(path) {
    this.files = this.files.map((file) =>
      file.type === "folder" &&
      (file.path === path || path.startsWith(`${file.path}/`))
        ? { ...file, isOpen: true }
        : file,
    );
    this.updateExplorerVisibility();
  },

  focusEntryInput() {
    this.isMobile = false;
    if (this.entryCreation)
      this.expandExplorerPath(this.entryCreation.parentPath);
    // The sidebar and input may be queued for rendering by Shadow Realm.
    const draftId = this.entryCreation?.id;
    const container = this.WebContainerInstance;
    const generation = this.runtime.workspaceGeneration || 0;
    let attempts = 0;
    const focus = () => {
      if (
        !this.entryCreation ||
        this.entryCreation.id !== draftId ||
        this.WebContainerInstance !== container ||
        (this.runtime.workspaceGeneration || 0) !== generation
      )
        return;
      const input = document.querySelector("[data-entry-input]");
      if (input) {
        input.focus();
        input.scrollIntoView({ block: "nearest" });
      } else if (++attempts < 12) requestAnimationFrame(focus);
    };
    requestAnimationFrame(focus);
  },

  createWorkspaceEntry(directory = false) {
    if (!this.WebContainerInstance || this.loadingWorkspace) return;
    if (this.entryCreation) {
      this.focusEntryInput();
      return;
    }
    const selected = this.files.find(
      (file) => file.id === this.selectedExplorerId,
    );
    const parentPath =
      selected?.type === "folder"
        ? selected.path
        : selected?.path.split("/").slice(0, -1).join("/") || "";
    const parent = this.files.find(
      (file) => file.path === parentPath && file.type === "folder",
    );
    this.entryCreation = {
      id: crypto.randomUUID(),
      workspaceGeneration: this.runtime.workspaceGeneration || 0,
      kind: directory ? "folder" : "file",
      parentPath,
      parentId: parent?.id ?? null,
      depth: parent ? parent.depth + 1 : 0,
      name: "",
      error: "",
      pending: false,
    };
    this.focusEntryInput();
  },

  updateEntryName(event) {
    if (!this.entryCreation || this.entryCreation.pending) return;
    this.entryCreation = {
      ...this.entryCreation,
      name: event.target.value,
      error: "",
    };
  },

  handleEntryKeydown(event) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.cancelWorkspaceEntry();
    } else if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      void this.confirmWorkspaceEntry();
    }
  },

  cancelWorkspaceEntry() {
    if (this.entryCreation?.pending) return;
    const parentId = this.entryCreation?.parentId;
    const container = this.WebContainerInstance;
    const generation = this.runtime.workspaceGeneration || 0;
    this.runtime.entryOperation = null;
    this.entryCreation = null;
    requestAnimationFrame(() => {
      if (
        container === this.WebContainerInstance &&
        generation === (this.runtime.workspaceGeneration || 0) &&
        !this.entryCreation
      )
        document
          .getElementById(parentId ? `explorer-${parentId}` : "explorer-root")
          ?.focus();
    });
  },

  handleExplorerKeydown(event, item) {
    if (event.target !== event.currentTarget || event.isComposing) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      this.handleExplorerClickAction(item);
    }
    if (
      this.isFolder(item) &&
      (event.key === "ArrowRight" || event.key === "ArrowLeft")
    ) {
      event.preventDefault();
      const open = this.files.find((file) => file.id === item.id)?.isOpen;
      if ((event.key === "ArrowRight") !== open)
        this.toggleExplorerFolder(item);
    }
  },

  async confirmWorkspaceEntry(event) {
    event?.preventDefault();
    const draft = this.entryCreation;
    if (!draft || draft.pending) return;
    const container = this.WebContainerInstance;
    const generation = this.runtime.workspaceGeneration || 0;
    const operation = {};
    const workspaceCurrent = () =>
      this.WebContainerInstance === container &&
      (this.runtime.workspaceGeneration || 0) === generation;
    const operationCurrent = () =>
      workspaceCurrent() && this.runtime.entryOperation === operation;
    const draftCurrent = () =>
      operationCurrent() && this.entryCreation?.id === draft.id;
    const report = (code, title, message, cause) =>
      this.raiseError({ code, source: "Explorer", title, message, cause });

    if (!container || draft.workspaceGeneration !== generation) {
      report(
        "WORKSPACE_UNAVAILABLE",
        "Workspace changed",
        "Cancel this entry and select a destination in the current workspace.",
      );
      return;
    }
    const error = validateEntryName(draft.name);
    const path = draft.parentPath
      ? `${draft.parentPath}/${draft.name}`
      : draft.name;
    if (error || this.files.some((file) => file.path === path)) {
      const message =
        error || "A file or folder with this name already exists.";
      this.entryCreation = { ...draft, error: message };
      report("ENTRY_CREATE_FAILED", "Item could not be created", message);
      this.focusEntryInput();
      return;
    }
    this.runtime.entryOperation = operation;
    this.entryCreation = { ...draft, pending: true, error: "" };
    const result = await createEntry(container, draft);
    if (!draftCurrent()) return;
    if (result.status === "created") this.queueRecovery?.();
    if (result.outputError)
      this.logToOutput(
        "Explorer",
        "Creation output was unavailable; the process exit determined the result.",
        "warn",
      );

    if (result.status !== "created") {
      if (result.status === "unknown") {
        // A lost exit result cannot establish whether the mutation happened.
        // Retire the draft instead of inviting an automatic retry.
        this.entryCreation = null;
        report(
          "ENTRY_CREATE_UNCONFIRMED",
          "Creation result unavailable",
          `Check the explorer for "${draft.name}" before trying again.`,
          result.cause,
        );
        try {
          await this.refreshWorkspaceFiles({
            container,
            generation,
            isCurrent: operationCurrent,
          });
        } catch {
          /* The unconfirmed result remains the relevant error. */
        }
      } else {
        this.entryCreation = {
          ...draft,
          pending: false,
          error: result.message,
        };
        report(
          "ENTRY_CREATE_FAILED",
          "Item could not be created",
          result.message,
        );
        this.focusEntryInput();
      }
      return;
    }

    let item;
    try {
      await this.refreshWorkspaceFiles({
        container,
        generation,
        isCurrent: draftCurrent,
      });
      if (!draftCurrent()) return;
      item = this.files.find((file) => file.path === path);
      if (!item) {
        await this.refreshWorkspaceFiles({
          container,
          generation,
          isCurrent: draftCurrent,
        });
        if (!draftCurrent()) return;
        item = this.files.find((file) => file.path === path);
      }
      if (!item)
        throw new Error("The created item could not be found in the explorer.");
    } catch (cause) {
      if (!draftCurrent()) return;
      this.entryCreation = null;
      report(
        "EXPLORER_REFRESH_FAILED",
        "Item created, explorer unavailable",
        `"${draft.name}" was created, but the explorer could not refresh. Avoid creating it again.`,
        cause,
      );
      return;
    }
    if (!draftCurrent()) return;
    this.entryCreation = null;
    this.clearError("ENTRY_CREATE_FAILED");
    this.selectExplorerItem(item);
    this.expandExplorerPath(draft.kind === "folder" ? path : draft.parentPath);
    const canOpen = () => operationCurrent() && this.entryCreation === null;
    if (draft.kind === "folder") {
      requestAnimationFrame(() => {
        if (canOpen() && this.selectedExplorerId === item.id)
          document.getElementById(`explorer-${item.id}`)?.focus();
      });
      return;
    }
    // Editor opening is a distinct step. Its failure never changes a draft.
    try {
      const opened = await this.openFile(item, true, { isCurrent: canOpen });
      if (this.compact && opened !== false && canOpen()) this.selectPanel("editor");
      if (opened === false && canOpen())
        report(
          "ENTRY_OPEN_FAILED",
          "File created, editor unavailable",
          `"${draft.name}" exists. Open it again from the explorer.`,
        );
    } catch (cause) {
      if (canOpen())
        report(
          "ENTRY_OPEN_FAILED",
          "File created, editor unavailable",
          `"${draft.name}" exists. Open it again from the explorer.`,
          cause,
        );
    }
  },
};
