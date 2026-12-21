import { putEntry } from "./disk-reconcile.js";
import { isRecoveryPath } from "./project-recovery.js";
import { markDiskSaved, sameContent } from "./project-state.js";
import { ENV_MODES, IGNORED_NAMES, TEMPLATES } from "./constants.js";
import uniqid from "../utils.js";

export default {
  chooseDeviceFolder() {
    if (this.supportsFolders && !this.project) return this.openWorkspaceFromDevice();
    document.getElementById("folder-import").click();
  },

  async importDeviceFolder(event) {
    const files = Array.from(event.target.files);
    event.target.value = "";
    if (!files.length || this.loadingWorkspace || this.checkingDisk) return;
    const project = this.project;
    const name = files[0].webkitRelativePath.split("/")[0];
    if (project && project.importedFolder !== name) {
      this.diskSyncMessage = "Select the original folder: " + project.importedFolder;
      return;
    }
    this.loadingWorkspace = true;
    try {
      const tree = Object.create(null);
      let size = 0;
      for (const file of files) {
        const [root, ...parts] = file.webkitRelativePath.split("/");
        if (!root || root !== name || !parts.length || parts.some(part => !part || part === "." || part === ".." || part.includes("\\")))
          throw new Error("Select one project folder.");
        const path = parts.join("/");
        if (!isRecoveryPath(path)) continue;
        size += file.size;
        if (size > 64 * 1024 * 1024) throw new Error("Choose a project smaller than 64 MiB.");
        putEntry(tree, path, { file: { contents: new Uint8Array(await file.arrayBuffer()) } });
      }
      if (!Object.keys(tree).length) throw new Error("No project files found.");
      this.loadingWorkspace = false;
      if (project) {
        if (this.project?.id !== project.id || !window.confirm("Update from " + name + "? Missing files may be removed from the browser copy. Conflicting edits will be kept for review.")) return;
        await this.checkExternalDiskChanges({ importedTree: tree });
      } else {
        await this.initWorkspace(tree, ENV_MODES.WORKSPACE, { name, importedFolder: name });
      }
    } catch (error) {
      this.raiseError({ code: "FOLDER_OPEN_FAILED", source: "Workspace", title: "Cannot import folder", message: error.message, cause: error });
    } finally {
      this.loadingWorkspace = false;
    }
  },

  async openWorkspaceFromDevice() {
    if (this.loadingWorkspace || this.WebContainerInstance) return;
    try {
      if (!window.showDirectoryPicker)
        throw new Error(
          "Opening a local folder requires a browser with File System Access support.",
        );
      this.loadingWorkspace = true;

      const dirHandle = await window.showDirectoryPicker();
      const scannedFiles = await this.generateWorkspaceData(dirHandle);
      this.workspaceName = dirHandle.name;
      this.files = scannedFiles.files;
      await this.initWorkspace(
        scannedFiles.webContainerTree,
        ENV_MODES.WORKSPACE,
        { name: dirHandle.name, directoryHandle: dirHandle },
      );
    } catch (err) {
      if (err?.name === "AbortError") {
        this.raiseError({
          code: "FOLDER_CANCELLED",
          source: "Workspace setup",
          kind: "notice",
          title: "No folder selected",
          message:
            "Folder selection was cancelled. Choose Open Local when you’re ready.",
        });
      } else {
        this.raiseError({
          code: "FOLDER_OPEN_FAILED",
          source: "Workspace setup",
          title: "Folder could not be opened",
          message: !window.showDirectoryPicker
            ? "This browser does not support opening local folders. Use a compatible browser or start an empty project."
            : "Check that the folder is accessible and allow access when prompted, then try again.",
          cause: err,
        });
      }
    } finally {
      this.loadingWorkspace = false;
    }
  },

  async generateWorkspaceData(dirHandle, { forRecovery = false } = {}) {
    let scannedSize = 0;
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
        if (forRecovery ? !isRecoveryPath(entry.name) : IGNORED_NAMES.includes(entry.name)) continue;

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
          scannedSize += file.size;
          if (forRecovery && scannedSize > 64 * 1024 * 1024) throw new Error("Device folder exceeds the 64 MiB recovery limit.");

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

  async saveWorkspace({ newFolder = false } = {}) {
    if (
      this.loadingWorkspace ||
      !this.WebContainerInstance ||
      this.runtime.diskSaveInProgress || this.checkingDisk
    )
      return;
    const container = this.WebContainerInstance;
    const generation = this.runtime.workspaceGeneration || 0;
    const project = this.project;
    const current = () =>
      container === this.WebContainerInstance &&
      generation === (this.runtime.workspaceGeneration || 0);
    this.runtime.diskSaveInProgress = true;
    const written = new Map();
    const directories = [];
    let completed = false;
    let archivedVersions = null;
    try {
      const linked = !newFolder && !!project?.directoryHandle;
      let destination = linked ? project.directoryHandle : null;
      if (linked) {
        if (
          !window.confirm(
            `Save changes to "${destination.name || project.name}" on your device? This writes modified and new files and applies file deletions to the original folder.`,
          )
        )
          return;
        // Request immediately from the Save gesture. Already-granted permission
        // resolves without another browser prompt; our confirmation still appears.
        const permission = await destination.requestPermission({
          mode: "readwrite",
        });
        if (!current()) return;
        if (permission !== "granted") {
          this.project = { ...this.project, folderAccess: "permission" };
          this.raiseError({
            code: "WORKSPACE_WRITE_PERMISSION",
            source: "Workspace",
            title: "Permission to save is required",
            message:
              "No files were written. Click Save and allow write access to the original folder to save your changes.",
          });
          return;
        }
        this.clearError("WORKSPACE_WRITE_PERMISSION");
        if (this.checkExternalDiskChanges && !await this.checkExternalDiskChanges({ duringSave: true })) return;
        if (!current()) return;
      } else {
        if (!window.showDirectoryPicker)
          throw new Error(
            "Saving requires a browser with File System Access support.",
          );
        destination = await window.showDirectoryPicker({ mode: "readwrite" });
        // A new destination must not overwrite unrelated files. Existing saved
        // folders can be linked and compared with Locate folder instead.
        for await (const entry of destination.values()) {
          if (entry.name !== '.DS_Store') throw new Error('Choose an empty folder, or use Locate folder to compare an existing project before saving.');
        }
      }
      if (!current()) return;
      this.loadingWorkspace = true;
      // Closed tabs can still have queued runtime writes.
      const pending = new Map(this.openTabs.map((tab) => [tab.id, tab]));
      for (const save of this.runtime.saves.values())
        if (save.file) pending.set(save.file.id, save.file);
      await Promise.all(
        [...pending.values()].map((file) => this.flushFileSave(file)),
      );
      if (!current()) return;
      if ([...this.runtime.saves.values()].some((save) => save.dirty))
        throw new Error(
          "Resolve failed file saves before exporting the workspace.",
        );
      const copy = async (handle, path = "") => {
        if (!current()) throw new Error("Workspace changed while saving.");
        const entries = await container.fs.readdir(path || "/", {
          withFileTypes: true,
        });
        for (const entry of entries) {
          if (!isRecoveryPath(entry.name)) continue;
          const childPath = path ? `${path}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            directories.push(childPath);
            await copy(
              await handle.getDirectoryHandle(entry.name, { create: true }),
              childPath,
            );
          } else {
            const data = await container.fs.readFile(childPath);
            if (!current()) throw new Error("Workspace changed while saving.");
            const baseline =
              this.runtime.fileStates?.get(childPath)?.diskContent;
            // Leave unchanged disk files alone, including external edits.
            if (linked && sameContent(data, baseline)) continue;
            let file;
            if (linked) {
              try {
                file = await handle.getFileHandle(entry.name);
              } catch (error) {
                if (error.name !== "NotFoundError") throw error;
                if (baseline != null)
                  throw new Error(
                    `"${childPath}" was removed from disk outside this workspace. Reopen the folder before saving this file.`,
                  );
              }
              if (file) {
                const disk = new Uint8Array(
                  await (await file.getFile()).arrayBuffer(),
                );
                if (!sameContent(disk, baseline) && !sameContent(disk, data))
                  throw new Error(
                    `"${childPath}" changed on disk outside this workspace. Reconcile the disk and editor versions before saving this file.`,
                  );
              }
            }
            file ||= await handle.getFileHandle(entry.name, { create: true });
            const writer = await file.createWritable();
            try {
              await writer.write(data);
              await writer.close();
              if (current()) {
                written.set(childPath, data);
                if (linked) {
                  markDiskSaved(this.runtime, childPath, data);
                  this.refreshModifiedFlags();
                  this.queueRecovery?.();
                }
              }
            } catch (err) {
              await writer.abort().catch(() => {});
              throw err;
            }
          }
        }
      };
      await copy(destination);
      if (!linked && this.diskConflicts?.some(conflict => conflict.disk)) {
        // Relocating a recovery copy must also preserve unresolved disk versions,
        // including when the original device folder has been deleted.
        archivedVersions = `.shadow-disk-versions-${crypto.randomUUID()}`;
        const archive = Object.create(null);
        for (const conflict of this.diskConflicts) if (conflict.disk)
          putEntry(archive, conflict.path, structuredClone(conflict.disk));
        const exportArchive = async (handle, tree, prefix) => {
          directories.push(prefix);
          for (const [name, entry] of Object.entries(tree)) {
            if (!current()) throw new Error('Workspace changed while saving.');
            const path = `${prefix}/${name}`;
            if (entry.directory) await exportArchive(await handle.getDirectoryHandle(name, { create: true }), entry.directory, path);
            else {
              const writer = await (await handle.getFileHandle(name, { create: true })).createWritable();
              try { await writer.write(entry.file.contents); await writer.close(); }
              catch (error) { await writer.abort().catch(() => {}); throw error; }
              written.set(path, entry.file.contents);
            }
          }
        };
        await exportArchive(await destination.getDirectoryHandle(archivedVersions, { create: true }), archive, archivedVersions);
        if (!current()) return;
        await container.mount({ [archivedVersions]: { directory: archive } });
        if (!current()) return;
        await this.refreshWorkspaceFiles();
      }
      // Deletions are explicit Save operations too, guarded by the disk baseline.
      if (linked) for (const [path, state] of [...this.runtime.fileStates]) {
        if (!state.deleted || state.diskContent == null) continue;
        if (!current()) return;
        let parent = destination;
        const parts = path.split('/');
        try {
          for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part);
          const file = await parent.getFileHandle(parts.at(-1));
          const data = new Uint8Array(await (await file.getFile()).arrayBuffer());
          if (!sameContent(data, state.diskContent)) throw new Error(`"${path}" changed on disk before deletion. Check disk again.`);
          if (!current()) return;
          await parent.removeEntry(parts.at(-1));
        } catch (error) { if (error.name !== 'NotFoundError') throw error; }
        this.runtime.fileStates.delete(path);
      }
      if (!current()) return;
      if (!linked) {
        // Baselines belong to a particular destination. Do not change them on a
        // failed export or acknowledge old-folder deletions in a new folder.
        for (const [path, state] of this.runtime.fileStates) {
          if (state.deleted) this.runtime.fileStates.delete(path);
          else { state.diskContent = null; state.diskRevision = null; }
        }
        for (const [path, data] of written) markDiskSaved(this.runtime, path, data);
        this.diskConflicts = [];
      }
      this.runtime.diskDirectories = directories;
      if (project && this.project?.id === project.id) {
        this.project = { ...this.project, storageVersion: 1, needsRelink: false,
          importedFolder: null, directoryHandle: destination, folderAccess: 'available',
          name: project.name === 'Untitled project' ? destination.name : project.name,
          lastDiskSavedAt: Date.now(), diskCheckedAt: Date.now() };
        this.workspaceName = this.project.name;
        this.mode = ENV_MODES.WORKSPACE;
      }
      this.refreshModifiedFlags();
      this.diskSyncMessage = 'Files saved to the linked device folder.' + (archivedVersions ? ` Previous disk versions are preserved in ${archivedVersions}.` : '');
      completed = true;
      this.clearError("WORKSPACE_SAVE_FAILED");
      this.logToOutput(
        "Workspace",
        linked
          ? "Changes saved to the original folder on your device."
          : "Files saved to the selected folder. Existing unrelated files were kept.",
        "success",
      );
      this.queueRecovery?.();
      await this.persistProject?.();
    } catch (err) {
      if (current() && err?.name !== "AbortError")
        this.raiseError({
          code: "WORKSPACE_SAVE_FAILED",
          source: "Workspace",
          title: "Workspace was not fully saved",
          message:
            "Some files may not have been written to the selected folder. Keep this workspace open and try saving again.",
          cause: err,
        });
    } finally {
      if (current()) {
        this.loadingWorkspace = false;
        this.runtime.diskSaveInProgress = false;
        if (!completed && this.project?.id === project?.id) {
          this.queueRecovery?.();
          await this.persistProject?.();
        }
      }
    }
  },

  async bootFromTemplate(name) {
    if (this.loadingWorkspace || this.WebContainerInstance) return;

    if (!Object.hasOwn(TEMPLATES, name)) {
      this.raiseError({
        code: "TEMPLATE_INVALID",
        source: "Workspace setup",
        title: "Template is unavailable",
        message: "Choose one of the available templates.",
        cause: `Unknown template: ${name}`,
      });
      return;
    }
    const ready = await this.initWorkspace(TEMPLATES[name], "TEMPLATE", {
      name,
      template: name,
    });
    if (!ready) return;
    this.logToOutput(
      "Template",
      name === "node-basic"
        ? "Run npm start in the terminal."
        : "After dependencies install, run npm run dev. Use npm run build for a production build.",
    );
    this.showTerminal = true;
    requestAnimationFrame(() => this.fitAddon.fit());
  },

  async setupFileSystemWatcher() {
    this.runtime.watcher?.close();
    let timer;
    this.runtime.watcher = this.WebContainerInstance.fs.watch(
      "/",
      { recursive: true },
      (event, filename) => {
        if (!filename || this.runtime.diskSyncApplying) return;
        const path = String(filename).replace(/^\/+/, "");
        if (isRecoveryPath(path)) this.queueRecovery?.();
        if (path.split("/").some((name) => IGNORED_NAMES.includes(name)))
          return;
        if (event === "rename") {
          clearTimeout(timer);
          timer = setTimeout(() => {
            void this.refreshWorkspaceFiles().catch((err) =>
              this.logToOutput("Workspace", err.message, "error"),
            );
          }, 100);
        }
        if (event === "change") void this.syncFileContent(path);
      },
    );
    this.runtime.disposables.push(() => clearTimeout(timer));
  },
};
