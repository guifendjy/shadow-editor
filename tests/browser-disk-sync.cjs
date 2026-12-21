const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
(async () => {
 const browser = await chromium.launch({channel:'chrome',headless:true});
 try {
  const page = await browser.newPage({viewport:{width:1400,height:1000}});
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>d.accept());
  await page.route(/\/state\/index(?:\.js)?(?:\?.*)?$/,async route=>{
   const response=await route.fetch(); await route.fulfill({response,body:(await response.text()).replace('// 1. Initial Local State Signatures','init() { window.__workspace = this; },\n// 1. Initial Local State Signatures')});
  });
  await page.goto(process.env.SHADOW_TEST_URL || 'http://127.0.0.1:5173/');
  await page.waitForFunction(()=>window.__workspace);
  await page.evaluate(async()=>{
   const {projectStore}=await import('/state/project-store.js');
   const {createProject,initializeFileStates}=await import('/state/project-state.js');
   const {putEntry}=await import('/state/disk-reconcile.js');
   const root=await navigator.storage.getDirectory();
   const handle=await root.getDirectoryHandle('disk-sync-fixture',{create:true});
   const base={ 'external.txt':'base', 'local.txt':'base', 'conflict.txt':'base', 'both.txt':'base', 'deleted.txt':'base', 'removed-edited.txt':'base', 'local-delete.txt':'base', 'same.bin':new Uint8Array([0,1]) };
   const local={...base,'local.txt':'mine','conflict.txt':'mine','both.txt':'mine','removed-edited.txt':'mine','same.bin':new Uint8Array([0,2])}; delete local['local-delete.txt'];
   const disk={...base,'external.txt':'disk','conflict.txt':'disk','both.txt':'disk','local-delete.txt':'disk','added.txt':'new','same.bin':new Uint8Array([0,2])}; delete disk['deleted.txt'];delete disk['removed-edited.txt'];
   const makeTree=files=>{const tree=Object.create(null);for(const [path,value] of Object.entries(files))putEntry(tree,path,{file:{contents:typeof value==='string'?new TextEncoder().encode(value):value}});return tree;};
   for(const [name,data] of Object.entries(disk)){const file=await handle.getFileHandle(name,{create:true});const writer=await file.createWritable();await writer.write(data);await writer.close();}
   const runtime={fileStates:new Map()};initializeFileStates(runtime,makeTree(base),true);
   await projectStore.save({schemaVersion:1,project:createProject({name:'Disk fixture',origin:'device',directoryHandle:handle}),tree:makeTree(local),fileStates:[...runtime.fileStates],savedAt:Date.now(),diskPending:true,fileCount:8,ui:{tabs:[{path:'external.txt',isPinned:true}],activePath:'external.txt'}},0);
   await window.__workspace.refreshProjectLibrary();
  });
  const card=()=>page.getByRole('button',{name:/Disk fixture.*Continue/});
  const ready=()=>page.waitForFunction(()=>window.__workspace.isAppReady&&!window.__workspace.loadingWorkspace&&!window.__workspace.checkingDisk&&!window.__workspace.runtime.diskSaveInProgress,{}, {timeout:60000});
  await card().click(); await ready();
  const initial=await page.evaluate(async()=>{
   const s=window.__workspace;return {external:await s.WebContainerInstance.fs.readFile('external.txt','utf-8'), editor:s.activeFile.content,local:await s.WebContainerInstance.fs.readFile('local.txt','utf-8'),files:await s.WebContainerInstance.fs.readdir('/'),conflicts:s.diskConflicts.map(c=>c.path),binary:[...await s.WebContainerInstance.fs.readFile('same.bin')],modified:s.files.find(f=>f.path==='same.bin').isModified};
  });
  assert.equal(initial.external,'disk');assert.equal(initial.editor,'disk');assert.equal(initial.local,'mine');
  assert.ok(initial.files.includes('added.txt'));assert.ok(!initial.files.includes('deleted.txt'));
  assert.deepEqual(initial.binary,[0,2]);assert.equal(initial.modified,false);
  assert.deepEqual(initial.conflicts.sort(),['both.txt','conflict.txt','local-delete.txt','removed-edited.txt']);
  const resolve=async(path,label)=>{await page.getByRole('region',{name:'Device folder changes'}).locator('article').filter({has:page.locator('strong',{hasText:path})}).getByRole('button',{name:label,exact:true}).click();await ready();};
  await resolve('conflict.txt','Use disk version');
  await resolve('both.txt','Save both');
  await resolve('removed-edited.txt','Keep my version');
  await resolve('local-delete.txt','Keep my version');
  const beforeSave=await page.evaluate(async()=>{
   const s=window.__workspace,h=s.project.directoryHandle;const names=[];for await(const name of h.keys())names.push(name);
   return {conflicts:s.diskConflicts.length,names,local:await(await(await h.getFileHandle('local.txt')).getFile()).text(),copy:s.files.find(f=>f.name.startsWith('both.local-copy-'))?.path};
  });
  assert.equal(beforeSave.conflicts,0);assert.equal(beforeSave.local,'base');assert.ok(beforeSave.copy);assert.ok(!beforeSave.names.includes(beforeSave.copy));
  await page.getByRole('button',{name:'save project',exact:true}).click();await ready();
  const saved=await page.evaluate(async copy=>{
   const s=window.__workspace,h=s.project.directoryHandle;const read=async name=>await(await(await h.getFileHandle(name)).getFile()).text();const names=[];for await(const name of h.keys())names.push(name);
   return {local:await read('local.txt'),copy:await read(copy),both:await read('both.txt'),restored:await read('removed-edited.txt'),names,errors:s.outputLogs.filter(l=>l.type==='error').map(l=>l.message)};
  },beforeSave.copy);
  assert.equal(saved.local,'mine');assert.equal(saved.copy,'mine');assert.equal(saved.both,'disk');assert.equal(saved.restored,'mine');assert.ok(!saved.names.includes('local-delete.txt'));assert.deepEqual(saved.errors,[]);
  await page.evaluate(async()=>{
   const s=window.__workspace;const writer=await(await s.project.directoryHandle.getFileHandle('external.txt')).createWritable();await writer.write('external second edit');await writer.close();window.dispatchEvent(new Event('focus'));
  });
  await page.waitForFunction(()=>window.__workspace.activeFile.content==='external second edit'); await ready();
  await page.evaluate(async()=>{
   const s=window.__workspace;const tab=await s.openFile(s.files.find(f=>f.path==='local.txt'),true);s.queueFileSave(s.activeFile,'new local edit');
   const writer=await(await s.project.directoryHandle.getFileHandle('local.txt')).createWritable();await writer.write('new disk edit');await writer.close();
  });
  await page.getByRole('button',{name:'Refresh explorer',exact:true}).click();await ready();
  assert.equal(await page.evaluate(()=>window.__workspace.diskConflicts.length),1);
  await page.evaluate(()=>window.__workspace.persistProject());
  await page.reload(); await card().click();await ready();
  assert.equal(await page.evaluate(()=>window.__workspace.diskConflicts.length),1);
  assert.equal(await page.evaluate(()=>window.__workspace.activeFile.content),'new local edit');
  if(process.env.SHADOW_SCREENSHOT)await page.screenshot({path:process.env.SHADOW_SCREENSHOT});
  assert.deepEqual(errors,[]);
  console.log('PASS resume merge, active editor, binary equality, additions/deletions, all conflict choices, no disk writes before Save, guarded disk deletion, focus refresh, explorer refresh and conflict recovery after reload');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
