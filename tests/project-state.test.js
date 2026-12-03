import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, initializeFileStates, recordContent, markDiskSaved, getFileSaveStatus, isDiskModified, isFileModified } from '../state/project-state.js';
import editor from '../state/editor.js';
import workspace from '../state/workspace.js';
import errors from '../state/errors.js';

const bytes = value => new TextEncoder().encode(value);
const item = { id: 'a', name: 'a.js', path: 'a.js', type: 'file', content: 'original', isModified: false };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function app() {
  const files = new Map([['a.js', bytes('original')]]);
  const state = {
    ...editor, ...workspace, ...errors,
    project: createProject({ name: 'test', origin: 'device' }),
    runtime: { saves: new Map(), fileStates: new Map(), syncing: new Set(), workspaceGeneration: 0 },
    files: [{ ...item }], openTabs: [{ ...item }], activeFile: { ...item },
    EditorInstances: {}, ERROR: null, outputLogs: [], loadingWorkspace: false,
    WebContainerInstance: { fs: {
      async writeFile(path, content) { files.set(path.replace(/^\//, ''), bytes(content)); },
      async readFile(path, encoding) { const data = files.get(path); return encoding ? new TextDecoder().decode(data) : data; },
      async readdir() { return [...files.keys()].map(name => ({ name, isDirectory: () => false })); },
    } },
  };
  recordContent(state.runtime, 'a.js', 'original', { inRuntime: true, onDisk: true });
  return { state, files };
}
function picker(t, writer) {
  const old = globalThis.window, disk = new Map();
  const handle = { name: 'exported', async requestPermission() { return 'granted'; },
    async *values() { for (const name of disk.keys()) yield { name }; },
    async getFileHandle(name, options) {
      if (!disk.has(name) && !options?.create) throw new DOMException('missing', 'NotFoundError');
      return { async getFile() { return new Blob([disk.get(name)]); }, async createWritable() {
        let data; return {
          async write(value) { data = value; await writer.write(value); },
          async close() { await writer.close(); disk.set(name, data); },
          async abort() { await writer.abort(); },
        };
      } };
    },
  };
  globalThis.window = { confirm: () => true, async showDirectoryPicker() { return handle; } };
  t.after(() => { globalThis.window = old; });
}

test('project records have stable identity, source, timestamps and opt-in disk autosave', () => {
  const handle = {};
  const project = createProject({ name: 'demo', origin: 'device', directoryHandle: handle });
  assert.ok(project.id); assert.equal(project.directoryHandle, handle);
  assert.equal(project.settings.autoSaveToDisk, false);
  assert.equal(project.recoveryStatus, 'unavailable');
  assert.equal(project.createdAt, project.lastOpenedAt);
  assert.equal(project.lastDiskSavedAt, null);
});

test('device files start clean; template files start unsaved with no browser recovery', () => {
  for (const onDisk of [true, false]) {
    const runtime = {};
    initializeFileStates(runtime, { src: { directory: { 'a.js': { file: { contents: 'hi' } } } } }, onDisk);
    assert.deepEqual(getFileSaveStatus(runtime, 'src/a.js'), { runtimePending: false, recoveryPending: true, diskModified: !onDisk });
  }
});

test('runtime writes and watcher echoes preserve disk dirtiness', async () => {
  const { state } = app();
  state.queueFileSave(item, 'changed');
  assert.equal(getFileSaveStatus(state.runtime, 'a.js').runtimePending, true);
  await state.flushFileSave(item);
  state.openTabs[0].viewType = 'text';
  await state.syncFileContent('a.js');
  assert.deepEqual(getFileSaveStatus(state.runtime, 'a.js'), { runtimePending: false, recoveryPending: true, diskModified: true });
  assert.equal(state.openTabs[0].isModified, true);
});

test('restoring the last disk content clears the disk marker but still needs a runtime write', async () => {
  const { state } = app();
  state.queueFileSave(item, 'changed'); await state.flushFileSave(item);
  state.queueFileSave(item, 'original');
  assert.equal(state.openTabs[0].isModified, false);
  assert.equal(getFileSaveStatus(state.runtime, 'a.js').runtimePending, true);
  await state.flushFileSave(item);
});

test('terminal writes to closed files mark them modified', async () => {
  const { state, files } = app(); state.openTabs = [];
  files.set('a.js', bytes('terminal change'));
  await state.syncFileContent('a.js');
  assert.equal(state.files[0].isModified, true);
  assert.equal(getFileSaveStatus(state.runtime, 'a.js').runtimePending, false);
});

test('a late disk close cannot clear a newer edit and a subsequent save clears it', async t => {
  const { state } = app(); const closing = deferred(), started = deferred();
  const written = [];
  picker(t, { async write(data) { written.push(new TextDecoder().decode(data)); },
    async close() { started.resolve(); await closing.promise; }, async abort() {} });
  state.queueFileSave(item, 'first');
  const saving = state.saveWorkspace(); await started.promise;
  state.queueFileSave(item, 'second'); await state.flushFileSave(item);
  closing.resolve(); await saving;
  assert.deepEqual(written, ['first']);
  assert.equal(state.openTabs[0].isModified, true);
  await state.saveWorkspace();
  assert.deepEqual(written, ['first', 'second']);
  assert.equal(state.openTabs[0].isModified, false);
  assert.equal(state.activeFile.isModified, false);
  assert.equal(state.files[0].isModified, false);
  assert.equal(getFileSaveStatus(state.runtime, 'a.js').recoveryPending, true);
});

test('failed disk close leaves modified markers and saved timestamp unchanged', async t => {
  const { state } = app();
  picker(t, { async write() {}, async close() { throw new Error('denied'); }, async abort() {} });
  state.queueFileSave(item, 'changed'); await state.saveWorkspace();
  assert.equal(state.openTabs[0].isModified, true);
  assert.equal(state.project.lastDiskSavedAt, null);
  assert.equal(state.ERROR.code, 'WORKSPACE_SAVE_FAILED');
  assert.equal(state.runtime.diskSaveInProgress, false);
});

test('Save flushes closed tab edits and prevents overlapping picker/save operations', async t => {
  const { state } = app(); const closing = deferred(), started = deferred(); const written = [];
  picker(t, { async write(data) { written.push(new TextDecoder().decode(data)); },
    async close() { started.resolve(); await closing.promise; }, async abort() {} });
  state.queueFileSave(item, 'closed edit'); state.openTabs = [];
  const saving = state.saveWorkspace(); await started.promise;
  await state.saveWorkspace(); closing.resolve(); await saving;
  assert.deepEqual(written, ['closed edit']);
  assert.equal(state.files[0].isModified, false);
});

test('queued runtime writes never target a replacement workspace', async () => {
  const { state } = app(); let writes = 0;
  state.queueFileSave(item, 'old workspace');
  const pending = state.flushFileSave(item);
  state.WebContainerInstance = { fs: { async writeFile() { writes++; } } };
  state.runtime.workspaceGeneration++;
  await pending;
  assert.equal(writes, 0);
  assert.equal(state.openTabs[0].isModified, true);
});

test('binary disk acknowledgement compares bytes without treating recovery as complete', () => {
  const runtime = {};
  recordContent(runtime, 'asset.bin', new Uint8Array([0, 255, 1]), { inRuntime: true });
  markDiskSaved(runtime, 'asset.bin', new Uint8Array([0, 255, 1]));
  assert.equal(isDiskModified(runtime, 'asset.bin'), false);
  recordContent(runtime, 'asset.bin', new Uint8Array([0, 255, 2]), { inRuntime: true });
  markDiskSaved(runtime, 'asset.bin', new Uint8Array([0, 255, 1]));
  assert.equal(isDiskModified(runtime, 'asset.bin'), true);
});


test('mounted template contents start unmodified without claiming they exist on disk', () => {
  const runtime = {};
  initializeFileStates(runtime, { 'a.js': { file: { contents: 'starter' } } }, false);
  assert.equal(isFileModified(runtime, 'a.js'), false);
  assert.equal(isDiskModified(runtime, 'a.js'), true);
  recordContent(runtime, 'a.js', 'edited');
  assert.equal(isFileModified(runtime, 'a.js'), true);
  recordContent(runtime, 'a.js', 'starter');
  assert.equal(isFileModified(runtime, 'a.js'), false);
  recordContent(runtime, 'a.js', 'saved edit');
  markDiskSaved(runtime, 'a.js', 'saved edit');
  assert.equal(isFileModified(runtime, 'a.js'), false);
  recordContent(runtime, 'a.js', 'starter');
  assert.equal(isFileModified(runtime, 'a.js'), true, 'after saving, compare against disk rather than the starter');
});

test('first runtime discovery is clean, subsequent runtime changes are modifications', () => {
  const runtime = {};
  recordContent(runtime, 'generated.js', 'generated', { inRuntime: true });
  assert.equal(isFileModified(runtime, 'generated.js'), false);
  recordContent(runtime, 'generated.js', 'changed', { inRuntime: true });
  assert.equal(isFileModified(runtime, 'generated.js'), true);
});

test('first export links an empty project and changes its mode without rewriting its origin', async t => {
  const { state } = app();
  state.project = createProject({ name: 'Untitled project', origin: 'empty' });
  state.runtime.fileStates.clear();
  recordContent(state.runtime, 'a.js', 'original', { inRuntime: true });
  picker(t, { async write() {}, async close() {}, async abort() {} });
  await state.saveWorkspace();
  assert.equal(state.project.directoryHandle.name, 'exported');
  assert.equal(state.project.name, 'exported');
  assert.equal(state.project.origin, 'empty');
  assert.equal(state.mode, 'WORKSPACE');
  assert.equal(state.project.folderAccess, 'available');
  assert.equal(state.diskPending, false);
});

test('failed Save to new folder preserves the old link and its disk baselines', async t => {
  const { state } = app(); const oldHandle = {};
  state.project.directoryHandle = oldHandle;
  const baseline = state.runtime.fileStates.get('a.js').diskContent;
  picker(t, { async write() {}, async close() { throw new Error('disk full'); }, async abort() {} });
  await state.saveWorkspace({ newFolder: true });
  assert.equal(state.project.directoryHandle, oldHandle);
  assert.equal(state.runtime.fileStates.get('a.js').diskContent, baseline);
  assert.equal(state.ERROR.code, 'WORKSPACE_SAVE_FAILED');
});

test('Save to new folder refuses nonempty destinations before writing', async t => {
  const { state } = app(); const old = globalThis.window;
  globalThis.window = { showDirectoryPicker: async () => ({ async *values() { yield { name: 'existing.txt' }; }, getFileHandle() { assert.fail('must not write'); } }) };
  t.after(() => { globalThis.window = old; });
  await state.saveWorkspace({ newFolder: true });
  assert.equal(state.project.directoryHandle, null);
  assert.equal(state.ERROR.code, 'WORKSPACE_SAVE_FAILED');
});
