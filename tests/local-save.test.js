import test from 'node:test';
import assert from 'node:assert/strict';
import editor from '../state/editor.js';
import workspace from '../state/workspace.js';
import errors from '../state/errors.js';
import { createProject, recordContent, isDiskModified } from '../state/project-state.js';

const encode = text => new TextEncoder().encode(text);
function setup(t, { confirm = true, permission = 'granted', diskContent = 'original' } = {}) {
  const calls = { picker: 0, confirm: 0, permission: 0, writes: [], closed: 0 };
  const disk = new Map(diskContent == null ? [] : [['a.js', diskContent]]);
  const handle = {
    name: 'local-project',
    async requestPermission(options) { calls.permission++; assert.equal(options.mode, 'readwrite'); return permission; },
    async getFileHandle(name, options) {
      if (!disk.has(name) && !options?.create) throw new DOMException('missing', 'NotFoundError');
      return {
        async getFile() { return new Blob([disk.get(name)]); },
        async createWritable() { let pending; return {
          async write(data) { pending = new TextDecoder().decode(data); calls.writes.push(name); },
          async close() { disk.set(name, pending); calls.closed++; }, async abort() {},
        }; },
      };
    },
  };
  const oldWindow = globalThis.window;
  globalThis.window = {
    confirm(message) { calls.confirm++; assert.match(message, /local-project.*on your device/); return confirm; },
    async showDirectoryPicker() { calls.picker++; throw new Error('Must reuse linked directory'); },
  };
  t.after(() => { globalThis.window = oldWindow; });
  const item = { id: 'a', path: 'a.js', name: 'a.js', type: 'file', isModified: true };
  const state = {
    ...editor, ...workspace, ...errors, ERROR: null, outputLogs: [],
    project: createProject({ name: 'local-project', origin: 'device', directoryHandle: handle }),
    runtime: { saves: new Map(), fileStates: new Map(), workspaceGeneration: 0 },
    files: [item], openTabs: [item], activeFile: item, loadingWorkspace: false,
    WebContainerInstance: { fs: {
      async readFile() { return encode('edited'); },
      async readdir() { return [{ name: 'a.js', isDirectory: () => false }]; },
    } },
  };
  recordContent(state.runtime, 'a.js', 'original', { inRuntime: true, onDisk: true });
  recordContent(state.runtime, 'a.js', 'edited', { inRuntime: true });
  return { state, calls, disk };
}

test('local Save confirms, requests write permission, and reuses the original handle', async t => {
  const { state, calls, disk } = setup(t);
  await state.saveWorkspace();
  assert.equal(calls.picker, 0); assert.equal(calls.confirm, 1); assert.equal(calls.permission, 1);
  assert.equal(disk.get('a.js'), 'edited'); assert.equal(calls.closed, 1);
  assert.equal(state.activeFile.isModified, false); assert.equal(state.ERROR, null);
  await state.saveWorkspace();
  assert.equal(calls.confirm, 2); assert.equal(calls.closed, 1, 'unchanged files are not rewritten');
});

test('cancelling confirmation performs no permission request or disk writes', async t => {
  const { state, calls } = setup(t, { confirm: false });
  await state.saveWorkspace();
  assert.equal(calls.permission, 0); assert.deepEqual(calls.writes, []);
  assert.equal(state.ERROR, null); assert.equal(state.activeFile.isModified, true);
  assert.equal(state.runtime.diskSaveInProgress, false);
});

test('denied write permission keeps edits and offers retry without another picker', async t => {
  const { state, calls } = setup(t, { permission: 'denied' });
  await state.saveWorkspace();
  assert.deepEqual(calls.writes, []); assert.equal(calls.picker, 0);
  assert.equal(state.ERROR.code, 'WORKSPACE_WRITE_PERMISSION');
  assert.equal(state.activeFile.isModified, true);
  assert.equal(state.runtime.diskSaveInProgress, false);
});

test('external changes and deleted files are not overwritten or recreated silently', async t => {
  for (const diskContent of ['external edit', null]) {
    await t.test(String(diskContent), async t => {
    const { state, calls, disk } = setup(t, { diskContent });
    await state.saveWorkspace();
    assert.deepEqual(calls.writes, []); assert.equal(disk.get('a.js'), diskContent ?? undefined);
    assert.equal(state.ERROR.code, 'WORKSPACE_SAVE_FAILED');
    assert.equal(isDiskModified(state.runtime, 'a.js'), true);
    });
  }
});

test('new files can be saved to the linked directory', async t => {
  const { state, calls, disk } = setup(t, { diskContent: null });
  state.runtime.fileStates.clear();
  recordContent(state.runtime, 'a.js', 'edited', { inRuntime: true });
  await state.saveWorkspace();
  assert.equal(disk.get('a.js'), 'edited'); assert.equal(calls.closed, 1);
  assert.equal(state.ERROR, null);
});

test('device-folder import passes its selected root handle into project initialization', async t => {
  const oldWindow = globalThis.window;
  const handle = { name: 'device-folder' };
  globalThis.window = { async showDirectoryPicker() { return handle; } };
  t.after(() => { globalThis.window = oldWindow; });
  let options;
  const state = { ...workspace, loadingWorkspace: false, WebContainerInstance: null,
    async generateWorkspaceData() { return { files: [], webContainerTree: {} }; },
    async initWorkspace(tree, mode, metadata) { options = metadata; return true; },
    raiseError(error) { assert.fail(JSON.stringify(error)); },
  };
  await state.openWorkspaceFromDevice();
  assert.equal(options.directoryHandle, handle);
  assert.equal(options.name, 'device-folder');
});
