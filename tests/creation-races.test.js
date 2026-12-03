import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createEntry, CREATE_ENTRY_SCRIPT } from '../state/entry-creation.js';
import explorer from '../state/explorer.js';
import tabs from '../state/tabs.js';
import editor from '../state/editor.js';
import workspace from '../state/workspace.js';
const execute = promisify(execFile);
const exec = (command, args, options) => {
  const separator = args.indexOf('--');
  if (separator < 0) return execute(command, args, options);
  const [parent, name, kind] = args.slice(separator + 1);
  return execute(command, args.slice(0, separator), { ...options, env: { ...process.env, SHADOW_ENTRY_REQUEST: JSON.stringify({ parent, name, kind }) } });
};
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a;reject=b; }); return {promise,resolve,reject}; };
const emptyOutput = () => new ReadableStream({start(controller){controller.close();}});
function app() {
  return { ...explorer, runtime: {workspaceGeneration:0, entryOperation:null, scanSequence:0},
    WebContainerInstance:{}, entryCreation:null, selectedExplorerId:null, files:[],loadingWorkspace:false,
    focusEntryInput(){},clearError(){},logToOutput(){},raiseError(value){this.ERROR=value;},
    refreshWorkspaceFiles:async function(){this.files=[{id:'created',path:'new.js',type:'file',depth:0}];},
    async openFile(){return true;},
  };
}
function begin(state){ state.createWorkspaceEntry(false); state.updateEntryName({target:{value:'new.js'}}); }

test('leading-dash parents and filenames are arguments, not Node options',async t=>{
  const root=await mkdtemp(join(tmpdir(),'shadow-options-'));t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(join(root,'--inspect'));
  let args, options;
  await createEntry({async spawn(command,arguments_,spawnOptions){args=arguments_;options=spawnOptions;return {output:emptyOutput(),exit:Promise.resolve(0)};}},{parentPath:'--inspect',name:'--test',kind:'file'});
  assert.equal(args.length,2);
  await exec(process.execPath,args,{cwd:root,env:{...process.env,...options.env}});
  assert.equal(await readFile(join(root,'--inspect','--test'),'utf8'),'');
});

test('broken output does not release pending state or override a successful exit',async()=>{
  const state=app();const exit=deferred();let scans=0;
  state.WebContainerInstance.spawn=async()=>({output:new ReadableStream({start(controller){controller.error(new Error('stream lost'));}}),exit:exit.promise});
  const refresh=state.refreshWorkspaceFiles;
  state.refreshWorkspaceFiles=async function(){scans++;await refresh.call(this);};
  begin(state);const result=state.confirmWorkspaceEntry();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(state.entryCreation.pending,true);assert.equal(scans,0);assert.equal(state.ERROR,undefined);
  exit.resolve(0);await result;
  assert.equal(state.entryCreation,null);assert.equal(scans,1);assert.equal(state.ERROR,undefined);
});

test('a hung output stream cannot block an authoritative process exit',async()=>{
  const result=await createEntry({async spawn(){return {output:{pipeTo(){return new Promise(()=>{});}},exit:Promise.resolve(0)};}},{parentPath:'',name:'new.js',kind:'file'});
  assert.equal(result.status,'created');
});

test('missing process completion reports an unknown outcome instead of claiming failure',async()=>{
  const state=app();state.WebContainerInstance.spawn=async()=>({output:emptyOutput(),exit:Promise.reject(new Error('lost runtime'))});
  begin(state);await state.confirmWorkspaceEntry();
  assert.equal(state.ERROR.code,'ENTRY_CREATE_UNCONFIRMED');assert.equal(state.entryCreation,null);
});

test('an old process cannot replace a new workspace draft or raise errors there',async()=>{
  const state=app();const exit=deferred();state.WebContainerInstance.spawn=async()=>({output:emptyOutput(),exit:exit.promise});
  begin(state);const result=state.confirmWorkspaceEntry();
  await Promise.resolve();
  state.WebContainerInstance={};state.runtime.workspaceGeneration++;state.entryCreation=null;
  begin(state);const next=state.entryCreation;
  exit.resolve(10);await result;
  assert.equal(state.entryCreation,next);assert.equal(state.ERROR,undefined);
});

