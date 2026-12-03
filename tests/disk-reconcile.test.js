import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileSnapshot, flatten, putEntry, equalEntry } from '../state/disk-reconcile.js';
import { initializeFileStates, isFileModified } from '../state/project-state.js';
const file = text => ({ file: { contents: new TextEncoder().encode(text) } });
const tree = paths => { const result = Object.create(null); for (const [path, text] of Object.entries(paths)) putEntry(result, path, file(text)); return result; };
const content = (snapshot, path) => { const entry = flatten(snapshot.tree).get(path); return entry?.file ? new TextDecoder().decode(entry.file.contents) : null; };
function snapshot(base, local = base) {
  const runtime = { fileStates: new Map() };
  initializeFileStates(runtime, tree(base), true);
  return { tree: tree(local), fileStates: [...runtime.fileStates], diskDirectories: [] };
}

test('three-way merge handles disk-only, local-only, identical and conflicting edits', () => {
  const base = { disk: 'base', local: 'base', same: 'base', conflict: 'base' };
  const result = reconcileSnapshot(snapshot(base, { ...base, local: 'mine', same: 'both', conflict: 'mine' }), tree({ ...base, disk: 'disk', same: 'both', conflict: 'theirs' }));
  assert.equal(content(result, 'disk'), 'disk'); assert.equal(content(result, 'local'), 'mine');
  assert.equal(content(result, 'same'), 'both'); assert.equal(content(result, 'conflict'), 'mine');
  assert.deepEqual(result.diskConflicts.map(c => c.path), ['conflict']);
  const runtime = { fileStates: new Map(result.fileStates) };
  assert.equal(isFileModified(runtime, 'disk'), false); assert.equal(isFileModified(runtime, 'same'), false);
  assert.equal(isFileModified(runtime, 'local'), true);
});

test('additions and deletions preserve edited or independently created versions', () => {
  const result = reconcileSnapshot(snapshot({ removed: 'base', edited: 'base', deletedLocally: 'base' }, { removed: 'base', edited: 'mine', collision: 'mine' }), tree({ added: 'new', deletedLocally: 'theirs', collision: 'theirs' }));
  assert.equal(content(result, 'removed'), null); assert.equal(content(result, 'added'), 'new');
  assert.equal(content(result, 'edited'), 'mine');
  assert.deepEqual(result.diskConflicts.map(c => c.path).sort(), ['collision', 'deletedLocally', 'edited']);
});

test('conflicts survive recovery and resolve without changing input snapshots', () => {
  const original = snapshot({ a: 'base' }, { a: 'mine' });
  const disk = tree({ a: 'theirs' });
  const conflict = reconcileSnapshot(original, disk);
  const restored = reconcileSnapshot(structuredClone(conflict), disk);
  assert.equal(restored.diskConflicts.length, 1);
  const kept = reconcileSnapshot(restored, disk, { path: 'a', choice: 'keep' });
  assert.equal(content(kept, 'a'), 'mine'); assert.equal(kept.diskConflicts.length, 0);
  assert.equal(reconcileSnapshot(kept, disk).diskConflicts.length, 0);
  const both = reconcileSnapshot(restored, disk, { path: 'a', choice: 'both', copyPath: 'a-copy' });
  assert.equal(content(both, 'a'), 'theirs'); assert.equal(content(both, 'a-copy'), 'mine');
  assert.equal(content(restored, 'a-copy'), null);
  assert.equal(isFileModified({ fileStates: new Map(both.fileStates) }, 'a-copy'), true);
});

test('accepting disk deletion removes the file; keeping edits retains a modified marker', () => {
  const conflict = reconcileSnapshot(snapshot({ a: 'base' }, { a: 'mine' }), tree({}));
  const kept = reconcileSnapshot(conflict, tree({}), { path: 'a', choice: 'keep' });
  assert.equal(isFileModified({ fileStates: new Map(kept.fileStates) }, 'a'), true);
  const removed = reconcileSnapshot(conflict, tree({}), { path: 'a', choice: 'disk' });
  assert.equal(content(removed, 'a'), null); assert.equal(removed.fileStates.length, 0);
});

test('binary comparisons, empty directories, and file/folder conflicts are preserved', () => {
  const s = snapshot({ a: 'base' }, { a: 'mine' });
  const disk = tree({ 'a/child': 'disk' });
  disk.empty = { directory: {} };
  const merged = reconcileSnapshot(s, disk);
  assert.equal(merged.diskConflicts[0].path, 'a');
  assert.equal(content(merged, 'a'), 'mine');
  assert.ok(merged.tree.empty.directory);
  const chosen = reconcileSnapshot(merged, disk, { path: 'a', choice: 'disk' });
  assert.equal(content(chosen, 'a/child'), 'disk');
  assert.equal(equalEntry({ file: { contents: new Uint8Array([0,255]) } }, { file: { contents: new Uint8Array([0,254]) } }), false);
});

test('prototype-like filenames remain ordinary files', () => {
  const s = snapshot({}); const disk = tree(Object.fromEntries([['__proto__/constructor', 'safe']]));
  const merged = reconcileSnapshot(s, disk);
  assert.equal(content(merged, '__proto__/constructor'), 'safe');
});
