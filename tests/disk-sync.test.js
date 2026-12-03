import test from 'node:test';
import assert from 'node:assert/strict';
import sync from '../state/disk-sync.js';
import { reconcileSnapshot } from '../state/disk-reconcile.js';
import { initializeFileStates } from '../state/project-state.js';
const file = text => ({ file: { contents: new TextEncoder().encode(text) } });

test('denied folder access keeps the complete recovery snapshot and explains how to retry', async () => {
  const snapshot = { project: { directoryHandle: { queryPermission: async () => 'denied' } }, tree: { a: file('mine') }, diskConflicts: [{ path: 'a' }] };
  const state = { ...sync, generateWorkspaceData() { throw new Error('must not read'); } };
  const restored = await state.prepareDiskRecovery(snapshot);
  assert.equal(restored.tree, snapshot.tree);
  assert.equal(restored.diskConflicts, snapshot.diskConflicts);
  assert.equal(restored.project.folderAccess, 'permission');
  assert.match(state.diskSyncMessage, /recovery copy.*Check disk/);
});

test('a disk read from a replaced workspace cannot apply results', async () => {
  let finish;
  const state = { ...sync, runtime: { workspaceGeneration: 0 }, project: { id: 'one', directoryHandle: {} }, WebContainerInstance: {}, readLinkedDisk: () => new Promise(resolve => { finish = resolve; }) };
  const checking = state.checkExternalDiskChanges();
  state.project = { id: 'two' }; state.runtime.workspaceGeneration++;
  finish({ a: file('old') });
  assert.equal(await checking, false);
  assert.equal(state.project.id, 'two');
  assert.equal(state.diskSyncMessage, '');
});

test('Save both creates its copy before changing the original, including on write failure', async () => {
  const runtime = { fileStates: new Map(), saves: new Map() };
  initializeFileStates(runtime, { a: file('base') }, true);
  const before = { tree: { a: file('mine') }, fileStates: [...runtime.fileStates] };
  const after = reconcileSnapshot(before, { a: file('theirs') }, { path: 'a', choice: 'both', copyPath: 'a-copy' });
  const files = new Map([['a', new TextEncoder().encode('mine')]]);
  const state = { ...sync, runtime, WebContainerInstance: { fs: {
    readdir: async () => [...files.keys()],
    writeFile: async path => { assert.equal(path, 'a-copy'); throw new Error('write failed'); },
  } } };
  await assert.rejects(state.applyDiskSnapshot(before, after, () => true, 'a-copy'), /write failed/);
  assert.equal(new TextDecoder().decode(files.get('a')), 'mine');
});

test('terminal edits detected immediately before replacement are not overwritten', async () => {
  const before = { tree: { a: file('old') } }, after = { tree: { a: file('disk') } };
  const state = { ...sync, WebContainerInstance: { fs: { readFile: async () => new TextEncoder().encode('terminal edit'), writeFile: () => assert.fail('must not overwrite') } } };
  await assert.rejects(state.applyDiskSnapshot(before, after, () => true), /changed while checking/);
});
