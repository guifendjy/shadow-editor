import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createEntry } from '../state/entry-creation.js';
import workspace from '../state/workspace.js';

const execute = promisify(execFile);
test('creation preserves regex escapes when the runtime unescapes command arguments', async t => {
  const root = await mkdtemp(join(tmpdir(), 'shadow-webcontainer-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const container = { async spawn(command, args, options) {
    // WebContainer's -e transport consumes escapes; env values remain intact.
    assert.doesNotMatch(options.env.SHADOW_ENTRY_SCRIPT, /[\r\n]/);
    const parsedArgs = args.map(arg => arg.replace(/\\(.)/g, '$1'));
    return { exit: execute(process.execPath, parsedArgs, {
      cwd: root, env: { ...process.env, ...options.env },
    }).then(() => 0, error => error.code) };
  } };
  for (const [parentPath, name, kind] of [
    ['', 'hello.js', 'file'], ['', 'new folder', 'folder'],
    ['new folder', '日本語.txt', 'file'],
  ]) {
    assert.equal((await createEntry(container, { parentPath, name, kind })).status, 'created');
  }
  assert.equal(await readFile(join(root, 'new folder', '日本語.txt'), 'utf8'), '');
  assert.equal((await createEntry(container, { parentPath: '', name: 'hello.js', kind: 'file' })).status, 'failed');
  assert.equal((await createEntry(container, { parentPath: '', name: 'bad/name', kind: 'file' })).status, 'failed');
});

test('browser Vite templates supply dev, build and preview with compatible dependency majors', async t => {
  const original = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = callback => callback();
  t.after(() => { globalThis.requestAnimationFrame = original; });
  for (const name of ['vite-react', 'vite-svelte', 'vite-vanilla']) {
    let tree;
    const state = {
      loadingWorkspace: false, WebContainerInstance: null,
      async initWorkspace(value) { tree = value; return true; },
      logToOutput() {}, fitAddon: { fit() {} },
      raiseError(error) { assert.fail(JSON.stringify(error)); },
    };
    await workspace.bootFromTemplate.call(state, name);
    const pkg = JSON.parse(tree['package.json'].file.contents);
    assert.match(pkg.scripts.dev, /vite --host/);
    assert.equal(pkg.scripts.build, 'vite build');
    assert.match(pkg.scripts.preview, /vite preview --host/);
    assert.match((pkg.dependencies || pkg.devDependencies).vite, /^\^7\./);
    assert.ok(tree['index.html']);
    if (name === 'vite-svelte') {
      assert.match(pkg.devDependencies['@sveltejs/vite-plugin-svelte'], /^\^6\./);
      assert.ok(tree['App.svelte']);
      assert.match(tree['vite.config.js'].file.contents, /svelte\(\)/);
    }
  }
});
