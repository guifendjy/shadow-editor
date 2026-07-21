import { ENV_MODES, IGNORED_NAMES } from "./constants.js";
import uniqid from "../utils";

export default {
  async openWorkspaceFromDevice() {
    try {
      this.loadingWorkspace = true;
      this.files = [];

      const dirHandle = await window.showDirectoryPicker();
      const scannedFiles = await this.generateWorkspaceData(dirHandle);
      await this.initWorkspace(scannedFiles.webContainerTree, "WORKSPACE");

      this.workspaceName = dirHandle.name;
      this.files = scannedFiles.files;
    } catch (err) {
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
    const webContainerTree = {};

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
            entry.kind === "directory" ? true : this.isSupported(entry.name),
        });

        if (entry.kind === "directory") {
          treeNode[entry.name] = { directory: {} };
          await scan(
            entry,
            treeNode[entry.name].directory,
            currentPath,
            depth + 1,
          );
        } else {
          const filePromises = entries
            .filter((e) => e.kind === "file")
            .map(async (entry) => {
              const file = await entry.getFile();
              const contents = new Uint8Array(await file.arrayBuffer());
              treeNode[entry.name] = { file: { contents } };
            });
          await Promise.all(filePromises);
        }
      }
    };

    await scan(dirHandle, webContainerTree);
    return { files, webContainerTree };
  },

  async setupFileSystemWatcher() {
    this.WebContainerInstance.fs.watch(
      "/",
      { recursive: true },
      async (event, filename) => {
        if (
          !filename ||
          filename.includes("node_modules") ||
          filename.includes(".git")
        )
          return;
        const absolutePath = `/${filename}`;

        if (event === "rename" && this.mode === ENV_MODES.SCRATCH) {
          try {
            let flattenTree = (tree, currentPath = "", depth = 0) => {
              let list = [];
              const entries = Object.entries(tree).sort(
                ([nameA, dataA], [nameB, dataB]) => {
                  const isDirA = !!dataA.directory,
                    isDirB = !!dataB.directory;
                  return isDirA && !isDirB
                    ? -1
                    : !isDirA && isDirB
                      ? 1
                      : nameA.localeCompare(nameB);
                },
              );

              for (const [name, data] of entries) {
                const path = currentPath ? `${currentPath}/${name}` : name;
                const isDirectory = !!data.directory;
                const exists = this.files.find((n) => n.path === path);

                list.push(
                  exists || {
                    id: uniqid("fl_s"),
                    path,
                    name,
                    type: isDirectory ? "folder" : "file",
                    handle: null,
                    depth,
                    isOpen: false,
                    isVisible: depth === 0,
                    isModified: false,
                    previewUrl: null,
                    isSupported: isDirectory ? true : this.isSupported(name),
                  },
                );

                if (isDirectory && data.directory) {
                  list = list.concat(
                    flattenTree(data.directory, path, depth + 1),
                  );
                }
              }
              return list;
            };
            flattenTree = flattenTree.bind(this);

            const readTree = async (dirPath = "/") => {
              const node = {};
              const entries = await this.WebContainerInstance.fs.readdir(
                dirPath,
                { withFileTypes: true },
              );
              for (const entry of entries) {
                if (IGNORED_NAMES.includes(entry.name)) continue;
                const fullPath =
                  dirPath === "/"
                    ? `/${entry.name}`
                    : `${dirPath}/${entry.name}`;
                node[entry.name] = entry.isDirectory()
                  ? { directory: await readTree(fullPath) }
                  : { file: { size: 0 } };
              }
              return node;
            };

            this.files = flattenTree(await readTree("/"));
          } catch (err) {
            console.error("Sync failed:", err);
          }
        }

        if (event === "change") {
          const openTab = this.openTabs.find((f) => f.path === filename);
          if (!openTab || openTab.viewType !== "text") return;

          const newContent = await this.WebContainerInstance.fs.readFile(
            absolutePath,
            "utf-8",
          );
          if (newContent !== openTab.content) {
            this.openTabs = this.openTabs.map((f) =>
              f.id === openTab.id ? { ...f, content: newContent } : f,
            );
            this.EditorInstances[openTab.id]?.dispatch({
              changes: {
                from: 0,
                to: this.EditorInstances[openTab.id].state.doc.length,
                insert: newContent,
              },
            });
          }
        }
      },
    );
  },
};