test('an old operation cannot update a replacement draft in the same workspace',async()=>{
  const state=app();const exit=deferred();state.WebContainerInstance.spawn=async()=>({output:emptyOutput(),exit:exit.promise});
  begin(state);const result=state.confirmWorkspaceEntry();
  state.entryCreation=null;begin(state);const next=state.entryCreation;
  exit.resolve(10);await result;
  assert.equal(state.entryCreation,next);assert.equal(state.ERROR,undefined);
});

test('late editor errors do not erase a newer draft or claim refresh failed',async()=>{
  const state=app();const opening=deferred();const started=deferred();
  state.WebContainerInstance.spawn=async()=>({output:emptyOutput(),exit:Promise.resolve(0)});
  state.openFile=async()=>{started.resolve();return opening.promise;};
  begin(state);const result=state.confirmWorkspaceEntry();await started.promise;
  state.createWorkspaceEntry(true);state.updateEntryName({target:{value:'next-folder'}});
  const next=state.entryCreation;opening.reject(new Error('editor failed'));await result;
  assert.equal(state.entryCreation,next);assert.equal(state.ERROR,undefined);
});

test('editor failure after creation has its own error classification',async()=>{
  const state=app();state.WebContainerInstance.spawn=async()=>({output:emptyOutput(),exit:Promise.resolve(0)});
  state.openFile=async()=>false;
  begin(state);await state.confirmWorkspaceEntry();assert.equal(state.ERROR.code,'ENTRY_OPEN_FAILED');
});

test('refresh failure is reported as successful creation with failed refresh',async()=>{
  const state=app();state.WebContainerInstance.spawn=async()=>({output:emptyOutput(),exit:Promise.resolve(0)});
  state.refreshWorkspaceFiles=async()=>{throw new Error('scan failed');};
  begin(state);await state.confirmWorkspaceEntry();
  assert.equal(state.ERROR.code,'EXPLORER_REFRESH_FAILED');assert.equal(state.entryCreation,null);
});

test('a stale scan never writes files into a replacement workspace',async()=>{
  const scan=deferred();const state=app();state.WebContainerInstance={fs:{readdir:()=>scan.promise}};
  const result=explorer.refreshWorkspaceFiles.call(state);
  state.WebContainerInstance={};state.runtime.workspaceGeneration++;const files=[{id:'replacement'}];state.files=files;
  scan.resolve([{name:'old.js',isDirectory:()=>false}]);
  assert.equal(await result,false);assert.equal(state.files,files);
});

test('the tab loader honors an invalidated creation operation before changing tabs',async()=>{
  const read=deferred();let valid=true;
  const state={...tabs,runtime:{workspaceGeneration:0,opening:new Map(),openSequence:0,saves:new Map()},WebContainerInstance:{fs:{readFile:()=>read.promise}},isFile:()=>true,getFileType:()=> 'text',flushFileSave:async()=>{},openTabs:[],activeFile:null};
  const result=state.openFile({id:'new',path:'new.js',name:'new.js'},true,{isCurrent:()=>valid});
  await Promise.resolve();valid=false;read.resolve('text');
  assert.equal(await result,null);assert.equal(state.activeFile,null);assert.deepEqual(state.openTabs,[]);
});

test('module boundaries keep explorer actions out of tabs and file sync in the editor',()=>{
  assert.equal(typeof explorer.handleExplorerClickAction,'function');
  assert.equal(tabs.handleExplorerClickAction,undefined);
  assert.equal(typeof explorer.refreshWorkspaceFiles,'function');
  assert.equal(workspace.refreshWorkspaceFiles,undefined);
  assert.equal(typeof editor.syncFileContent,'function');
  assert.equal(workspace.syncFileContent,undefined);
});

