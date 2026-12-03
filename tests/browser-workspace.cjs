const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
 for (const template of ['vite-react','vite-svelte','vite-vanilla']) {
 const context=await browser.newContext();const page=await context.newPage();
 page.on('pageerror',e=>console.log('PAGE ERROR',e.message));
 await page.route(/\/state\/index(?:\.js)?(?:\?.*)?$/,async route=>{const r=await route.fetch();await route.fulfill({response:r,body:(await r.text()).replace('// 1. Initial Local State Signatures','init(){ window.__workspace = this; },\n// 1. Initial Local State Signatures')});});

 await page.goto(process.env.SHADOW_TEST_URL || 'http://127.0.0.1:5173/');
 console.log('START',template);
 await page.getByRole('button',{name: {'vite-react':'Vite + React','vite-svelte':'Vite + Svelte','vite-vanilla':'Vite + JavaScript'}[template],exact:true}).click();
 await page.waitForFunction(()=>window.__workspace?.WebContainerInstance && !window.__workspace.loadingWorkspace,{}, {timeout:60000});
 const result = await page.evaluate(async()=>{
 const state=window.__workspace;const wc=state.WebContainerInstance;
 if(!wc)throw new Error(JSON.stringify(state.ERROR));
 const run=async(command,args)=>{const p=await wc.spawn(command,args);let out='';const read=p.output.pipeTo(new WritableStream({write(x){out+=x}}));const code=await p.exit;await read;return {code,out:out.slice(-3500)};};
 const install=await run('npm',['install','--no-progress']);
 if(install.code) return {install};
 const build=await run('npm',['run','build']);
 const ready=new Promise(resolve=>{const off=wc.on('server-ready',async(port,url)=>{off();resolve({port,url});});});
 const server=await wc.spawn('npm',['run','dev']);let log='';void server.output.pipeTo(new WritableStream({write(x){log+=x}}));
 const dev=await Promise.race([ready,server.exit.then(code=>({code,log})),new Promise(resolve=>setTimeout(()=>resolve({timeout:true,log}),20000))]);
 server.kill();return {install,build,dev};
 });
 assert.equal(result.install.code,0,JSON.stringify(result));
 assert.equal(result.build?.code,0,JSON.stringify(result));
 assert.ok(result.dev?.url,JSON.stringify(result));
 console.log('PASS',template,'install, build, dev server');
 await page.getByRole('button',{name:'New folder',exact:true}).click();
 await page.locator('[data-entry-input]').fill('new folder');await page.locator('[data-entry-input]').press('Enter');
 await page.waitForFunction(()=>window.__workspace.entryCreation===null || window.__workspace.ERROR);
 assert.equal(await page.evaluate(()=>window.__workspace.ERROR),null);
 assert.ok(await page.evaluate(()=>window.__workspace.files.some(x=>x.path==='new folder')));
 await page.getByRole('button',{name:'New file',exact:true}).click();
 await page.locator('[data-entry-input]').fill('hello.js');await page.locator('[data-entry-input]').press('Enter');
 await page.waitForFunction(()=>window.__workspace.entryCreation===null || window.__workspace.ERROR);
 assert.equal(await page.evaluate(()=>window.__workspace.ERROR),null);
 assert.ok(await page.evaluate(()=>window.__workspace.files.some(x=>x.path==='new folder/hello.js')));
 console.log('PASS',template,'folder and nested file creation');
 await context.close();
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
