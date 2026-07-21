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
    if (this.clickTimer) {
      clearTimeout(this.clickTimer);
      this.clickTimer = null;
      this.openFile(file, true);
    } else {
      this.clickTimer = setTimeout(() => {
        this.clickTimer = null;
        this.openFile(file, false);
      }, 250);
    }
  },

  async openFile(file, shouldPin) {
    const existingTab = this.openTabs.find((f) => f.id === file.id);
    if (existingTab) {
      const updatedTab = { ...existingTab, isPinned: shouldPin };
      this.openTabs = this.openTabs.map((f) => f.id === existingTab.id ? updatedTab : f);
      this.activeFile = updatedTab;
      return;
    }

    const type = this.getFileType(file.name);
    const absolutePath = `/${file.path}`;
    const newTab = { ...file, viewType: type, isPinned: shouldPin, previewUrl: null, content: null };

    try {
      if (type === "text") {
        newTab.content = await this.WebContainerInstance.fs.readFile(absolutePath, "utf-8");
        this.instantiateEditor(newTab);
      } else {
        const buffer = await this.WebContainerInstance.fs.readFile(absolutePath);
        const blob = new Blob([buffer], { type: this.getMimeType(file.name) });
        newTab.previewUrl = URL.createObjectURL(blob);
        newTab.isReadOnly = true;
      }
    } catch (err) {
      console.error("Failed to open file:", err);
      return;
    }

    if (shouldPin) {
      this.openTabs = [...this.openTabs, newTab];
    } else {
      this.openTabs.filter((tab) => !tab.isPinned).forEach((tab) => {
        if (tab.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(tab.previewUrl);
      });
      this.openTabs = [...this.openTabs.filter((tab) => tab.isPinned), newTab];
    }
    this.activeFile = newTab;
  },

  closeTab(file) {
    if (!this.isFile(file)) return;
    if (file.viewType !== "text" && file.previewUrl) {
      URL.revokeObjectURL(file.previewUrl);
    } else {
      const editor = this.EditorInstances[file.id];
      if (editor) {
        editor.destroy();
        delete this.EditorInstances[file.id];
      }
    }

    this.openTabs = this.openTabs.filter((f) => f.id !== file.id);
    if (this.activeFile?.id === file.id) {
      this.activeFile = this.openTabs[this.openTabs.length - 1] || null;
    }
  },

  // Drag and Drop implementation logic routines
  handleDragStart(e, file) {
    this.draggedId = file.id;
    e.dataTransfer.effectAllowed = "move";
    e.currentTarget.classList.add("dragging");
  },
  handleDragOver(e, file) {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (this.dropTargetId !== file.id) this.dropTargetId = file.id;
  },
  handleDrop(e, file) {
    e.preventDefault(); e.stopPropagation();
    if (!this.draggedId || this.draggedId === file.id) return this.resetDrag();

    const from = this.openTabs.findIndex((t) => t.id === this.draggedId);
    const to = this.openTabs.findIndex((t) => t.id === file.id);
    if (from === -1 || to === -1) return this.resetDrag();

    const updated = this.move(this.openTabs, from, to);
    this.openTabs = updated;
    this.activeFile = updated[to];
    this.resetDrag();
  },
  handleDragEnd() { this.resetDrag(); },
  resetDrag() { this.draggedId = null; this.dropTargetId = null; },
  move(arr, from, to) {
    if (from === to) return arr;
    const copy = [...arr];
    const [item] = copy.splice(from, 1);
    copy.splice(to, 0, item);
    return copy;
  }
};