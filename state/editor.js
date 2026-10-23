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
              this.updateFileContent(file.id, content, true);
              this.queueFileSave(file, content);
            }
          }),
        ],
        parent,
      });
    });
  },

  updateFileContent(id, content, isModified) {
    const update = f => f.id === id ? { ...f, content, isModified } : f;
    this.openTabs = this.openTabs.map(update);
    this.files = this.files.map(update);
    if (this.activeFile?.id === id) this.activeFile = update(this.activeFile);
  },

  queueFileSave(file, content) {
    let save = this.runtime.saves.get(file.id);
    if (!save) {
      save = { timer: null, chain: Promise.resolve(), content, dirty: true };
      this.runtime.saves.set(file.id, save);
    }
    clearTimeout(save.timer);
    save.content = content;
    save.dirty = true;
    save.timer = setTimeout(() => this.flushFileSave(file), 500);
  },

  flushFileSave(file) {
    const save = this.runtime.saves.get(file.id);
    if (!save) return Promise.resolve();
    if (!save.dirty) return save.chain;
    clearTimeout(save.timer);
    save.timer = null;
    const content = save.content;
    save.chain = save.chain.then(async () => {
      try {
        await this.WebContainerInstance.fs.writeFile(`/${file.path}`, content);
        if (save.content === content) {
          save.dirty = false;
          this.updateFileContent(file.id, content, false);
        }
      } catch (err) {
        this.logToOutput("File Save", `Failed to save "${file.name}": ${err.message}`, "error");
      }
    });
    return save.chain;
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
