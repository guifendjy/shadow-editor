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
      if (!parent) return;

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
            if (update.docChanged) {
              const newContent = update.state.doc.toString();
              const triggerAutoSave = async () => {
                try {
                  await this.WebContainerInstance.fs.writeFile(
                    `/${file.path}`,
                    newContent,
                  );
                  const modifyFiles = (f) =>
                    f.id === file.id
                      ? { ...f, isModified: true, content: newContent }
                      : f;
                  this.openTabs = this.openTabs.map(modifyFiles);
                  this.files = this.files.map(modifyFiles);
                } catch (err) {
                  console.error("Error saving file:", err);
                  this.logToOutput(
                    "File Save",
                    `Failed to save "${file.name}": ${err.message}`,
                    "error",
                  );
                }
              };
              this.$debounce(triggerAutoSave, 300)();
            }
          }),
        ],
        parent,
      });
    });
  },

  logToOutput(source, message, type = "info") {
    const timestamp = new Date().toLocaleTimeString();
    this.outputLogs = [
      ...this.outputLogs,
      {
        id: timestamp,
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
    for (const [type, exts] of Object.entries(FILE_TYPE_MAP)) {
      if (exts.includes(ext)) return type;
    }
    return "text";
  },
};
