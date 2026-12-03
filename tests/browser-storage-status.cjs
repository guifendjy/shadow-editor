const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
(async () => {
 const browser = await chromium.launch({ channel:'chrome', headless:true });
 try {
  const page = await browser.newPage({viewport:{width:1400,height:1000}});
  const errors=[]; page.on('pageerror',error=>errors.push(error.message));
  let accept=true;page.on('dialog',dialog=>accept?dialog.accept():dialog.dismiss());
  await page.route(/\/state\/index(?:\.js)?(?:\?.*)?$/,async route=>{
   const response=await route.fetch();await route.fulfill({response,body:(await response.text()).replace('// 1. Initial Local State Signatures','init() { window.__workspace = this; },\n// 1. Initial Local State Signatures')});
  });
  await page.goto(process.env.SHADOW_TEST_URL || 'http://127.0.0.1:5173/');
  const ready=()=>page.waitForFunction(()=>{const s=window.__workspace;if(s?.ERROR)throw new Error(JSON.stringify(s.ERROR));return s?.isAppReady&&!s.loadingWorkspace&&!s.checkingDisk&&!s.runtime.diskSaveInProgress;},{}, {timeout:60000});
  const recovered=()=>page.waitForFunction(()=>window.__workspace.recoveryState==='saved');
  await page.getByRole('button',{name:'initialize empty workspace',exact:true}).click();await ready();
  await page.evaluate(async()=>{
   const s=window.__workspace,fs=s.WebContainerInstance.fs;
   for (const path of ['src/routes','.vscode','.svelte-kit','node_modules'])await fs.mkdir(path,{recursive:true});
   for(const [path,text] of Object.entries({'src/routes/+page.svelte':'<h1>Demo</h1>','package.json':'{"devDependencies":{"vite":"^7","@sveltejs/kit":"^2"}}','.vscode/settings.json':'{}','.svelte-kit/generated.js':'// generated','node_modules/ignored.js':'ignored'}))await fs.writeFile(path,text);
   await s.refreshWorkspaceFiles();await s.openFile(s.files.find(f=>f.path==='src/routes/+page.svelte'),true);s.queueRecovery();await s.persistProject();
   const root=await navigator.storage.getDirectory();window.__destination=await root.getDirectoryHandle('exported-demo',{create:true});window.__pickCount=0;window.showDirectoryPicker=async()=>{window.__pickCount++;return window.__destination;};
  });
  await page.getByRole('button',{name:'save project',exact:true}).click();await ready();await recovered();
  const first=await page.evaluate(async()=>{
   const s=window.__workspace,h=s.project.directoryHandle,names=[];for await(const name of h.keys())names.push(name);
   return {id:s.project.id,origin:s.project.origin,mode:s.mode,handle:h.name,pending:s.diskPending,dirty:s.files.some(f=>f.isModified),names,label:s.workspaceStorageLabel(s.project,s.diskPending,s.diskConflicts),picks:window.__pickCount};
  });
  assert.equal(first.origin,'empty');assert.equal(first.mode,'WORKSPACE');assert.equal(first.handle,'exported-demo');assert.equal(first.pending,false);assert.equal(first.dirty,false);assert.ok(first.names.includes('.vscode'));assert.ok(!first.names.includes('node_modules'));assert.match(first.label,/In sync/);
  await page.locator('.cm-content').click();await page.locator('.cm-content').press('ControlOrMeta+End');await page.keyboard.insertText('\n<p>Edited</p>');
  await page.waitForFunction(()=>window.__workspace.diskPending);
  await page.getByRole('button',{name:'save project',exact:true}).click();await ready();await recovered();
  assert.equal(await page.evaluate(()=>window.__pickCount),1);
  assert.equal(await page.evaluate(()=>window.__workspace.diskPending),false);
  await page.reload();
  const card=()=>page.getByRole('button',{name:/exported-demo.*Continue/});await card().waitFor();assert.match(await card().innerText(),/Device folder/);await card().click();await ready();
  assert.equal(await page.evaluate(()=>window.__workspace.project.id),first.id);
  await page.evaluate(async()=>{const root=await navigator.storage.getDirectory();await root.removeEntry('exported-demo',{recursive:true});});
  await page.getByRole('button',{name:'Check disk',exact:true}).click();await ready();await recovered();
  assert.equal(await page.evaluate(()=>window.__workspace.project.folderAccess),'missing');
  assert.match(await page.evaluate(()=>window.__workspace.activeFile.content),/Edited/);
  await page.reload();await card().click();await ready();assert.equal(await page.evaluate(()=>window.__workspace.project.folderAccess),'missing');
  await page.evaluate(async()=>{const root=await navigator.storage.getDirectory();window.__destination=await root.getDirectoryHandle('restored-demo',{create:true});window.showDirectoryPicker=async()=>window.__destination;});
  await page.getByRole('button',{name:'Save to new folder',exact:true}).click();await ready();await recovered();
  assert.equal(await page.evaluate(()=>window.__workspace.project.directoryHandle.name),'restored-demo');
  assert.equal(await page.evaluate(()=>window.__workspace.diskPending),false);
  const restored=await page.evaluate(async()=>{const h=await window.__workspace.project.directoryHandle.getDirectoryHandle('src');const routes=await h.getDirectoryHandle('routes');return await(await(await routes.getFileHandle('+page.svelte')).getFile()).text();});assert.match(restored,/Edited/);
  // Locate compares an existing folder and requests confirmation before adopting it.
  await page.evaluate(async()=>{
   const root=await navigator.storage.getDirectory(),h=await root.getDirectoryHandle('located-demo',{create:true}),src=await h.getDirectoryHandle('src',{create:true}),routes=await src.getDirectoryHandle('routes',{create:true}),writer=await(await routes.getFileHandle('+page.svelte',{create:true})).createWritable();await writer.write('disk variant');await writer.close();
   window.__destination=h;window.__workspace.queueFileSave(window.__workspace.activeFile,'local variant');
  });
  accept=false;await page.getByRole('button',{name:'Locate folder',exact:true}).click();await ready();assert.equal(await page.evaluate(()=>window.__workspace.project.directoryHandle.name),'restored-demo');
  accept=true;await page.getByRole('button',{name:'Locate folder',exact:true}).click();await ready();await recovered();
  assert.equal(await page.evaluate(()=>window.__workspace.project.directoryHandle.name),'located-demo');
  assert.ok(await page.evaluate(()=>window.__workspace.diskConflicts.some(c=>c.path==='src/routes/+page.svelte')));
  assert.equal(await page.evaluate(()=>window.__workspace.activeFile.content),'local variant');
  const unchanged=await page.evaluate(async()=>{const src=await window.__workspace.project.directoryHandle.getDirectoryHandle('src'),routes=await src.getDirectoryHandle('routes');return await(await(await routes.getFileHandle('+page.svelte')).getFile()).text();});assert.equal(unchanged,'disk variant');
  // A missing root with unresolved conflicts can still be exported losslessly.
  await page.evaluate(async()=>{
   const root=await navigator.storage.getDirectory();await root.removeEntry('located-demo',{recursive:true});
   window.__destination=await root.getDirectoryHandle('final-recovery',{create:true});
  });
  await page.getByRole('button',{name:'Check disk',exact:true}).click();await ready();
  await page.getByRole('button',{name:'Save to new folder',exact:true}).click();await ready();await recovered();
  const archived=await page.evaluate(async()=>{
   const s=window.__workspace,h=s.project.directoryHandle;const names=[];for await(const name of h.keys())names.push(name);
   const archive=names.find(name=>name.startsWith('.shadow-disk-versions-'));
   const read=async folder=>{const src=await folder.getDirectoryHandle('src'),routes=await src.getDirectoryHandle('routes');return await(await(await routes.getFileHandle('+page.svelte')).getFile()).text();};
   return {name:h.name,local:await read(h),disk:archive?await read(await h.getDirectoryHandle(archive)):null,conflicts:s.diskConflicts.length,pending:s.diskPending};
  });
  assert.deepEqual(archived,{name:'final-recovery',local:'local variant',disk:'disk variant',conflicts:0,pending:false});
  // Legacy summaries are derived from saved handles, not creation origin.
  const legacy=await page.evaluate(async()=>{
   const {projectStore}=await import('/state/project-store.js');const current=await projectStore.load(window.__workspace.project.id);
   const project={...current.project,id:crypto.randomUUID(),name:'Legacy export',directoryHandle:null};delete project.storageVersion;delete project.folderAccess;
   await projectStore.save({...current,project},0);
   const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('shadow-code-projects',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
   await new Promise((resolve,reject)=>{const tx=db.transaction('summaries','readwrite');tx.objectStore('summaries').put({id:project.id,name:project.name,origin:'empty',savedAt:Date.now(),diskPending:false});tx.oncomplete=resolve;tx.onabort=reject;});db.close();
   return (await projectStore.list()).find(item=>item.id===project.id);
  });
  assert.equal(legacy.storageKind,'browser');assert.equal(legacy.needsRelink,true);
  if(process.env.SHADOW_SCREENSHOT)await page.screenshot({path:process.env.SHADOW_SCREENSHOT});
  assert.deepEqual(errors,[]);
  console.log('PASS empty project export/link, generated SvelteKit-style tree, repeated Save without picker, status/list/reload, deleted root preservation, restore to new folder, cancel/confirm Locate without disk writes, preserved conflict archives and legacy migration');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
