import test from 'node:test';
import assert from 'node:assert/strict';
import editor from '../state/editor.js';
import tabs from '../state/tabs.js';
import workspace from '../state/workspace.js';
import explorer from '../state/explorer.js';
import errors from '../state/errors.js';

function context(fs = {}) {
  return {
    ...editor, ...tabs, ...workspace, ...explorer, ...errors, ERROR: null,
    runtime: { saves: new Map(), syncing: new Set(), opening: new Map(), openSequence: 0, scanSequence: 0 },
    WebContainerInstance: { fs }, files: [], openTabs: [], activeFile: null,
    EditorInstances: {}, outputLogs: [], instantiateEditor() {},
  };
}
const file = (id) => ({ id, path: `${id}.js`, name: `${id}.js`, type: 'file', isPinned: false });

test('runtime writes serialize and preserve the latest edit without claiming disk save', async () => {
  const writes = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const state = context({ async writeFile(path, content) { writes.push(content); if (content === 'first') await gate; } });
  const item = file('a');
  state.openTabs = [item];
  state.queueFileSave(item, 'first');
  const first = state.flushFileSave(item);
  await Promise.resolve();
  state.queueFileSave(item, 'second');
  const second = state.flushFileSave(item);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(writes, ['first', 'second']);
  assert.equal(state.openTabs[0].content, 'second');
  assert.equal(state.openTabs[0].isModified, true);
  await state.flushFileSave(item);
  assert.equal(writes.length, 2, 'clean saves must not overwrite external changes');
});

test('failed autosave retains dirty content', async () => {
  const state = context({ async writeFile() { throw new Error('disk error'); } });
  const item = file('a');
  state.queueFileSave(item, 'unsaved');
  await state.flushFileSave(item);
  assert.equal(state.runtime.saves.get(item.id).dirty, true);
  assert.equal(state.outputLogs.at(-1).type, 'error');
});

test('a slow open cannot replace the latest selected tab', async () => {
  let release;
  const state = context({ readFile(path) { return path === '/a.js' ? new Promise(resolve => { release = resolve; }) : Promise.resolve('b'); } });
  const first = state.openFile(file('a'), false);
  await Promise.resolve();
  await state.openFile(file('b'), false);
  release('a');
  await first;
  assert.equal(state.activeFile.id, 'b');
  assert.deepEqual(state.openTabs.map(tab => tab.id), ['b']);
});

test('replacing a preview disposes its editor', async () => {
  const state = context({ async readFile() { return ''; } });
  let destroyed = 0;
  state.openTabs = [file('a')];
  state.EditorInstances.a = { destroy() { destroyed++; } };
  await state.openFile(file('b'), false);
  assert.equal(destroyed, 1);
  assert.equal(state.EditorInstances.a, undefined);
});

test('watcher keeps a dirty edit instead of replacing it', async () => {
  let reads = 0;
  const state = context({ async readFile() { reads++; return 'external'; } });
  state.openTabs = [{ ...file('a'), viewType: 'text', content: 'local' }];
  state.runtime.saves.set('a', { dirty: true });
  await state.syncFileContent('a.js');
  assert.equal(reads, 0);
  assert.equal(state.openTabs[0].content, 'local');
});

test('filesystem refresh preserves IDs and computes nested visibility', async () => {
  const dir = name => ({ name, isDirectory: () => true });
  const item = name => ({ name, isDirectory: () => false });
  const state = context({ async readdir(path) { return path === '/' ? [dir('src'), item('root.js')] : [item('child.js')]; } });
  state.files = [{ id: 'src-id', path: 'src', isOpen: true }];
  await state.refreshWorkspaceFiles();
  assert.equal(state.files[0].id, 'src-id');
  assert.equal(state.files[1].path, 'src/child.js');
  assert.equal(state.files[1].isVisible, true);
});
