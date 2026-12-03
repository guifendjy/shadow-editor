import test from 'node:test';
import assert from 'node:assert/strict';
import persistence from '../state/persistence.js';
import { projectStore } from '../state/project-store.js';
import { captureProject, shouldWarnBeforeUnload } from '../state/project-recovery.js';
import { createProject, initializeFileStates, recordContent } from '../state/project-state.js';

const bytes = value => new TextEncoder().encode(value);
const decode = value => new TextDecoder().decode(value);
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function app() {
  const files = new Map([['index.js', bytes('starter')], ['image.bin', new Uint8Array([0, 255, 7])]]);
  const state = {
    ...persistence, project: createProject({ name: 'test', origin: 'template' }),
    recoveryState: 'pending', runtime: { saves: new Map(), fileStates: new Map(), recoveryVersion: 1, storedRevision: 0, workspaceGeneration: 0 },
    openTabs: [{ path: 'index.js', isPinned: true }], activeFile: { path: 'index.js' }, files: [], showTerminal: true,
    WebContainerInstance: { fs: {
      async readdir(path) {
        if (path === 'empty') return [];
        assert.equal(path, '/');
        return [...files.keys()].map(name => ({ name, isDirectory: () => false, isFile: () => true })).concat([
          { name: 'empty', isDirectory: () => true },
          { name: 'node_modules', isDirectory: () => true },
        ]);
      },
      async readFile(path) { return files.get(path); },
    } },
    refreshModifiedFlags() {}, logToOutput() {}, async refreshProjectLibrary() {},
  };
  initializeFileStates(state.runtime, { 'index.js': { file: { contents: 'starter' } } }, false);
  return { state, files };
}
function storeMock(t, save) {
  const original = projectStore.save;
  projectStore.save = save;
  t.after(() => { projectStore.save = original; });
}

test('recovery includes binary assets and empty directories but skips installed dependencies', async () => {
  const { state } = app();
  const snapshot = await captureProject(state, state.WebContainerInstance);
  assert.equal(decode(snapshot.tree['index.js'].file.contents), 'starter');
  assert.deepEqual(snapshot.tree['image.bin'].file.contents, new Uint8Array([0, 255, 7]));
  assert.deepEqual(Object.keys(snapshot.tree.empty.directory), []);
  assert.equal(snapshot.tree.node_modules, undefined);
  assert.equal(snapshot.diskPending, true);
  assert.equal(snapshot.ui.activePath, 'index.js');
});

test('recovery overlays pending edits, including closed/deleted runtime files', async () => {
  const { state } = app();
  state.runtime.saves.set('index', { dirty: true, file: { path: 'index.js' }, content: 'newer editor text' });
  state.runtime.saves.set('closed', { dirty: true, file: { path: 'src/closed.js' }, content: 'closed tab edit' });
  const snapshot = await captureProject(state, state.WebContainerInstance);
  assert.equal(decode(snapshot.tree['index.js'].file.contents), 'newer editor text');
  assert.equal(decode(snapshot.tree.src.directory['closed.js'].file.contents), 'closed tab edit');
});

test('deleted files stay absent from the recovered tree and retain disk deletion tracking', async () => {
  const { state } = app();
  recordContent(state.runtime, 'deleted.js', 'original', { inRuntime: true, onDisk: true });
  const snapshot = await captureProject(state, state.WebContainerInstance);
  assert.equal(snapshot.tree['deleted.js'], undefined);
  assert.equal(new Map(snapshot.fileStates).get('deleted.js').deleted, true);
  assert.equal(snapshot.diskPending, true);
});

test('refresh warning distinguishes recoverability from disk save status', () => {
  const { state } = app();
  assert.equal(shouldWarnBeforeUnload(state), true);
  state.recoveryState = 'saved';
  assert.equal(shouldWarnBeforeUnload(state), true, 'an untouched template still has no disk copy');
  recordContent(state.runtime, 'index.js', 'starter', { inRuntime: true, onDisk: true });
  assert.equal(shouldWarnBeforeUnload(state), false);
  state.runtime.diskSaveInProgress = true;
  assert.equal(shouldWarnBeforeUnload(state), true);
  state.project = null;
  assert.equal(shouldWarnBeforeUnload(state), false);
});

test('a successful recovery advances only recovery status, not disk status', async t => {
  const { state } = app();
  storeMock(t, async (snapshot, expected) => { assert.equal(expected, 0); return 1; });
  assert.equal(await state.persistProject(), true);
  assert.equal(state.recoveryState, 'saved');
  const file = state.runtime.fileStates.get('index.js');
  assert.equal(file.recoveryRevision, file.revision);
  assert.equal(file.diskRevision, null);
  assert.equal(state.runtime.storedRevision, 1);
});

test('storage failure keeps the last acknowledged revision and enables refresh protection', async t => {
  const { state } = app(); state.runtime.storedRevision = 2;
  storeMock(t, async () => { throw new DOMException('Storage quota exhausted', 'QuotaExceededError'); });
  assert.equal(await state.persistProject(), false);
  assert.equal(state.runtime.storedRevision, 2);
  assert.equal(state.recoveryState, 'error');
  assert.match(state.recoveryMessage, /Save to disk before reloading/);
  assert.equal(shouldWarnBeforeUnload(state), true);
});

test('changes during scanning invalidate a snapshot before it reaches storage', async t => {
  const { state } = app(); let writes = 0;
  storeMock(t, async () => { writes++; return 1; });
  const original = state.WebContainerInstance.fs.readFile;
  state.WebContainerInstance.fs.readFile = async path => { state.runtime.recoveryVersion++; return original(path); };
  assert.equal(await state.persistProject(), false);
  clearTimeout(state.runtime.recoveryTimer);
  assert.equal(writes, 0);
});

test('edits during a storage commit stay pending and cannot be overwritten by that snapshot', async t => {
  const { state } = app(); const started = deferred(), finish = deferred();
  storeMock(t, async () => { started.resolve(); await finish.promise; return 1; });
  const saving = state.persistProject(); await started.promise;
  recordContent(state.runtime, 'index.js', 'newest edit');
  state.runtime.recoveryVersion++;
  finish.resolve();
  assert.equal(await saving, false);
  clearTimeout(state.runtime.recoveryTimer);
  assert.equal(decode(state.runtime.fileStates.get('index.js').content), 'newest edit');
  assert.equal(state.recoveryState, 'pending');
  assert.equal(state.runtime.persistedVersion, 1);
  assert.equal(state.runtime.recoveryVersion, 2);
});

test('late scans from a replaced workspace do not commit or change the new project', async t => {
  const { state } = app(); const gate = deferred(); let writes = 0;
  storeMock(t, async () => { writes++; return 1; });
  state.WebContainerInstance.fs.readFile = async () => { await gate.promise; return bytes('old'); };
  const saving = state.persistProject();
  state.runtime.workspaceGeneration++; state.project = createProject({ name: 'new', origin: 'empty' });
  gate.resolve(); await saving;
  assert.equal(writes, 0); assert.equal(state.project.name, 'new');
});


test('successful recovery removes stale tracking for deleted browser-only files', async t => {
  const { state } = app();
  recordContent(state.runtime, 'removed.js', 'old', { inRuntime: true });
  storeMock(t, async () => 1);
  assert.equal(await state.persistProject(), true);
  assert.equal(state.runtime.fileStates.has('removed.js'), false);
});
