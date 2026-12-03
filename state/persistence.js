import { projectStore } from './project-store.js';
import { captureProject, shouldWarnBeforeUnload } from './project-recovery.js';
import { recordContent } from './project-state.js';

export default {
  savedProjects: [],
  deletingProjectId: null,
  libraryLoading: true,
  storageError: '',
  recoveryState: 'idle',
  recoveryMessage: '',

  initializePersistence() {
    if (this.runtime.persistenceCleanup) return this.runtime.persistenceCleanup;
    void this.refreshProjectLibrary();
    const beforeUnload = event => {
      if (!shouldWarnBeforeUnload(this)) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const hidden = () => {
      if (document.visibilityState === 'hidden') void this.persistProject();
    };
    const focus = () => { if (this.isAppReady) void this.checkExternalDiskChanges?.(); };
    window.addEventListener('focus', focus);
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('visibilitychange', hidden);
    const cleanup = () => {
      window.removeEventListener('focus', focus);
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('visibilitychange', hidden);
      clearTimeout(this.runtime.recoveryTimer);
      this.runtime.persistenceCleanup = null;
    };
    this.runtime.persistenceCleanup = cleanup;
    return cleanup;
  },

  async refreshProjectLibrary() {
    const sequence = (this.runtime.librarySequence || 0) + 1;
    this.runtime.librarySequence = sequence;
    this.libraryLoading = true;
    try {
      const projects = await projectStore.list();
      if (sequence !== this.runtime.librarySequence) return;
      this.savedProjects = projects;
      this.storageError = '';
    } catch (error) {
      if (sequence === this.runtime.librarySequence)
        this.storageError = `Project recovery is unavailable: ${error.message}`;
    } finally {
      if (sequence === this.runtime.librarySequence) this.libraryLoading = false;
    }
  },

  async removeSavedProject(id) {
    if (this.loadingWorkspace || this.deletingProjectId || this.project?.id === id) return;
    this.deletingProjectId = id;
    this.storageError = '';
    try {
      const snapshot = await projectStore.load(id);
      const unsaved = snapshot.diskPending
        ? ' Changes not saved to disk may exist only in this recovery copy and will be lost.'
        : '';
      if (!window.confirm(`Remove "${snapshot.project.name}" from this browser?${unsaved} Files on your device will not be deleted. This cannot be undone.`)) return;
      await projectStore.remove(id, snapshot.revision);
      this.savedProjects = this.savedProjects.filter(project => project.id !== id);
      await this.refreshProjectLibrary();
    } catch (error) {
      this.storageError = `Could not remove this project: ${error.message}`;
    } finally { this.deletingProjectId = null; }
  },

  queueRecovery() {
    if (!this.project || this.runtime.restoring) return;
    this.runtime.recoveryVersion = (this.runtime.recoveryVersion || 0) + 1;
    this.recoveryState = 'pending';
    this.project = { ...this.project, recoveryStatus: 'pending', updatedAt: Date.now() };
    this.recoveryMessage = 'Saving recovery copy… Save before reloading to protect recent changes.';
    clearTimeout(this.runtime.recoveryTimer);
    this.runtime.recoveryTimer = setTimeout(() => { void this.persistProject(); }, 600);
  },

  async persistProject() {
    if (!this.project || !this.WebContainerInstance || this.runtime.restoring || this.runtime.diskSyncApplying) return false;
    if (this.runtime.recoveryInFlight) return this.runtime.recoveryInFlight;
    clearTimeout(this.runtime.recoveryTimer);
    if (this.recoveryState === 'saved' && this.runtime.persistedVersion === this.runtime.recoveryVersion) return true;
    const container = this.WebContainerInstance;
    const id = this.project.id;
    const generation = this.runtime.workspaceGeneration || 0;
    const version = this.runtime.recoveryVersion || 0;
    const current = () => this.project?.id === id && this.WebContainerInstance === container && (this.runtime.workspaceGeneration || 0) === generation;
    let failed = false;
    const operation = (async () => {
      try {
        const snapshot = await captureProject(this, container);
        if (!current() || version !== this.runtime.recoveryVersion) return false;
        const revision = await projectStore.save(snapshot, this.runtime.storedRevision || 0);
        if (!current()) return false;
        this.runtime.storedRevision = revision;
        this.runtime.persistedVersion = version;
        if (version === this.runtime.recoveryVersion) {
          const retained = new Set(snapshot.fileStates.map(([path]) => path));
          for (const path of this.runtime.fileStates.keys()) {
            if (!retained.has(path)) this.runtime.fileStates.delete(path);
          }
          for (const [path, saved] of snapshot.fileStates) {
            if (saved.deleted) { this.runtime.fileStates.set(path, saved); continue; }
            const pending = [...this.runtime.saves.values()].some(save => save.dirty && save.file?.path === path);
            const state = recordContent(this.runtime, path, saved.content, { inRuntime: !pending });
            state.deleted = false;
            state.recoveryRevision = state.revision;
          }
          this.recoveryState = 'saved';
          this.diskPending = snapshot.diskPending;
          this.recoveryMessage = 'Recovery copy saved in this browser.';
          this.project = { ...this.project, recoveryStatus: 'saved' };
          this.refreshModifiedFlags();
        }
        await this.refreshProjectLibrary();
        return version === this.runtime.recoveryVersion;
      } catch (error) {
        if (!current()) return false;
        // Files changing during a scan will be retried once the stream settles.
        if (version !== this.runtime.recoveryVersion) return false;
        failed = true;
        this.recoveryState = 'error';
        this.recoveryMessage = `Recovery failed. Save to disk before reloading or closing. ${error.message}`;
        this.project = { ...this.project, recoveryStatus: 'error' };
        this.logToOutput('Recovery', this.recoveryMessage, 'error');
        return false;
      } finally {
        if (current()) {
          this.runtime.recoveryInFlight = null;
          if (!failed && version !== this.runtime.recoveryVersion)
            this.runtime.recoveryTimer = setTimeout(() => { void this.persistProject(); }, 300);
        }
      }
    })();
    this.runtime.recoveryInFlight = operation;
    return operation;
  },

  async resumeProject(id) {
    if (this.loadingWorkspace || this.WebContainerInstance || this.deletingProjectId) return;
    this.loadingWorkspace = true;
    try {
      let snapshot = await projectStore.load(id);
      snapshot = await this.prepareDiskRecovery(snapshot);
      const mode = snapshot.project.directoryHandle ? 'WORKSPACE' : snapshot.project.origin === 'template' ? 'TEMPLATE' : 'SCRATCH';
      const ready = await this.initWorkspace(snapshot.tree, mode, { snapshot });
      if (!ready) return;
      const expanded = new Set(snapshot.ui?.expanded || []);
      this.files = this.files.map(file => ({ ...file, isOpen: expanded.has(file.path) }));
      this.updateExplorerVisibility();
      // Load as pinned first so restoring multiple preview tabs cannot discard them.
      for (const tab of snapshot.ui?.tabs || []) {
        const file = this.files.find(file => file.path === tab.path);
        if (file) await this.openFile(file, true);
      }
      this.openTabs = this.openTabs.map(tab => ({ ...tab, isPinned: snapshot.ui.tabs.find(saved => saved.path === tab.path)?.isPinned !== false }));
      this.activeFile = this.openTabs.find(tab => tab.path === snapshot.ui?.activePath) || this.openTabs[0] || null;
      this.showTerminal = !!snapshot.ui?.showTerminal;
      this.runtime.restoring = false;
      this.queueRecovery();
      await this.persistProject();
      this.logToOutput('Recovery', 'Project restored. Dependencies and running processes are not restored; run npm install and restart your dev server if needed.');
    } catch (error) {
      this.storageError = `Could not restore this project: ${error.message}`;
      this.logToOutput('Recovery', this.storageError, 'error');
    } finally {
      this.runtime.restoring = false;
      this.loadingWorkspace = false;
    }
  },

  async returnToProjects() {
    if (this.loadingWorkspace || this.checkingDisk || this.runtime.diskSaveInProgress) return;
    if (!await this.persistProject()) return;
    if (shouldWarnBeforeUnload(this) && !window.confirm('Your project is recovered in this browser but has changes not saved to disk. Return to projects anyway?')) return;
    for (const tab of this.openTabs) this.disposeTab(tab);
    this.cleanupWorkspaceRuntime();
    this.files = [];
    this.openTabs = [];
    this.activeFile = null;
    this.isAppReady = false;
    this.mode = null;
    this.Terminal.clear();
    await this.refreshProjectLibrary();
  },
};