test('a symlink substituted before chdir is rejected; substitution after checking does not redirect native Node creation',async t=>{
  const root=await mkdtemp(join(tmpdir(),'shadow-swap-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const outside=join(root,'outside');const project=join(root,'project');
  await mkdir(outside);await mkdir(project);await mkdir(join(project,'src'));
  const prefix = `(() => { const fs=require('node:fs'); const original=fs.lstatSync; let once=false; fs.lstatSync=function(p,...args) { const result=original.call(this,p,...args); if(p==='src'&&!once) { once=true; fs.renameSync('src','held'); fs.symlinkSync(${JSON.stringify(outside)},'src'); } return result; }; })();\n`;
  await assert.rejects(exec(process.execPath,['-e',prefix+CREATE_ENTRY_SCRIPT,'--','src','new.js','file'],{cwd:project}),error=>error.code===12);
  await assert.rejects(readFile(join(outside,'new.js')), {code:'ENOENT'});
  await rm(join(project,'src'));await mkdir(join(project,'src'));
  const after = `(() => { const fs=require('node:fs'); const original=fs.openSync; fs.openSync=function(p,...args) { if(p==='new.js') {fs.renameSync(${JSON.stringify(join(project,'src'))},${JSON.stringify(join(project,'held2'))});fs.symlinkSync(${JSON.stringify(outside)},${JSON.stringify(join(project,'src'))});} return original.call(this,p,...args); }; })();\n`;
  await exec(process.execPath,['-e',after+CREATE_ENTRY_SCRIPT,'--','src','new.js','file'],{cwd:project});
  assert.equal(await readFile(join(project,'held2','new.js'),'utf8'),'');
  await assert.rejects(readFile(join(outside,'new.js')), {code:'ENOENT'});
});

test('the production request survives empty root paths and altered argv conventions', async t => {
  const root = await mkdtemp(join(tmpdir(), 'shadow-root-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const container = { async spawn(command, args, options) {
    const exit = execute(process.execPath, args, {
      cwd: root, env: { ...process.env, ...options.env },
    }).then(() => 0, error => error.code);
    return { output: emptyOutput(), exit };
  }};
  for (const [name, kind] of [['new folder', 'folder'], ['index.txt', 'file'], ['日本語.txt', 'file']]) {
    assert.equal((await createEntry(container, { parentPath: '', name, kind })).status, 'created');
  }
  assert.equal((await createEntry(container, { parentPath: 'new folder', name: 'inside.txt', kind: 'file' })).status, 'created');
  assert.equal(await readFile(join(root, 'index.txt'), 'utf8'), '');
  assert.equal(await readFile(join(root, 'new folder', 'inside.txt'), 'utf8'), '');
  assert.equal((await createEntry(container, { parentPath: '', name: 'index.txt', kind: 'file' })).status, 'failed');
  // Some runtimes expose different argv layouts for -e. The request is independent of it.
  await execute(process.execPath, ['-e', 'process.argv = ["node", "-e", "--"];\n' + CREATE_ENTRY_SCRIPT], {
    cwd: root, env: { ...process.env, SHADOW_ENTRY_REQUEST: JSON.stringify({ parent: '', name: 'argv.txt', kind: 'file' }) },
  });
  assert.equal(await readFile(join(root, 'argv.txt'), 'utf8'), '');
});

test('malformed requests report a protocol failure rather than blaming the filename', async () => {
  await assert.rejects(execute(process.execPath, ['-e', CREATE_ENTRY_SCRIPT], {
    env: { ...process.env, SHADOW_ENTRY_REQUEST: '{broken' },
  }), error => error.code === 17);
  const result = await createEntry({ async spawn() { return { output: emptyOutput(), exit: Promise.resolve(17) }; } }, {});
  assert.match(result.message, /creation request/);
});

test('creation disables output and leaves late stream closure to WebContainer', async () => {
  for (const exitCode of [0, 10, 17]) {
    let controller;
    let outputReads = 0;
    let outputEnabled;
    const output = new ReadableStream({ start(value) { controller = value; } });
    const result = await createEntry({ async spawn(command, args, options) {
      outputEnabled = options.output;
      return { get output() { outputReads++; return output; }, exit: Promise.resolve(exitCode) };
    } }, { parentPath: '', name: 'new.js', kind: 'file' });
    // Model WebContainer delivering its end-of-output callback after exit.
    await new Promise(resolve => setImmediate(resolve));
    assert.doesNotThrow(() => controller.close());
    assert.equal(outputEnabled, false);
    assert.equal(outputReads, 0);
    assert.equal(result.status, exitCode === 0 ? 'created' : 'failed');
  }
});
