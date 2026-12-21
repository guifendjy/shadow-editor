const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright'),assert=require('assert');
(async()=>{const b=await chromium.launch({channel:'chrome'});try{
let p=await b.newPage({isMobile:true,hasTouch:true,viewport:{width:390,height:795}});p.setDefaultTimeout(10000);
p.on('pageerror',e=>console.log(e.message));p.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,230))});p.on('dialog',d=>d.accept())
let snap=async n=>{if(!process.env.SHADOW_SCREENSHOTS)return;await p.waitForTimeout(450);await p.screenshot({path:process.env.SHADOW_SCREENSHOTS+'/sc-'+n+'.png'})}
await p.goto(process.env.SHADOW_TEST_URL || 'http://127.0.0.1:4287/shadow-editor/')
await p.getByText('Vite + JavaScript',{exact:true}).tap()
await p.locator('.xterm-screen:visible').waitFor();await snap('initial')
let nav=t=>p.locator('nav').getByText(t).tap()
await nav('Files');await p.locator('.file-more').tap();await snap('files')
await p.locator('#file-actions').getByText('New file').tap();await p.locator('aside form input').first().fill('notes.js');await p.locator('aside form input').first().press('Enter')
await p.waitForTimeout(500);await nav('Terminal')
let run=async cmd=>{await p.locator('.xterm-screen:visible').tap();await p.keyboard.type(cmd);await p.locator('.terminal-keys [aria-label="Enter"]').tap();await p.waitForTimeout(600)}
await run('echo shared > demo.txt')
await p.getByLabel('New terminal',{exact:true}).tap();await p.getByText('Shell 2',{exact:true}).waitFor()
await p.waitForFunction(()=>document.querySelector('#terminal-container > div:not([hidden]) .xterm-rows')?.textContent.includes('❯'));await run('cat demo.txt')
await p.waitForFunction(()=>!document.querySelector('.install-state').textContent.includes('Installing'),null,{timeout:50000})
const client = await p.context().newCDPSession(p)
await client.send('Emulation.setSafeAreaInsetsOverride',{insets:{bottom:34,top:40,left:14,right:14}})
await p.waitForFunction(()=>{
 const bar=document.querySelector('.terminal-keys').getBoundingClientRect()
 return bar.bottom<=innerHeight-34 && bar.left>=14 && bar.right<=innerWidth-14
})
await snap('terminal');assert.equal(await p.locator('.install-state').isVisible(),false)
assert.doesNotMatch(await p.locator('.xterm-rows:visible').innerText(),/Have a great coding session/)
console.log(await p.locator('.install-state').innerText(),await p.locator('.xterm-rows:visible').innerText())
assert((await p.locator('.xterm-rows:visible').innerText()).includes('shared'))
await p.getByText('Shell 1',{exact:true}).tap()
await p.locator('.install-state').waitFor()
assert.match(await p.locator('.install-state').innerText(),/Dependencies ready/)
await p.getByLabel('Close terminal',{exact:true}).tap();await p.getByLabel('Back to projects').tap()
await p.getByText('Continue',{exact:false}).first().tap();await p.locator('.xterm-screen:visible').waitFor();await snap('restored');assert.equal(await p.locator('.session-tabs button').count(),1);await p.getByText('Have a great coding session!',{exact:false}).first().waitFor()
}finally{await b.close()}})()
