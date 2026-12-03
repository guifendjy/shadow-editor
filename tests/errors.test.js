import test from 'node:test';
import assert from 'node:assert/strict';
import errors from '../state/errors.js';
import shell from '../state/shell.js';
import workspace from '../state/workspace.js';

function context() {
  const logs = [];
  return {
    ...errors, ...shell, ...workspace, ERROR: null,
    runtime: { boot: null, watcher: null, disposables: [] },
    WebContainerInstance: null, shellProcess: null, files: [],
    loadingWorkspace: false, isAppReady: false, mode: null,
    logs, logToOutput(...args) { logs.push(args); },
  };
}
function browserGlobal(t, key, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
}

test('central errors deduplicate, dismiss, and retain major failures over cancellation', () => {
  const state = context();
  const failure = { code: 'BOOT', source: 'Workspace', title: 'Cannot start', message: 'Try again', cause: new Error('engine unavailable') };
  const first = state.raiseError(failure);
  state.raiseError(failure);
  assert.equal(state.ERROR, first);
  assert.equal(state.logs.length, 1);
  state.raiseError({ code: 'CANCEL', kind: 'notice' });
  assert.equal(state.ERROR, first);
  state.clearError('UNRELATED');
  assert.equal(state.ERROR, first);
  state.clearError('BOOT');
  assert.equal(state.ERROR, null);
});

test('cancelled folder selection produces a notice and always releases loading', async t => {
  browserGlobal(t, 'window', { async showDirectoryPicker() { throw new DOMException('Cancelled', 'AbortError'); } });
  const state = context();
  await state.openWorkspaceFromDevice();
  assert.equal(state.ERROR.code, 'FOLDER_CANCELLED');
  assert.equal(state.ERROR.kind, 'notice');
  assert.equal(state.loadingWorkspace, false);
  assert.equal(state.WebContainerInstance, null);
});

test('folder permission failure is visible from setup', async t => {
  browserGlobal(t, 'window', { async showDirectoryPicker() { throw new DOMException('Denied', 'NotAllowedError'); } });
  const state = context();
  await state.openWorkspaceFromDevice();
  assert.equal(state.ERROR.code, 'FOLDER_OPEN_FAILED');
  assert.equal(state.ERROR.kind, 'error');
  assert.equal(state.loadingWorkspace, false);
});

test('runtime boot failure is handled and a later startup can succeed', async t => {
  browserGlobal(t, 'requestAnimationFrame', callback => callback());
  const state = context();
  state.bootWebContainer = () => { throw new Error('boot failed'); };
  assert.equal(await state.initWorkspace(), false);
  assert.equal(state.ERROR.code, 'WORKSPACE_BOOT_FAILED');
  assert.equal(state.runtime.boot, null);
  assert.equal(state.loadingWorkspace, false);
  state.bootWebContainer = async () => ({ async mount() {}, teardown() {} });
  state.bootTerminalShell = async () => {};
  state.refreshWorkspaceFiles = async () => {};
  assert.equal(await state.initWorkspace(), true);
  assert.equal(state.ERROR, null);
  assert.equal(state.isAppReady, true);
});

test('shell startup failure survives cleanup errors and returns to setup', async t => {
  browserGlobal(t, 'requestAnimationFrame', callback => callback());
  const state = context();
  let tornDown = false;
  state.bootWebContainer = async () => ({ async mount() {}, teardown() { tornDown = true; } });
  state.runtime.disposables.push(() => { throw new Error('cleanup failed'); });
  state.bootTerminalShell = async () => { throw new Error('jsh failed'); };
  assert.equal(await state.initWorkspace(), false);
  assert.equal(state.ERROR.code, 'SHELL_BOOT_FAILED');
  assert.equal(state.ERROR.details, 'jsh failed');
  assert.equal(tornDown, true);
  assert.equal(state.WebContainerInstance, null);
  assert.equal(state.isAppReady, false);
  assert.equal(state.loadingWorkspace, false);
});

test('failed template boot does not announce success or open the terminal', async () => {
  const state = context();
  state.initWorkspace = async () => false;
  state.showTerminal = false;
  await state.bootFromTemplate('node-basic');
  assert.equal(state.showTerminal, false);
  assert.equal(state.logs.length, 0);
});

function fakeShell(state) {
  let finish;
  const process = {
    output: new ReadableStream({ start(controller) { controller.close(); } }),
    input: new WritableStream(),
    exit: new Promise(resolve => { finish = resolve; }),
    resize() {}, kill() {},
  };
  const container = { on() { return () => {}; }, async spawn() { return process; }, teardown() {} };
  const terminal = { cols: 80, rows: 24, write() {}, onData() { return { dispose() {} }; }, onResize() { return { dispose() {} }; } };
  state.WebContainerInstance = container;
  return { process, container, terminal, finish: code => finish(code) };
}

test('unexpected shell termination reports one major error', async () => {
  const state = context();
  const fake = fakeShell(state);
  state.shellProcess = await state.startShell(fake.container, fake.terminal);
  fake.finish(1);
  await Promise.resolve();
  assert.equal(state.ERROR.code, 'SHELL_CONNECTION_LOST');
  assert.equal(state.shellProcess, null);
});

test('normal shell exit and intentional cleanup do not report major errors', async () => {
  for (const cleanup of [false, true]) {
    const state = context();
    const fake = fakeShell(state);
    state.shellProcess = await state.startShell(fake.container, fake.terminal);
    if (cleanup) state.cleanupWorkspaceRuntime();
    fake.finish(cleanup ? 1 : 0);
    await Promise.resolve();
    assert.equal(state.ERROR, null);
  }
});
