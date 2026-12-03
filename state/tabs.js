import { recordContent, isFileModified } from "./project-state.js";
export default {
  handleFileClick(file) {
    if (this.clickTimer?.id === file.id) {
      clearTimeout(this.clickTimer.timer);
      this.clickTimer = null;
      void this.openFile(file, true);
    } else {
      if (this.clickTimer) clearTimeout(this.clickTimer.timer);
      void this.openFile(file, false);
      this.clickTimer = { id: file.id, timer: setTimeout(() => { this.clickTimer = null; }, 250) };
    }
  },

  async openFile(file, shouldPin, { isCurrent = () => true } = {}) {
    const container = this.WebContainerInstance;
    const generation = this.runtime.workspaceGeneration || 0;
    const current = () => this.WebContainerInstance === container && (this.runtime.workspaceGeneration || 0) === generation && isCurrent();
    if (!file || !this.isFile(file) || !container || !current()) return null;
    const sequence = ++this.runtime.openSequence;
    const pending = this.runtime.opening.get(file.id);
    if (pending) {
      await pending;
      if (!current() || sequence !== this.runtime.openSequence) return null;
      return this.openFile(file, shouldPin, { isCurrent });
    }
    const existingTab = this.openTabs.find((f) => f.id === file.id);
    if (existingTab) {
      // Activation does not change a tab's document or media source.
      let selectedTab = existingTab;
      if (shouldPin && !existingTab.isPinned) {
        selectedTab = { ...existingTab, isPinned: true };
        this.openTabs = this.openTabs.map(tab =>
          tab.id === selectedTab.id ? selectedTab : tab,
        );
      }
      if (this.activeFile !== selectedTab) this.activeFile = selectedTab;
      this.queueRecovery?.();
      return true;
    }

    const type = this.getFileType(file.name);
    const absolutePath = `/${file.path}`;
    const newTab = {
      ...file,
      viewType: type,
      isPinned: shouldPin,
      previewUrl: null,
      content: null,
    };

    let finish;
    const opening = new Promise(resolve => { finish = resolve; });
    this.runtime.opening.set(file.id, opening);
    try {
      if (type === "text") {
        await this.flushFileSave(file);
        if (!current() || sequence !== this.runtime.openSequence) return null;
        if (this.runtime.saves.get(file.id)?.dirty) throw new Error("The previous edit could not be saved. Retry the save before reopening this file.");
        newTab.content = await container.fs.readFile(
          absolutePath,
          "utf-8",
        );

        if (current() && sequence === this.runtime.openSequence) {
          recordContent(this.runtime, file.path, newTab.content, { inRuntime: true });
          newTab.isModified = isFileModified(this.runtime, file.path);
        }
      } else if (type !== "unsupported") {
        const buffer =
          await container.fs.readFile(absolutePath);
        const blob = new Blob([buffer], { type: this.getMimeType(file.name) });
        newTab.previewUrl = URL.createObjectURL(blob);
        newTab.isReadOnly = true;
      }
    } catch (err) {
      if (!current() || sequence !== this.runtime.openSequence) return null;
      this.logToOutput("File Open", `Failed to open "${file.name}": ${err.message}`, "error");
      return false;
    } finally {
      if (this.runtime.opening.get(file.id) === opening) this.runtime.opening.delete(file.id);
      finish();
    }
    if (!current() || sequence !== this.runtime.openSequence) {
      if (newTab.previewUrl) URL.revokeObjectURL(newTab.previewUrl);
      return null;
    }

    if (shouldPin) {
      this.openTabs = [...this.openTabs, newTab];
    } else {
      this.openTabs
        .filter((tab) => !tab.isPinned)
        .forEach((tab) => this.disposeTab(tab));
      this.openTabs = [...this.openTabs.filter((tab) => tab.isPinned), newTab];
    }
    this.activeFile = newTab;
    this.instantiateEditor(newTab);
    this.queueRecovery?.();
    return true;
  },

  closeTab(file, event) {
    event?.stopPropagation();
    ++this.runtime.openSequence;
    if (!this.isFile(file)) return;
    this.disposeTab(file);

    this.openTabs = this.openTabs.filter((f) => f.id !== file.id);
    if (this.activeFile?.id === file.id) {
      this.activeFile = this.openTabs[this.openTabs.length - 1] || null;
    }
    this.queueRecovery?.();
  },

  disposeTab(tab) {
    const save = this.runtime.saves.get(tab.id);
    if (save?.dirty) void this.flushFileSave(tab);
    const editor = this.EditorInstances[tab.id];

    if (editor) {
      editor.destroy();
      delete this.EditorInstances[tab.id];
    }

    if (tab.previewUrl?.startsWith("blob:")) {
      URL.revokeObjectURL(tab.previewUrl);
    }
  },
  // Drag and Drop implementation logic routines
  handleDragStart(e, file) {
    if (!e.dataTransfer || !this.openTabs.some(tab => tab.id === file.id)) return;
    this.draggedId = file.id;
    e.dataTransfer.setData("text/plain", file.id);
    e.dataTransfer.effectAllowed = "move";

  },
  handleDragOver(e, file) {
    if (!this.draggedId || !e.dataTransfer) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (this.dropTargetId !== file.id) this.dropTargetId = file.id;
  },
  handleDrop(e, file) {
    e.preventDefault();
    e.stopPropagation();
    if (!this.draggedId || this.draggedId === file.id) return this.resetDrag();

    const from = this.openTabs.findIndex((t) => t.id === this.draggedId);
    const to = this.openTabs.findIndex((t) => t.id === file.id);
    if (from === -1 || to === -1) return this.resetDrag();

    const updated = this.move(this.openTabs, from, to);
    this.openTabs = updated;
    this.queueRecovery?.();
    this.resetDrag();
  },
  handleDragEnd() {
    this.resetDrag();
  },
  resetDrag() {
    this.draggedId = null;
    this.dropTargetId = null;
  },
  move(arr, from, to) {
    if (from === to || from < 0 || to < 0 || from >= arr.length || to >= arr.length) return arr;
    const copy = [...arr];
    const [item] = copy.splice(from, 1);
    copy.splice(to, 0, item);
    return copy;
  },
};
