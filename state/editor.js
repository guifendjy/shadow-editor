import { recordContent, isFileModified } from "./project-state.js";
import { EditorView, basicSetup } from "codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { oneDark } from "@codemirror/theme-one-dark";
import { autocompletion, closeBrackets } from "@codemirror/autocomplete";
import {
  SUPPORTED_EXTENSIONS,
  FILE_TYPE_MAP,
  FILE_MIMETYPE_MAP,
} from "./constants.js";

export default {
  async syncFileContent(path) {
    const container = this.WebContainerInstance;
    const generation = this.runtime.workspaceGeneration || 0;
    const current = () => container === this.WebContainerInstance && generation === (this.runtime.workspaceGeneration || 0);
    if (!container) return;
    const tab = this.openTabs.find((file) => file.path === path);
    const pending = () => [...this.runtime.saves.values()].some(save =>
      save.dirty && (save.file?.path === path || (tab && this.runtime.saves.get(tab.id) === save)));
    if (pending()) return;
    const revision = this.runtime.fileStates?.get(path)?.revision;
    try {
      const content = await container.fs.readFile(path, tab?.viewType === "text" ? "utf-8" : undefined);
      if (!current() || pending() || this.runtime.fileStates?.get(path)?.revision !== revision) return;
      recordContent(this.runtime, path, content, { inRuntime: true });
      if (!tab || tab.viewType !== "text" || !this.openTabs.some(file => file.id === tab.id)) {
        this.refreshModifiedFlags();
        return;
      }
      const editor = this.EditorInstances[tab.id];
      if (editor && editor.state.doc.toString() !== content) {
        this.runtime.syncing.add(tab.id);
        try {
          editor.dispatch({
            changes: { from: 0, to: editor.state.doc.length, insert: content },
          });
        } finally {
          this.runtime.syncing.delete(tab.id);
        }
      }
      this.updateFileContent(tab.id, content, false);
    } catch (err) {
      if (current() && err.code !== "ENOENT")
        this.logToOutput("File Sync", err.message, "error");
    }
  },

  instantiateEditor(file) {
    if (file.viewType !== "text") return;

    requestAnimationFrame(() => {
      const parent = document.getElementById(file.id);
      if (!parent || this.EditorInstances[file.id] || !this.openTabs.some(tab => tab.id === file.id)) return;

      this.EditorInstances[file.id] = new EditorView({
        doc: file.content,
        extensions: [
          basicSetup,
          closeBrackets(),
          autocompletion(),
          javascript(),
          oneDark,
          EditorView.theme(
            {
              "&": {
                backgroundColor: "transparent !important",
                height: "100%",
                outline: "none !important",
              },
              ".cm-gutters": {
                backgroundColor: "transparent !important",
                border: "none",
                color: "#5c6370",
              },
              ".cm-scroller": { overflow: "auto" },
            },
            { dark: true },
          ),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !this.runtime.syncing.has(file.id)) {
              const content = update.state.doc.toString();
              this.queueFileSave(file, content);
            }
          }),
        ],
        parent,
      });
    });
  },

  updateFileContent(id, content, isModified) {
    const file = this.openTabs.find(f => f.id === id) || this.files.find(f => f.id === id);
    if (file && isModified) recordContent(this.runtime, file.path, content);
    const update = f => f.id === id
      ? { ...f, content, isModified: isFileModified(this.runtime, f.path, isModified) }
      : f;
    this.openTabs = this.openTabs.map(update);
    this.files = this.files.map(update);
    if (this.activeFile?.id === id) this.activeFile = update(this.activeFile);
  },

  queueFileSave(file, content) {
    recordContent(this.runtime, file.path, content);
    this.updateFileContent(file.id, content, true);
    if (this.project) this.project = { ...this.project, updatedAt: Date.now() };
    let save = this.runtime.saves.get(file.id);
    if (!save) {
      // dirty describes a pending runtime write, never the disk-save marker.
      save = { file: { id: file.id, path: file.path, name: file.name }, timer: null, chain: Promise.resolve(), content, dirty: true };
      this.runtime.saves.set(file.id, save);
    }
    clearTimeout(save.timer);
    save.content = content;
    save.dirty = true;
    save.timer = setTimeout(() => this.flushFileSave(file), 500);
    this.queueRecovery?.();
  },

  flushFileSave(file) {
    const save = this.runtime.saves.get(file.id);
    if (!save) return Promise.resolve();
    if (!save.dirty) return save.chain;
    clearTimeout(save.timer);
    save.timer = null;
    const content = save.content;
    const revision = this.runtime.fileStates?.get(file.path)?.revision;
    const container = this.WebContainerInstance;
    const generation = this.runtime.workspaceGeneration || 0;
    const current = () => container === this.WebContainerInstance && generation === (this.runtime.workspaceGeneration || 0);
    save.chain = save.chain.then(async () => {
      if (!current()) return;
      try {
        await container.fs.writeFile(`/${file.path}`, content);
        if (!current()) return;
        const state = this.runtime.fileStates?.get(file.path);
        if (state) state.runtimeRevision = revision;
        if (save.content === content && state?.revision === revision) {
          save.dirty = false;
          this.updateFileContent(file.id, content, false);
          this.clearError(`FILE_SAVE_FAILED:${file.path}`);
        }
      } catch (err) {
        if (!current()) return;
        this.raiseError({ code: `FILE_SAVE_FAILED:${file.path}`, source: "File Save", title: "Your changes could not be saved", message: `Keep this workspace open. Changes to "${file.name}" are still unsaved. Try editing again or saving the workspace.`, cause: err });
      }
    });
    return save.chain;
  },

  refreshModifiedFlags() {
    this.diskPending = !this.project?.directoryHandle || !!this.diskConflicts?.length ||
      [...(this.runtime.fileStates?.values() || [])].some(state => state.deleted || state.diskRevision !== state.revision);
    const update = file => {
      const isModified = isFileModified(this.runtime, file.path, file.isModified);
      return isModified === file.isModified ? file : { ...file, isModified };
    };
    this.files = this.files.map(update);
    this.openTabs = this.openTabs.map(update);
    if (this.activeFile) this.activeFile = update(this.activeFile);
  },

  logToOutput(source, message, type = "info") {
    if (message === undefined) { message = source; source = "System"; }
    const timestamp = new Date().toLocaleTimeString();
    this.outputLogs = [
      ...this.outputLogs.slice(-499),
      {
        id: crypto.randomUUID(),
        type,
        source,
        message: `[${timestamp}] [${source}] ${message}`,
      },
    ];
  },

  isFile: (item) => item.type === "file",
  isFolder: (item) => item.type === "folder",
  getMimeType: (name) =>
    FILE_MIMETYPE_MAP[name.split(".").pop().toLowerCase()] ||
    "application/octet-stream",

  isSupported: (name) =>
    SUPPORTED_EXTENSIONS.includes(name.split(".").pop().toLowerCase()),

  getFileType(name) {
    const ext = name.split(".").pop().toLowerCase();

    for (const [type, extensions] of Object.entries(FILE_TYPE_MAP)) {
      if (extensions.includes(ext)) return type;
    }

    if (SUPPORTED_EXTENSIONS.includes(ext)) {
      return "text";
    }

    return "unsupported";
  },
};
