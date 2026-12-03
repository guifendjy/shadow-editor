const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
(async () => {
 const browser = await chromium.launch({channel:'chrome',headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.route(/\/state\/index(?:\.js)?(?:\?.*)?$/,async route=>{
   const response=await route.fetch();
   await route.fulfill({response,body:(await response.text()).replace('// 1. Initial Local State Signatures','init() { window.__workspace = this; },\n// 1. Initial Local State Signatures')});
  });
  await page.goto(process.env.SHADOW_TEST_URL || 'http://127.0.0.1:5173/');
  await page.getByRole('button',{name:'Basic Node.js',exact:true}).click();
  await page.waitForFunction(()=>window.__workspace?.isAppReady&&!window.__workspace.loadingWorkspace,{}, {timeout:60000});
  const tip=page.getByRole('tooltip');
  const refresh=page.getByRole('button',{name:'Refresh explorer',exact:true});
  await refresh.hover(); await tip.waitFor(); assert.equal(await tip.innerText(),'Refresh explorer');
  assert.equal(await refresh.getAttribute('aria-describedby'),'workspace-tooltip');
  await page.keyboard.press('Escape'); await tip.waitFor({state:'hidden'});
  const newFile=page.getByRole('button',{name:'New file',exact:true});
  await newFile.focus(); await tip.waitFor(); assert.match(await tip.innerText(),/^New file \(.+N\)$/);
  await page.evaluate(()=>window.__workspace.setKeybinding('file.new',['Mod+Shift+J']));
  await page.waitForFunction(()=>document.querySelector('[role="tooltip"]').textContent.includes('Shift+J'));
  const sidebar=page.getByRole('button',{name:'Toggle Sidebar',exact:true});
  await sidebar.focus(); assert.equal(await tip.innerText(),'Hide explorer');
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('[role="tooltip"]').textContent==='Show explorer');
  await page.keyboard.press('Enter');
  for (const [label,name,state] of [['Toggle Terminal','terminal','showTerminal'],['Toggle Web Preview','preview','showPreview']]) {
   const button=page.getByRole('button',{name:label,exact:true}); await button.focus();
   const shown=await page.evaluate(key=>window.__workspace[key],state);
   assert.equal(await tip.innerText(),`${shown?'Hide':'Show'} ${name}`);
   await page.keyboard.press('Enter');
   await page.waitForFunction(text=>document.querySelector('[role="tooltip"]').textContent===text,`${shown?'Show':'Hide'} ${name}`);
  }
  await refresh.focus(); await tip.waitFor();
  await page.evaluate(()=>window.__workspace.isMobile=true);
  await tip.waitFor({state:'hidden'});
  await sidebar.focus(); await tip.waitFor();
  const box=await tip.boundingBox(); assert.ok(box.x>=0 && box.y>=0 && box.x+box.width<=1280);
  if (process.env.SHADOW_SCREENSHOT) await page.screenshot({path:process.env.SHADOW_SCREENSHOT});
  assert.deepEqual(errors,[]);
  console.log('PASS hover, keyboard focus, Escape, shortcut updates, Show/Hide labels, removed controls, viewport positioning, no page errors');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
