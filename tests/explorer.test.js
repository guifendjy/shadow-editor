import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import explorer, { CREATE_ENTRY_SCRIPT, validateEntryName } from '../state/explorer.js';
const execute = promisify(execFile);
const exec = (command, args, options) => {
  const separator = args.indexOf('--');
  if (separator < 0) return execute(command, args, options);
  const [parent, name, kind] = args.slice(separator + 1);
  return execute(command, args.slice(0, separator), { ...options, env: { ...process.env, SHADOW_ENTRY_REQUEST: JSON.stringify({ parent, name, kind }) } });
};
const folder = { id: 'src', path: 'src', name: 'src', type: 'folder', depth: 0, isOpen: false };
const child = { id: 'code', path: 'src/code.js', name: 'code.js', type: 'file', depth: 1 };
function state() {
  return { ...explorer, runtime: { workspaceGeneration: 0 }, clearError() {}, files: [{...folder}, {...child}], selectedExplorerId: null, entryCreation: null,
    loadingWorkspace: false, WebContainerInstance: {}, activeFile: child,
    focusEntryInput() {}, isFolder: file => file.type === 'folder', logToOutput() {}, raiseError(value) { this.ERROR = value; },
  };
}

test('creation uses the selected folder, selected file parent, or workspace root', () => {
  for (const [selected, expected] of [['src','src'], ['code','src'], [null,''], ['missing','']]) {
    const app = state(); app.selectedExplorerId = selected;
    app.createWorkspaceEntry(false);
    assert.equal(app.entryCreation.parentPath, expected);
    assert.equal(app.activeFile, child);
  }
});

test('a draft keeps its destination and name when selection changes or commands repeat', () => {
  const app = state(); app.selectedExplorerId = 'src'; app.createWorkspaceEntry(false);
  app.updateEntryName({ target: { value: 'hello.js' } });
  app.selectExplorerItem(); app.createWorkspaceEntry(true);
  assert.equal(app.entryCreation.name, 'hello.js');
  assert.equal(app.entryCreation.parentPath, 'src');
  assert.equal(app.entryCreation.kind, 'file');
});

test('selection and expansion do not change the active editor', () => {
  const app = state(); app.selectExplorerItem(folder);
  assert.equal(app.activeFile, child);
  app.toggleExplorerFolder(folder);
  assert.equal(app.files[1].isVisible, true);
  app.toggleExplorerFolder(folder);
  assert.equal(app.files[1].isVisible, false);
});

test('inline validation rejects paths and invalid names but accepts dotfiles', () => {
  for (const name of ['', ' ', '.', '..', '../x', 'a/b', 'a\\b', 'x\0', 'test.', 'NUL.txt', ' leading', 'node_modules']) assert.ok(validateEntryName(name), name);
  for (const name of ['new.js', '.env', 'my folder', '日本語.txt']) assert.equal(validateEntryName(name), '');
});

test('duplicate names keep the draft and never attempt a filesystem write', async () => {
  const app = state(); app.selectedExplorerId = 'src'; app.createWorkspaceEntry(false);
  app.updateEntryName({ target: { value: 'code.js' } });
  app.WebContainerInstance.spawn = () => { throw new Error('must not run'); };
  await app.confirmWorkspaceEntry();
  assert.match(app.entryCreation.error, /already exists/);
  assert.equal(app.entryCreation.name, 'code.js');
});

test('exclusive container creation does not truncate files and rejects parent escape', async t => {
  const root = await mkdtemp(join(tmpdir(), 'shadow-create-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root,'src'));
  await writeFile(join(root,'src','existing.js'), 'keep this');
  await assert.rejects(exec(process.execPath, ['-e', CREATE_ENTRY_SCRIPT, '--', 'src', 'existing.js', 'file'], { cwd: root }), error => error.code === 10);
  assert.equal(await readFile(join(root,'src','existing.js'),'utf8'), 'keep this');
  await exec(process.execPath, ['-e', CREATE_ENTRY_SCRIPT, '--', 'src', 'new.js', 'file'], { cwd: root });
  assert.equal(await readFile(join(root,'src','new.js'),'utf8'), '');
  await exec(process.execPath, ['-e', CREATE_ENTRY_SCRIPT, '--', 'src', 'nested', 'folder'], { cwd: root });
  await assert.rejects(exec(process.execPath, ['-e', CREATE_ENTRY_SCRIPT, '--', 'src', 'nested', 'folder'], { cwd: root }), error => error.code === 10);
  await symlink(tmpdir(), join(root,'outside'));
  await assert.rejects(exec(process.execPath, ['-e', CREATE_ENTRY_SCRIPT, '--', 'outside', 'escape', 'file'], { cwd: root }), error => error.code === 15);
});

test('double confirmation creates once and opens the resulting file pinned', async () => {
  const app = state(); app.selectedExplorerId = 'src'; app.createWorkspaceEntry(false);
  app.updateEntryName({ target: { value: 'new.js' } });
  let release; let calls = 0;
  const gate = new Promise(resolve => { release = resolve; });
  app.WebContainerInstance.spawn = async () => { calls++; await gate; return { output: new ReadableStream({ start(controller) { controller.close(); } }), exit: Promise.resolve(0) }; };
  app.refreshWorkspaceFiles = async () => { app.files.push({ id:'new', path:'src/new.js', type:'file', depth:1 }); };
  let opened;
  app.openFile = async (file, pinned) => { opened = { file, pinned }; };
  const first = app.confirmWorkspaceEntry();
  await app.confirmWorkspaceEntry();
  release(); await first;
  assert.equal(calls, 1); assert.equal(app.entryCreation, null);
  assert.equal(app.selectedExplorerId,'new'); assert.equal(opened.pinned, true);
});

test('a creation failure keeps the name and allows retry', async () => {
  const app = state(); app.createWorkspaceEntry(false);
  app.updateEntryName({ target: { value: 'draft.js' } });
  app.WebContainerInstance.spawn = async () => ({ output: new ReadableStream({ start(controller) { controller.enqueue('{"code":"EEXIST"}'); controller.close(); } }), exit: Promise.resolve(10) });
  await app.confirmWorkspaceEntry();
  assert.equal(app.entryCreation.pending,false);
  assert.equal(app.entryCreation.name,'draft.js');
  assert.match(app.entryCreation.error,/already exists/);
  assert.equal(app.ERROR.code,'ENTRY_CREATE_FAILED');
});

test('IME Enter is not treated as confirmation; Escape cancels only idle drafts', () => {
  const app = state(); let confirmations=0; let cancellations=0;
  app.confirmWorkspaceEntry = () => { confirmations++; };
  app.cancelWorkspaceEntry = () => { cancellations++; };
  const event = { key:'Enter', isComposing:true, preventDefault(){}, stopPropagation(){} };
  app.handleEntryKeydown(event); assert.equal(confirmations,0);
  app.handleEntryKeydown({...event,isComposing:false}); assert.equal(confirmations,1);
  app.handleEntryKeydown({...event,key:'Escape',isComposing:false}); assert.equal(cancellations,1);
});
