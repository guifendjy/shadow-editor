import { sameContent, recordContent } from './project-state.js';

export const directory = () => ({ directory: Object.create(null) });
export function equalEntry(a, b) {
  if (!a || !b) return !a && !b;
  if (a.file || b.file) return !!a.file && !!b.file && sameContent(a.file.contents, b.file.contents);
  const keys = Object.keys(a.directory);
  return keys.length === Object.keys(b.directory).length && keys.every(key => equalEntry(a.directory[key], Object.hasOwn(b.directory, key) ? b.directory[key] : null));
}
export function flatten(tree, prefix = '', result = new Map()) {
  for (const [name, entry] of Object.entries(tree)) {
    const path = prefix ? `${prefix}/${name}` : name;
    result.set(path, entry);
    if (entry.directory) flatten(entry.directory, path, result);
  }
  return result;
}
export function putEntry(tree, path, entry) {
  const parts = path.split('/');
  for (const key of parts.slice(0, -1)) {
    if (!Object.hasOwn(tree, key)) tree[key] = directory();
    if (!tree[key].directory) throw new Error(`Conflicting folder at ${path}`);
    tree = tree[key].directory;
  }
  if (entry) Object.defineProperty(tree, parts.at(-1), { value: entry, enumerable: true, configurable: true, writable: true });
  else delete tree[parts.at(-1)];
}
const child = (entry, name) => Object.hasOwn(entry?.directory || {}, name) ? entry.directory[name] : null;
const under = (path, root) => path === root || path.startsWith(`${root}/`);

// Merge snapshots without writing to either filesystem. Null means deletion.
export function reconcileSnapshot(snapshot, diskTree, resolution = null) {
  const baseline = Object.create(null);
  for (const path of snapshot.diskDirectories || []) putEntry(baseline, path, directory());
  for (const [path, state] of snapshot.fileStates)
    if (state.diskContent != null) putEntry(baseline, path, { file: { contents: state.diskContent } });
  const conflicts = [];
  const merge = (base, local, disk, path) => {
    if (resolution?.path === path) return resolution.choice === 'keep' ? local : disk;
    if (equalEntry(local, disk)) return local;
    if (equalEntry(local, base)) return disk;
    if (equalEntry(disk, base)) return local;
    if ([base, local, disk].every(entry => !entry || entry.directory)) {
      const result = directory();
      for (const name of new Set([base, local, disk].flatMap(entry => Object.keys(entry?.directory || {})))) {
        const entry = merge(child(base, name), child(local, name), child(disk, name), path ? `${path}/${name}` : name);
        if (entry) Object.defineProperty(result.directory, name, { value: entry, enumerable: true, configurable: true, writable: true });
      }
      return result;
    }
    conflicts.push({ path, local: local || null, disk: disk || null });
    return local;
  };
  const tree = structuredClone(merge({ directory: baseline }, { directory: snapshot.tree }, { directory: diskTree }, '').directory);
  if (resolution?.choice === 'both') {
    const local = flatten(snapshot.tree).get(resolution.path);
    if (local) putEntry(tree, resolution.copyPath, structuredClone(local));
  }
  const localEntries = flatten(tree), diskEntries = flatten(diskTree);
  const old = new Map(snapshot.fileStates), states = new Map();
  for (const path of new Set([...old.keys(), ...localEntries.keys(), ...diskEntries.keys()])) {
    const local = localEntries.get(path), disk = diskEntries.get(path);
    const conflict = conflicts.some(item => under(path, item.path));
    if (local?.file) {
      if (old.has(path)) states.set(path, { ...old.get(path) });
      const state = recordContent({ fileStates: states }, path, local.file.contents, { inRuntime: true });
      if (!conflict) {
        state.diskContent = disk?.file?.contents ?? null;
        state.diskRevision = sameContent(state.content, state.diskContent) ? state.revision : null;
        // A file kept after an external deletion is still an unsaved change.
        if (!disk) state.initialContent = null;
      }
    } else if (disk?.file || (conflict && old.get(path)?.diskContent != null)) {
      states.set(path, { ...old.get(path), deleted: true, diskContent: conflict ? old.get(path)?.diskContent : disk.file.contents, diskRevision: null });
    }
  }
  return { ...snapshot, tree, fileStates: [...states], diskConflicts: conflicts,
    diskDirectories: [...new Set([...diskEntries].filter(([path, entry]) => entry.directory && !conflicts.some(item => under(path, item.path))).map(([path]) => path).concat((snapshot.diskDirectories || []).filter(path => conflicts.some(item => under(path, item.path)))))],
    diskPending: conflicts.length > 0 || [...states.values()].some(state => state.deleted || state.diskRevision !== state.revision) };
}
