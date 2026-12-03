import { recordContent } from './project-state.js';

// Preserve source/configuration and binary assets; omit runtime installations.
export const RECOVERY_IGNORED = new Set(['node_modules', '.git', '.DS_Store', '.vite']);
export const isRecoveryPath = path => !path.split('/').some(part => RECOVERY_IGNORED.has(part));

function putFile(tree, path, contents) {
  const parts = path.split('/');
  let directory = tree;
  for (const part of parts.slice(0, -1)) {
    if (!directory[part]) directory[part] = { directory: Object.create(null) };
    if (!directory[part].directory) throw new Error(`Cannot recover conflicting paths at ${path}.`);
    directory = directory[part].directory;
  }
  directory[parts.at(-1)] = { file: { contents } };
}

export async function captureProject(app, container) {
  const tree = Object.create(null);
  const captured = new Map();
  let size = 0;
  const add = (path, data) => {
    const content = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
    size += content.byteLength - (captured.get(path)?.byteLength || 0);
    if (size > 64 * 1024 * 1024) throw new Error('This project exceeds the 64 MiB browser recovery limit. Save it to disk before leaving.');
    captured.set(path, content);
    putFile(tree, path, content);
  };
  const scan = async (directory, path = '') => {
    for (const entry of await container.fs.readdir(path || '/', { withFileTypes: true })) {
      if (RECOVERY_IGNORED.has(entry.name)) continue;
      const child = path ? `${path}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        directory[entry.name] = { directory: Object.create(null) };
        await scan(directory[entry.name].directory, child);
      } else {
        if (typeof entry.isFile === 'function' && !entry.isFile())
          throw new Error(`Browser recovery does not support this filesystem entry: ${child}. Save to disk before leaving.`);
        add(child, await container.fs.readFile(child));
      }
    }
  };
  await scan(tree);
  // Recover edits even if the debounced runtime write has not finished or failed.
  for (const save of app.runtime.saves.values()) {
    if (save.dirty && save.file && isRecoveryPath(save.file.path)) add(save.file.path, save.content);
  }
  const states = new Map();
  for (const [path, data] of captured) {
    const old = app.runtime.fileStates.get(path);
    if (old) states.set(path, { ...old });
    const pending = [...app.runtime.saves.values()].some(save => save.dirty && save.file?.path === path);
    recordContent({ fileStates: states }, path, data, { inRuntime: !pending });
  }
  // Retain disk baselines for deletions; recovering a tree must not resurrect them.
  for (const [path, state] of app.runtime.fileStates) {
    if (!captured.has(path) && state.diskContent != null && isRecoveryPath(path))
      states.set(path, { ...state, deleted: true });
  }
  for (const state of states.values()) state.recoveryRevision = state.revision;
  return {
    schemaVersion: 1,
    project: { ...app.project, recoveryStatus: 'saved' },
    tree, diskConflicts: app.diskConflicts || [], diskDirectories: app.runtime.diskDirectories || [], fileStates: [...states], savedAt: Date.now(), fileCount: captured.size,
    diskPending: !app.project?.directoryHandle || !!app.diskConflicts?.length || [...states.values()].some(state => state.deleted || state.diskRevision !== state.revision),
    ui: {
      tabs: app.openTabs.map(tab => ({ path: tab.path, isPinned: tab.isPinned })),
      activePath: app.activeFile?.path || null,
      expanded: app.files.filter(file => file.type === 'folder' && file.isOpen).map(file => file.path),
      showTerminal: app.showTerminal,
    },
  };
}

export function shouldWarnBeforeUnload(app) {
  if (!app.project) return false;
  return app.project.folderAccess === 'missing' || !!app.diskConflicts?.length || app.runtime.diskSaveInProgress || app.entryCreation?.pending ||
    app.recoveryState !== 'saved' ||
    [...app.runtime.saves.values()].some(save => save.dirty) ||
    [...app.runtime.fileStates.values()].some(state => state.deleted || state.diskRevision !== state.revision);
}
