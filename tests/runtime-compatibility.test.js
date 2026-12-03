import test from 'node:test';
import assert from 'node:assert/strict';
import { createRuntimeOutputMonitor, diagnoseRuntimeOutput } from '../state/runtime-compatibility.js';
import shell from '../state/shell.js';

test('specific native, engine, and peer errors produce different advice', () => {
  assert.equal(diagnoseRuntimeOutput('Error: Cannot find native binding\nnode_modules/rolldown/dist/binding.js').code, 'VITE_NATIVE_BINDING');
  assert.equal(diagnoseRuntimeOutput('Error: Cannot find native binding').code, 'NATIVE_DEPENDENCY');
  assert.equal(diagnoseRuntimeOutput('gyp ERR! build error').code, 'NATIVE_DEPENDENCY');
  assert.equal(diagnoseRuntimeOutput('Error: Cannot load native addon').code, 'NATIVE_DEPENDENCY');
  assert.equal(diagnoseRuntimeOutput('npm WARN EBADENGINE Unsupported engine').code, 'NODE_ENGINE');
  assert.equal(diagnoseRuntimeOutput('Vite requires Node.js version 20.19+ or 22.12+.').code, 'NODE_ENGINE');
  assert.equal(diagnoseRuntimeOutput('npm error ERESOLVE unable to resolve dependency tree').code, 'DEPENDENCY_PEERS');
});

test('ordinary warnings and unrelated errors do not produce compatibility advice', () => {
  for (const text of ['npm warn deprecated old-package', 'npm notice New major version of npm available',
    '5 packages are looking for funding', 'ExperimentalWarning: WASI is an experimental feature',
    'npm error ENOTFOUND registry.npmjs.org', 'Error: Cannot find module ./index.js',
    'vite v8.3.5 ready', 'Downloading @rolldown/binding-wasm32-wasi']) {
    assert.equal(diagnoseRuntimeOutput(text), null, text);
  }
});

test('split colored output deduplicates and upgrades generic advice with stack context', () => {
  const found = [];
  const monitor = createRuntimeOutputMonitor(warning => found.push(warning));
  for (const part of ['\x1b[3', '1mError: Cannot find nat', 'ive binding\x1b[0m', '\n', 'at node_modules/rolldown/dist/binding.js', '\n']) monitor.push(part);
  assert.deepEqual(found.map(x => x.code), ['NATIVE_DEPENDENCY', 'VITE_NATIVE_BINDING']);
  monitor.reset();
  monitor.push('npm ERR! ERESOLVE');
  assert.equal(found.at(-1).code, 'DEPENDENCY_PEERS');
});

test('bounded history forgets old failures and reset allows a later recurrence', () => {
  const found = [];
  const monitor = createRuntimeOutputMonitor(warning => found.push(warning));
  monitor.push('Error: Cannot find native binding');
  monitor.push('x'.repeat(20000));
  monitor.push('rolldown');
  assert.equal(found.length, 1);
  monitor.reset();
  monitor.push('Error: Cannot find native binding');
  assert.equal(found.length, 2);
});

test('shell preserves terminal bytes, keeps major errors separate, and ignores stale output', async () => {
  let output, onInput;
  const bytes = [], logs = [];
  const process = {
    output: new ReadableStream({ start(controller) { output = controller; } }),
    input: new WritableStream(), exit: new Promise(() => {}),
  };
  const container = { on() { return () => {}; }, async spawn() { return process; } };
  const terminal = { cols: 80, rows: 24, write(data) { bytes.push(data); },
    onData(callback) { onInput = callback; return { dispose() {} }; },
    onResize() { return { dispose() {} }; },
  };
  const error = { code: 'SAVE_FAILED' };
  const state = { ...shell, WebContainerInstance: container, ERROR: error,
    runtime: { disposables: [] }, logToOutput(...args) { logs.push(args); },
  };
  await state.startShell(container, terminal);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const text = '\x1b[31mError: Cannot find native binding\x1b[0m\nrolldown';
  output.enqueue(text); await flush();
  assert.deepEqual(bytes, [text]);
  assert.equal(state.compatibilityWarning.code, 'VITE_NATIVE_BINDING');
  assert.equal(state.ERROR, error);
  state.dismissCompatibilityWarning();
  output.enqueue('\nrolldown stack continued'); await flush();
  assert.equal(state.compatibilityWarning, null);
  onInput('npm run dev\r');
  output.enqueue(text); await flush();
  assert.equal(state.compatibilityWarning.code, 'VITE_NATIVE_BINDING');
  state.WebContainerInstance = {};
  output.enqueue('npm ERR! EBADENGINE'); await flush();
  assert.equal(logs.length, 2);
  output.close();
  for (const cleanup of state.runtime.disposables) cleanup();
});
