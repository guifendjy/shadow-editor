import { ENV_MODES, IGNORED_NAMES } from "./constants.js";
import uniqid from "../utils.js";

export default {
  async openWorkspaceFromDevice() {
    if (this.loadingWorkspace || this.WebContainerInstance) return;
    try {
      if (!window.showDirectoryPicker) throw new Error("Opening a local folder requires a browser with File System Access support.");
      this.loadingWorkspace = true;

      const dirHandle = await window.showDirectoryPicker();
      const scannedFiles = await this.generateWorkspaceData(dirHandle);
      this.workspaceName = dirHandle.name;
      this.files = scannedFiles.files;
      await this.initWorkspace(scannedFiles.webContainerTree, "WORKSPACE");
    } catch (err) {
      if (err.name === "AbortError") return;
      this.logToOutput(
        "Workspace",
        `Access denied or cancelled: ${err.message}`,
        "error",
      );
      console.error(`Access denied or cancelled: ${err.message}`);
    } finally {
      this.loadingWorkspace = false;
    }
  },

  async generateWorkspaceData(dirHandle) {
    const files = [];
    const webContainerTree = Object.create(null);

    const scan = async (handle, treeNode, path = "", depth = 0) => {
      const entries = [];
      for await (const entry of handle.values()) {
        entries.push(entry);
      }

      entries.sort((a, b) =>
        a.kind === b.kind
          ? a.name.localeCompare(b.name)
          : a.kind === "directory"
            ? -1
            : 1,
      );

      // new version
      for (const entry of entries) {
        if (IGNORED_NAMES.includes(entry.name)) continue;

        const currentPath = path ? `${path}/${entry.name}` : entry.name;

        const id = uniqid("fl_s-");

        files.push({
          id,
          path: currentPath,
          name: entry.name,
          type: entry.kind === "directory" ? "folder" : "file",
          handle: entry,
          depth,
          isOpen: false,
          isVisible: depth === 0,
          isModified: false,
          viewType: null,
          previewUrl: null,
          isSupported:
            entry.kind === "directory" || this.isSupported(entry.name),
        });

        if (entry.kind === "directory") {
          treeNode[entry.name] = { directory: Object.create(null) };

          await scan(
            entry,
            treeNode[entry.name].directory,
            currentPath,
            depth + 1,
          );
        } else {
          const file = await entry.getFile();

          treeNode[entry.name] = {
            file: {
              contents: new Uint8Array(await file.arrayBuffer()),
            },
          };
        }
      }
    };

    await scan(dirHandle, webContainerTree);
    return { files, webContainerTree };
  },

  async createWorkspaceEntry(directory = false) {
    if (!this.WebContainerInstance) return;
    const path = window.prompt(directory ? "New folder path" : "New file path");
    if (!path) return;
    if (path.startsWith("/") || path.split("/").some(part => !part || part === "." || part === ".." || IGNORED_NAMES.includes(part))) {
      this.logToOutput("Workspace", "Choose a relative path without empty, ignored, or parent segments.", "error");
      return;
    }
    try {
      if (this.files.some(file => file.path === path)) throw new Error("That path already exists.");
      if (directory) await this.WebContainerInstance.fs.mkdir(path, { recursive: true });
      else {
        const parent = path.split("/").slice(0, -1).join("/");
        if (parent) await this.WebContainerInstance.fs.mkdir(parent, { recursive: true });
        await this.WebContainerInstance.fs.writeFile(path, "");
      }
      await this.refreshWorkspaceFiles();
      if (!directory) await this.openFile(this.files.find(file => file.path === path), true);
    } catch (err) {
      this.logToOutput("Workspace", err.message, "error");
    }
  },

  async saveWorkspace() {
    if (this.loadingWorkspace || !this.WebContainerInstance) return;
    try {
      if (!window.showDirectoryPicker) throw new Error("Saving requires a browser with File System Access support.");
      // The explicit Save action selects the destination and requests write access.
      const destination = await window.showDirectoryPicker({ mode: "readwrite" });
      this.loadingWorkspace = true;
      await Promise.all(this.openTabs.map(tab => this.flushFileSave(tab)));
      if ([...this.runtime.saves.values()].some(save => save.dirty)) throw new Error("Resolve failed file saves before exporting the workspace.");
      const copy = async (handle, path = "") => {
        const entries = await this.WebContainerInstance.fs.readdir(path || "/", { withFileTypes: true });
        for (const entry of entries) {
          if (IGNORED_NAMES.includes(entry.name)) continue;
          const childPath = path ? `${path}/${entry.name}` : entry.name;
          if (entry.isDirectory()) await copy(await handle.getDirectoryHandle(entry.name, { create: true }), childPath);
          else {
            const data = await this.WebContainerInstance.fs.readFile(childPath);
            const file = await handle.getFileHandle(entry.name, { create: true });
            const writer = await file.createWritable();
            try { await writer.write(data); await writer.close(); }
            catch (err) { await writer.abort().catch(() => {}); throw err; }
          }
        }
      };
      await copy(destination);
      this.hasSavedWorkspace = true;
      this.logToOutput("Workspace", "Files saved to the selected folder. Existing unrelated files were kept.", "success");
    } catch (err) {
      if (err.name !== "AbortError") this.logToOutput("Workspace", `Save failed: ${err.message}`, "error");
    } finally {
      this.loadingWorkspace = false;
    }
  },

  async bootFromTemplate(name) {
    if (this.loadingWorkspace || this.WebContainerInstance) return;
    const packageFile = data => ({ file: { contents: JSON.stringify(data, null, 2) } });
    const templates = {
      "node-basic": {
        "package.json": packageFile({ name: "node-basic", private: true, type: "module", scripts: { start: "node index.js" } }),
        "index.js": { file: { contents: 'import { createServer } from "node:http";\ncreateServer((req, res) => { res.setHeader("Content-Type", "text/plain"); res.end("Hello from Shadow Code!"); }).listen(3000, "0.0.0.0");\n' } },
      },
      "vite-react": {
        "package.json": packageFile({ name: "vite-react", private: true, type: "module", scripts: { dev: "vite --host 0.0.0.0" }, dependencies: { vite: "^8.0.12", react: "^19.0.0", "react-dom": "^19.0.0" } }),
        "index.html": { file: { contents: '<!doctype html><html lang="en"><head><meta charset="UTF-8"><title>React workspace</title></head><body><div id="root"></div><script type="module" src="/src.jsx"></script></body></html>' } },
        "src.jsx": { file: { contents: 'import React from "react";\nimport { createRoot } from "react-dom/client";\ncreateRoot(document.getElementById("root")).render(<h1>Hello from Shadow Code!</h1>);\n' } },
      },
    };
    if (!Object.hasOwn(templates, name)) throw new Error(`Unknown template: ${name}`);
    await this.initWorkspace(templates[name], "TEMPLATE");
    this.logToOutput("Template", name === "node-basic" ? "Run npm start in the terminal." : "Run npm install, then npm run dev in the terminal.");
    this.showTerminal = true;
    requestAnimationFrame(() => this.fitAddon.fit());
  },

  async refreshWorkspaceFiles() {
    const sequence = ++this.runtime.scanSequence;
    const previous = new Map(this.files.map(file => [file.path, file]));
    const files = [];
    const scan = async (path = "", depth = 0, visible = true) => {
      const entries = await this.WebContainerInstance.fs.readdir(path || "/", { withFileTypes: true });
      entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (IGNORED_NAMES.includes(entry.name)) continue;
        const currentPath = path ? `${path}/${entry.name}` : entry.name;
        const old = previous.get(currentPath);
        const directory = entry.isDirectory();
        const file = {
          id: old?.id || uniqid("fl_s"), path: currentPath, name: entry.name,
          type: directory ? "folder" : "file", handle: old?.handle || null,
          depth, isOpen: old?.isOpen || false, isVisible: visible,
          isModified: old?.isModified || false, viewType: old?.viewType || null,
          previewUrl: old?.previewUrl || null, isSupported: directory || this.isSupported(entry.name),
        };
        files.push(file);
        if (directory) await scan(currentPath, depth + 1, visible && file.isOpen);
      }
    };
    await scan();
    if (sequence !== this.runtime.scanSequence) return;
    this.files = files;
    const paths = new Set(files.map(file => file.path));
    for (const tab of [...this.openTabs]) {
      // Preserve unsaved documents if a command removes their backing file.
      if (!paths.has(tab.path) && !this.runtime.saves.get(tab.id)?.dirty) this.closeTab(tab);
    }
  },

  async setupFileSystemWatcher() {
    this.runtime.watcher?.close();
    let timer;
    this.runtime.watcher = this.WebContainerInstance.fs.watch("/", { recursive: true }, (event, filename) => {
      if (!filename) return;
      const path = String(filename).replace(/^\/+/, "");
      if (path.split("/").some(name => IGNORED_NAMES.includes(name))) return;
      if (event === "rename") {
        clearTimeout(timer);
        timer = setTimeout(() => {
          void this.refreshWorkspaceFiles().catch(err => this.logToOutput("Workspace", err.message, "error"));
        }, 100);
      }
      if (event === "change") void this.syncFileContent(path);
    });
    this.runtime.disposables.push(() => clearTimeout(timer));
  },

  async syncFileContent(path) {
    const tab = this.openTabs.find(file => file.path === path);
    if (!tab || tab.viewType !== "text" || this.runtime.saves.get(tab.id)?.dirty) return;
    try {
      const content = await this.WebContainerInstance.fs.readFile(path, "utf-8");
      if (!this.openTabs.some(file => file.id === tab.id) || this.runtime.saves.get(tab.id)?.dirty) return;
      const editor = this.EditorInstances[tab.id];
      if (editor && editor.state.doc.toString() !== content) {
        this.runtime.syncing.add(tab.id);
        try {
          editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: content } });
        } finally {
          this.runtime.syncing.delete(tab.id);
        }
      }
      this.updateFileContent(tab.id, content, false);
    } catch (err) {
      if (err.code !== "ENOENT") this.logToOutput("File Sync", err.message, "error");
    }
  },
};
