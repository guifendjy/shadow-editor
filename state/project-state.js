// Project metadata is separate from runtime objects and per-file write queues.
// Browser recovery persists this record and file revisions together.
export function createProject({ name, origin, template = null, directoryHandle = null }) {
  const now = Date.now();
  return {
    schemaVersion: 1, id: crypto.randomUUID(), name, origin, template,
    directoryHandle, createdAt: now, updatedAt: now, lastOpenedAt: now,
    lastDiskSavedAt: null, settings: { autoSaveToDisk: false },
    recoveryStatus: 'unavailable', storageVersion: 1, needsRelink: false,
    folderAccess: directoryHandle ? 'available' : 'unlinked', diskCheckedAt: directoryHandle ? now : null,
  };
}

const bytes = content => typeof content === 'string'
  ? new TextEncoder().encode(content) : new Uint8Array(content);
export function sameContent(a, b) {
  if (a == null || b == null) return false;
  const left = bytes(a), right = bytes(b);
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export function recordContent(runtime, path, content, { inRuntime = false, onDisk = false } = {}) {
  const states = runtime.fileStates ||= new Map();
  let state = states.get(path);
  if (!state) {
    state = { revision: 0, runtimeRevision: null, recoveryRevision: null, diskRevision: null, content: null, diskContent: null, initialContent: inRuntime ? bytes(content) : null };
    states.set(path, state);
  }
  if (!sameContent(state.content, content)) {
    state.revision++;
    state.content = bytes(content);
  }
  state.deleted = false;
  if (inRuntime) state.runtimeRevision = state.revision;
  if (onDisk) state.diskContent = bytes(content);
  state.diskRevision = sameContent(state.content, state.diskContent) ? state.revision : null;
  return state;
}

export function markDiskSaved(runtime, path, content) {
  const state = runtime.fileStates?.get(path) || recordContent(runtime, path, content, { inRuntime: true });
  state.diskContent = bytes(content);
  state.diskRevision = sameContent(state.content, content) ? state.revision : null;
}

export function isDiskModified(runtime, path, fallback = false) {
  const state = runtime.fileStates?.get(path);
  return state ? state.diskRevision !== state.revision : fallback;
}

// A modified indicator compares against the mounted/discovered contents until
// the first disk save. Never exporting a template is not itself a modification.
export function isFileModified(runtime, path, fallback = false) {
  const state = runtime.fileStates?.get(path);
  return state ? !sameContent(state.content, state.diskContent ?? state.initialContent) : fallback;
}

export function initializeFileStates(runtime, tree, onDisk, prefix = '') {
  for (const [name, entry] of Object.entries(tree || {})) {
    const path = prefix ? `${prefix}/${name}` : name;
    if (entry.directory) initializeFileStates(runtime, entry.directory, onDisk, path);
    else if (entry.file) recordContent(runtime, path, entry.file.contents, { inRuntime: true, onDisk });
  }
}

export function getFileSaveStatus(runtime, path) {
  const state = runtime.fileStates?.get(path);
  if (!state) return null;
  return {
    runtimePending: state.runtimeRevision !== state.revision,
    recoveryPending: state.recoveryRevision !== state.revision,
    diskModified: state.diskRevision !== state.revision,
  };
}
