const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('dialog', dialog => dialog.accept());
    await page.route(/\/state\/index(?:\.js)?(?:\?.*)?$/, async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace(
        '// 1. Initial Local State Signatures',
        'init() { window.__workspace = this; },\n// 1. Initial Local State Signatures',
      ) });
    });
    await page.goto(process.env.SHADOW_TEST_URL || 'http://127.0.0.1:5173/');
    await page.getByRole('button', { name: 'Basic Node.js', exact: true }).click();
    await page.waitForFunction(() => window.__workspace?.WebContainerInstance && !window.__workspace.loadingWorkspace, {}, { timeout: 60000 });
    await page.evaluate(async () => {
      const state = window.__workspace;
      if (state.ERROR) throw new Error(JSON.stringify(state.ERROR));
      await state.openFile(state.files.find(file => file.path === 'index.js'), true);
      // Exercise the production save flow without writing to the user's disk.
      const root = await navigator.storage.getDirectory();
      const destination = await root.getDirectoryHandle('save-state-fixture', { create: true });
      window.showDirectoryPicker = async () => destination;
    });
    const dot = page.locator('span.rounded-full.bg-cyan-500').first();
    await dot.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.__workspace.files.some(file => file.isModified)), false);
    await page.getByRole('button', { name: 'save project', exact: true }).click();
    await page.waitForFunction(() => !window.__workspace.runtime.diskSaveInProgress && !window.__workspace.activeFile.isModified);
    await dot.waitFor({ state: 'hidden' });
    const content = page.locator('.cm-content');
    await content.click();
    await content.press('ControlOrMeta+End');
    await page.keyboard.insertText('\n// browser save-state check');
    await page.waitForFunction(() => {
      const state = window.__workspace;
      const save = state.runtime.saves.get(state.activeFile.id);
      return save && !save.dirty;
    });
    assert.equal(await page.evaluate(() => window.__workspace.activeFile.isModified), true);
    assert.equal(await dot.isVisible(), true);
    await page.getByRole('button', { name: 'save project', exact: true }).click();
    await page.waitForFunction(() => !window.__workspace.runtime.diskSaveInProgress && !window.__workspace.activeFile.isModified);
    await dot.waitFor({ state: 'hidden' });
    assert.match(await page.evaluate(async () => await (await (await window.__workspace.project.directoryHandle.getFileHandle('index.js')).getFile()).text()), /browser save-state check/);
    await page.waitForFunction(() => window.__workspace.recoveryState === 'saved');
    assert.equal(await page.evaluate(() => window.__workspace.project.recoveryStatus), 'saved');
    assert.equal(await page.evaluate(() => window.__workspace.ERROR), null);
    console.log('PASS real editor/runtime edits retain modified dot; successful disk-save flow clears it');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
