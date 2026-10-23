export default {
  handleExplorerClikAction(item) {
    if (this.isFile(item)) {
      this.handleFileClick(item);
      return;
    }

    const newIsOpen = !item.isOpen;
    let targetDepth = item.depth;
    let scanningChildren = false;

    this.files = this.files.map((f) => {
      if (f.id === item.id) {
        scanningChildren = true;
        return { ...f, isOpen: newIsOpen };
      }
      if (scanningChildren) {
        if (f.depth <= targetDepth) {
          scanningChildren = false;
          return f;
        }
        if (!newIsOpen) {
          return { ...f, isVisible: false, isOpen: false };
        } else if (f.depth === targetDepth + 1) {
          return { ...f, isVisible: true };
        }
      }

      return f;
    });
  },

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

  async openFile(file, shouldPin) {
    if (!file || !this.isFile(file) || !this.WebContainerInstance) return;
    const sequence = ++this.runtime.openSequence;
    const pending = this.runtime.opening.get(file.id);
    if (pending) {
      await pending;
      if (sequence !== this.runtime.openSequence) return;
      return this.openFile(file, shouldPin);
    }
    const existingTab = this.openTabs.find((f) => f.id === file.id);
    if (existingTab) {
      const updatedTab = {
        ...existingTab,
        isPinned: existingTab.isPinned || shouldPin,
      };
      this.openTabs = this.openTabs.map((f) =>
        f.id === existingTab.id ? updatedTab : f,
      );
      this.activeFile = updatedTab;
      return;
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
    this.runtime.opening.set(file.id, new Promise(resolve => { finish = resolve; }));
    try {
      if (type === "text") {
        await this.flushFileSave(file);
        if (this.runtime.saves.get(file.id)?.dirty) throw new Error("The previous edit could not be saved. Retry the save before reopening this file.");
        newTab.content = await this.WebContainerInstance.fs.readFile(
          absolutePath,
          "utf-8",
        );

      } else if (type !== "unsupported") {
        const buffer =
          await this.WebContainerInstance.fs.readFile(absolutePath);
        const blob = new Blob([buffer], { type: this.getMimeType(file.name) });
        newTab.previewUrl = URL.createObjectURL(blob);
        newTab.isReadOnly = true;
      }
    } catch (err) {
      this.logToOutput("File Open", `Failed to open "${file.name}": ${err.message}`, "error");
      return;
    } finally {
      this.runtime.opening.delete(file.id);
      finish();
    }
    if (sequence !== this.runtime.openSequence) {
      this.disposeTab(newTab);
      return;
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
    this.draggedId = file.id;
    e.dataTransfer.effectAllowed = "move";

  },
  handleDragOver(e, file) {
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
    this.activeFile = updated[to];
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
