import { normalizeProject, readDeviceTree } from './storage-status.js';
import { captureProject } from './project-recovery.js';
import { equalEntry, flatten, reconcileSnapshot } from './disk-reconcile.js';

export default {
  diskConflicts: [],
  checkingDisk: false,
  diskSyncMessage: '',

  async readLinkedDisk({ requestPermission = false, handle = this.project?.directoryHandle } = {}) {
    if (!handle) return null;
    return readDeviceTree(handle, async folder => (await this.generateWorkspaceData(folder, { forRecovery: true })).webContainerTree, requestPermission);
  },

  async prepareDiskRecovery(snapshot) {
    snapshot = { ...snapshot, project: normalizeProject(snapshot.project) };
    if (!snapshot.project.directoryHandle) return snapshot;
    try {
      const disk = await this.readLinkedDisk({ handle: snapshot.project.directoryHandle });
      const merged = reconcileSnapshot(snapshot, disk);
      this.diskSyncMessage = merged.diskConflicts.length ? 'External changes need review below. Both versions are preserved.' : 'Device folder checked. Save to write any remaining workspace changes.';
      return { ...merged, project: { ...merged.project, folderAccess: 'available', diskCheckedAt: Date.now() } };
    } catch (error) {
      this.diskSyncMessage = `Using the recovery copy. ${error.message}`;
      return { ...snapshot, project: { ...snapshot.project, folderAccess: error.folderAccess || 'error' } };
    }
  },

  async checkExternalDiskChanges({ requestPermission = false, duringSave = false, resolution = null, candidateHandle = null, importedTree = null } = {}) {
    if ((!this.project?.directoryHandle && !candidateHandle && !importedTree) || !this.WebContainerInstance) return true;
    if (this.checkingDisk || this.runtime.restoring || this.loadingWorkspace || (this.runtime.diskSaveInProgress && !duringSave)) return false;
    const container = this.WebContainerInstance, projectId = this.project.id;
    const generation = this.runtime.workspaceGeneration || 0;
    const current = () => this.WebContainerInstance === container && this.project?.id === projectId && (this.runtime.workspaceGeneration || 0) === generation;
    this.checkingDisk = true;
    try {
      // Start permission from the button gesture, before other asynchronous work.
      const disk = importedTree || await this.readLinkedDisk({ requestPermission, handle: candidateHandle || this.project.directoryHandle });
      if (!current()) return false;
      this.loadingWorkspace = true;
      this.runtime.diskSyncApplying = true;
      if (this.runtime.recoveryInFlight) await this.runtime.recoveryInFlight;
      if (!current()) return false;
      for (const save of this.runtime.saves.values()) if (save.file) await this.flushFileSave(save.file);
      if (!current()) return false;
      if ([...this.runtime.saves.values()].some(save => save.dirty)) throw new Error('Resolve pending editor saves before checking disk changes.');
      const version = this.runtime.recoveryVersion;
      const snapshot = await captureProject(this, container);
      if (!current()) return false;
      if (version !== this.runtime.recoveryVersion) throw new Error('Workspace changed during the check. Try Check disk again.');
      if (candidateHandle) {
        if (!Object.keys(disk).length) throw new Error('This folder is empty. Use Save to new folder to restore your recovery copy there.');
        const before = flatten(snapshot.tree), after = flatten(disk);
        const differences = [...new Set([...before.keys(), ...after.keys()])].filter(path => !equalEntry(before.get(path), after.get(path))).length;
        if (!window.confirm(`Link "${candidateHandle.name}"? ${differences} file or folder paths differ. Disk-only changes will load into the workspace; conflicting edits will be kept for review. Nothing will be written to disk.`)) return false;
      }
      if (resolution) {
        const conflict = this.diskConflicts.find(item => item.path === resolution.path);
        if (!conflict || !equalEntry(conflict.disk, flatten(disk).get(resolution.path)))
          throw new Error('The disk version changed again. Click Check disk to review the latest version.');
        if (resolution.choice === 'both') {
          const parts = resolution.path.split('/'), name = parts.pop(), dot = name.lastIndexOf('.');
          const copy = dot > 0 ? `${name.slice(0, dot)}.local-copy-${crypto.randomUUID()}${name.slice(dot)}` : `${name}.local-copy-${crypto.randomUUID()}`;
          resolution = { ...resolution, copyPath: [...parts, copy].join('/') };
        }
      }
      const merged = reconcileSnapshot(snapshot, disk, resolution);
      // Terminal writes can occur while asynchronous directory reads are running.
      const latest = await captureProject(this, container);
      if (!current()) return false;
      if (version !== this.runtime.recoveryVersion || !equalEntry({ directory: snapshot.tree }, { directory: latest.tree }))
        throw new Error('Workspace changed during the check. Try Check disk again.');
      this.runtime.diskSyncApplying = true;
      await this.applyDiskSnapshot(snapshot, merged, current, resolution?.copyPath);
      if (!current()) return false;
      this.project = { ...this.project, storageVersion: 1, needsRelink: false,
        directoryHandle: candidateHandle || this.project.directoryHandle, folderAccess: 'available', diskCheckedAt: Date.now() };
      if (importedTree) {
        this.runtime.importedTree = merged.diskConflicts.length ? importedTree : null;
        this.diskSyncMessage = merged.diskConflicts.length ? "Review conflicting edits below." : "Browser copy updated. The device folder was not changed.";
        return merged.diskConflicts.length === 0;
      }
      if (candidateHandle) this.project = { ...this.project, importedFolder: null };
      this.mode = 'WORKSPACE';
      this.diskSyncMessage = merged.diskConflicts.length ? 'External changes need review below. Both versions are preserved.' : 'Device folder checked. Save to write any remaining workspace changes.';
      if (resolution?.copyPath) this.diskSyncMessage += ` Your version is in ${resolution.copyPath}. Save to write it to disk.`;
      return merged.diskConflicts.length === 0;
    } catch (error) {
      if (current()) {
        if (!candidateHandle) this.project = { ...this.project, folderAccess: error.folderAccess || 'error' };
        this.diskSyncMessage = `Disk check incomplete. ${error.message}`;
      }
      return false;
    } finally {
      if (current()) {
        this.runtime.diskSyncApplying = false;
        this.checkingDisk = false;
        this.loadingWorkspace = false;
        this.queueRecovery();
        await this.persistProject();
      }
    }
  },

  async applyDiskSnapshot(before, after, current, copyPath = null) {
    const fs = this.WebContainerInstance.fs;
    const old = flatten(before.tree), next = flatten(after.tree);
    const changed = new Set([...old.keys(), ...next.keys()].filter(path => !equalEntry(old.get(path), next.get(path))));
    const assertCurrent = () => { if (!current()) throw new Error('Workspace changed.'); };
    const exists = async path => {
      const parts = path.split('/'), name = parts.pop();
      return (await fs.readdir(parts.join('/') || '/')).includes(name);
    };
    // Create the complete local copy before replacing the original. A failed
    // copy must leave the user's conflicting version in place.
    const copied = new Set();
    if (copyPath) {
      if (await exists(copyPath)) throw new Error('The copy destination already exists. Try again.');
      for (const [path, entry] of next) {
        if (path !== copyPath && !path.startsWith(`${copyPath}/`)) continue;
        assertCurrent();
        if (entry.directory) await fs.mkdir(path, { recursive: true });
        else await fs.writeFile(path, entry.file.contents);
        copied.add(path);
      }
    }
    // Remove individual entries deepest first. Never recursively remove ignored
    // files such as .git or node_modules when resolving a folder/file collision.
    for (const path of [...old.keys()].sort((a, b) => b.split('/').length - a.split('/').length)) {
      const a = old.get(path), b = next.get(path);
      if (b && !!a.file === !!b.file) continue;
      assertCurrent();
      if (a.file) {
        const actual = await fs.readFile(path);
        if (!equalEntry(a, { file: { contents: actual } })) throw new Error(`"${path}" changed while checking. Try again.`);
      }
      assertCurrent();
      if (a.directory) {
        const process = await this.WebContainerInstance.spawn('node', ['-e', "require('fs').rmdirSync(process.env.SHADOW_REMOVE_EMPTY_DIR)"], { env: { SHADOW_REMOVE_EMPTY_DIR: path }, output: false });
        if (await process.exit !== 0) throw new Error(`Cannot replace "${path}" while it contains other files. Move those files before checking again.`);
      } else await fs.rm(path);
    }
    for (const [path, entry] of [...next].sort((a, b) => a[0].split('/').length - b[0].split('/').length)) {
      assertCurrent();
      if (copied.has(path) || equalEntry(old.get(path), entry)) continue;
      if (entry.directory) await fs.mkdir(path, { recursive: true });
      else {
        const previous = old.get(path);
        if (previous?.file) {
          const actual = await fs.readFile(path);
          if (!equalEntry(previous, { file: { contents: actual } })) throw new Error(`"${path}" changed while checking. Try again.`);
        } else {
          // A terminal-created file must not be overwritten by a newly found disk file.
          if (await exists(path)) throw new Error(`"${path}" was created while checking. Try again.`);
        }
        assertCurrent();
        await fs.writeFile(path, entry.file.contents);
      }
    }
    assertCurrent();
    this.runtime.fileStates = new Map(after.fileStates);
    this.runtime.diskDirectories = after.diskDirectories;
    this.diskConflicts = after.diskConflicts;
    for (const tab of [...this.openTabs]) {
      if (!next.get(tab.path)?.file) { this.runtime.saves.delete(tab.id); this.closeTab(tab); }
    }
    await this.refreshWorkspaceFiles();
    assertCurrent();
    for (const tab of [...this.openTabs]) {
      if (!changed.has(tab.path)) continue;
      this.runtime.saves.delete(tab.id);
      if (tab.viewType === 'text') await this.syncFileContent(tab.path);
      else {
        const wasActive = this.activeFile?.id === tab.id;
        const active = this.activeFile;
        this.closeTab(tab);
        const file = this.files.find(item => item.path === tab.path && item.type === 'file');
        if (file) await this.openFile(file, tab.isPinned);
        if (!wasActive) this.activeFile = active;
      }
      assertCurrent();
    }
    this.refreshModifiedFlags();
  },

  async locateProjectFolder() {
    if (this.loadingWorkspace || this.checkingDisk || this.runtime.diskSaveInProgress) return;
    const projectId = this.project?.id;
    try {
      if (!window.showDirectoryPicker) throw new Error('This browser does not support linking device folders.');
      this.loadingWorkspace = true;
      const candidateHandle = await window.showDirectoryPicker({ mode: 'read' });
      if (this.project?.id !== projectId) return;
      this.loadingWorkspace = false;
      return await this.checkExternalDiskChanges({ candidateHandle });
    } catch (error) {
      if (this.project?.id === projectId && error.name !== 'AbortError') this.diskSyncMessage = error.message;
    } finally { if (this.project?.id === projectId) this.loadingWorkspace = false; }
  },

  resolveDiskConflict(path, choice) {
    if (!['keep', 'disk', 'both'].includes(choice)) return;
    if (this.project?.importedFolder) {
      if (!this.runtime.importedTree) {
        this.diskPanelOpen = true;
        this.diskSyncMessage = "Update from folder again to verify the files before resolving conflicts.";
        return;
      }
      return this.checkExternalDiskChanges({ importedTree: this.runtime.importedTree, resolution: { path, choice } });
    }
    return this.checkExternalDiskChanges({ requestPermission: true, resolution: { path, choice } });
  },

  async refreshExplorer() {
    if (this.project?.directoryHandle) return this.checkExternalDiskChanges({ requestPermission: true });
    try { return await this.refreshWorkspaceFiles(); }
    catch (error) { this.logToOutput('Explorer', error.message, 'error'); }
  },

  diskVersionPreview(entry) {
    if (!entry) return 'This version was deleted.';
    if (entry.directory) return Object.keys(entry.directory).slice(0, 50).join('\n');
    try {
      const data = entry.file.contents;
      const text = typeof data === 'string' ? data : new TextDecoder('utf-8', { fatal: true }).decode(data);
      if (/[\x00-\x08\x0e-\x1f]/.test(text)) return 'Binary file. Both versions are preserved until you choose.';
      return text.slice(0, 8000) + (text.length > 8000 ? '\n… Preview truncated' : '');
    } catch { return 'Binary file. Both versions are preserved until you choose.'; }
  },

  diskVersionDescription(entry) {
    if (!entry) return 'Deleted';
    if (entry.directory) return 'Folder';
    return `File (${entry.file.contents.byteLength ?? entry.file.contents.length} bytes)`;
  },
};
