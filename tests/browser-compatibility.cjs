const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(/\/state\/index(?:\.js)?(?:\?.*)?$/, async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace(
        '// 1. Initial Local State Signatures',
        'init() { window.__workspace = this; },\n// 1. Initial Local State Signatures',
      ) });
    });
    await page.goto(process.env.SHADOW_TEST_URL || 'http://127.0.0.1:5173/');
    await page.waitForFunction(() => window.__workspace);
    await page.evaluate(async () => {
      const state = window.__workspace;
      const process = {
        output: new ReadableStream({ start(controller) { window.__shellOutput = controller; } }),
        input: new WritableStream(), exit: new Promise(() => {}), resize() {},
      };
      state.WebContainerInstance = {
        on() { return () => {}; }, async spawn() { return process; },
        fs: { watch() { return { close() {} }; } },
      };
      state.isAppReady = true;
      state.showTerminal = true;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await state.bootTerminalShell();
    });
    await page.evaluate(() => window.__shellOutput.enqueue('npm notice funding\r\n'));
    const warning = page.getByRole('status', { name: 'Runtime compatibility warning' });
    assert.equal(await warning.count(), 0);
    await page.evaluate(() => {
      window.__shellOutput.enqueue('\x1b[31mError: Cannot find nat');
      window.__shellOutput.enqueue('ive binding\x1b[0m\r\n at node_modules/rolldown/dist/binding.js');
    });
    await warning.getByText('Possible Vite / native dependency incompatibility', { exact: true }).waitFor();
    assert.match(await warning.innerText(), /npm install -D vite@7/);
    assert.equal(await warning.getByRole('link').getAttribute('href'), 'https://github.com/stackblitz/webcontainer-core/issues/2142');
    assert.equal(await page.evaluate(() => window.__workspace.ERROR), null);
    await page.getByRole('button', { name: 'Dismiss compatibility warning' }).click();
    await page.waitForFunction(() => window.__workspace.compatibilityWarning === null);
    assert.equal(await warning.count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS compatibility advisory renders, links, and dismisses without a blocking error');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
