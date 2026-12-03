const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let unloadPrompts = 0;
    page.on('dialog', async dialog => { if (dialog.type() === 'beforeunload') unloadPrompts++; await dialog.accept(); });
    await page.route(/\/state\/index(?:\.js)?(?:\?.*)?$/, async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace(
        '// 1. Initial Local State Signatures',
        'init() { window.__workspace = this; },\n// 1. Initial Local State Signatures',
      ) });
    });
    const ready = () => page.waitForFunction(() => window.__workspace?.isAppReady && !window.__workspace.loadingWorkspace, {}, { timeout: 60000 });
    const recovered = () => page.waitForFunction(() => window.__workspace.recoveryState === 'saved', {}, { timeout: 30000 });
    await page.goto(process.env.SHADOW_TEST_URL || 'http://127.0.0.1:5173/');
    await page.getByRole('button', { name: 'Basic Node.js', exact: true }).click();
    await ready(); await recovered();
    const id = await page.evaluate(() => window.__workspace.project.id);
    await page.evaluate(async () => {
      const state = window.__workspace;
      await state.openFile(state.files.find(file => file.path === 'index.js'), true);
      const wc = state.WebContainerInstance;
      const process = await wc.spawn('node', ['-e', "require('fs').writeFileSync('terminal.txt','from terminal')"], { output: false });
      if (await process.exit !== 0) throw new Error('Terminal fixture failed');
      await wc.fs.mkdir('empty-dir');
      await wc.fs.writeFile('image.bin', new Uint8Array([0, 255, 7]));
      await wc.fs.writeFile('gone.txt', 'to delete');
      await wc.fs.mkdir('node_modules', { recursive: true });
      await wc.fs.writeFile('node_modules/skip.txt', 'not recovered');
    });
    await page.locator('.cm-content').click();
    await page.locator('.cm-content').press('ControlOrMeta+End');
    await page.keyboard.insertText('\n// restored editor change');
    await recovered();
    await page.evaluate(async () => { await window.__workspace.WebContainerInstance.fs.rm('gone.txt'); });
    await page.waitForFunction(() => !window.__workspace.files.some(file => file.path === 'gone.txt'));
    await recovered();
    assert.equal(await page.evaluate(() => window.__workspace.activeFile.isModified), true);
    await page.reload();
    assert.ok(unloadPrompts > 0, 'real reload prompts before leaving unsaved disk changes');
    const projectCard = page.getByRole('button', { name: /node-basic.*Continue/ });
    await projectCard.waitFor();
    await projectCard.click();
    await ready(); await recovered();
    const restored = await page.evaluate(async () => {
      const state = window.__workspace, wc = state.WebContainerInstance;
      return {
        id: state.project.id, active: state.activeFile?.path, content: state.activeFile?.content,
        modified: state.activeFile?.isModified,
        starterModified: state.files.find(file => file.path === 'package.json')?.isModified,
        terminal: await wc.fs.readFile('terminal.txt', 'utf-8'),
        binary: [...await wc.fs.readFile('image.bin')],
        empty: await wc.fs.readdir('empty-dir'), root: await wc.fs.readdir('/'),
      };
    });
    assert.equal(restored.id, id); assert.equal(restored.active, 'index.js');
    assert.match(restored.content, /restored editor change/);
    assert.equal(restored.modified, true); assert.equal(restored.starterModified, false);
    assert.equal(restored.terminal, 'from terminal');
    assert.deepEqual(restored.binary, [0, 255, 7]); assert.deepEqual(restored.empty, []);
    assert.ok(!restored.root.includes('gone.txt')); assert.ok(!restored.root.includes('node_modules'));
    console.log('PASS reload guard, saved project list, editor/tab recovery, terminal files, binaries, deletion and dependency exclusion');

    const storage = await page.evaluate(async () => {
      const { projectStore } = await import('/state/project-store.js');
      const state = window.__workspace;
      const snapshot = await projectStore.load(state.project.id);
      const fixture = { ...snapshot, project: { ...snapshot.project, id: crypto.randomUUID(), name: 'Storage test' } };
      fixture.project.directoryHandle = await navigator.storage.getDirectory();
      await projectStore.save(fixture, 0);
      const results = await Promise.allSettled([projectStore.save(fixture, 1), projectStore.save(fixture, 1)]);
      const before = await projectStore.load(fixture.project.id);
      let aborted = false;
      try { await projectStore.save({ ...fixture, invalid: () => {} }, before.revision); } catch { aborted = true; }
      const after = await projectStore.load(fixture.project.id);
      window.__realSave = projectStore.save;
      projectStore.save = async () => { throw new DOMException('Simulated full browser storage', 'QuotaExceededError'); };
      state.queueRecovery(); await state.persistProject();
      return { results: results.map(result => result.status), aborted, handleRestored: await after.project.directoryHandle.isSameEntry(fixture.project.directoryHandle), before: before.revision, after: after.revision, failed: state.recoveryState, message: state.recoveryMessage };
    });
    assert.deepEqual(storage.results.sort(), ['fulfilled', 'rejected']);
    assert.equal(storage.handleRestored, true);
    assert.equal(storage.aborted, true); assert.equal(storage.before, storage.after);
    assert.equal(storage.failed, 'error'); assert.match(storage.message, /Save to disk before reloading/);
    await page.evaluate(async () => { const { projectStore } = await import('/state/project-store.js'); projectStore.save = window.__realSave; });
    await page.getByRole('button', { name: 'Retry recovery', exact: true }).click();
    await recovered();
    await page.getByRole('button', { name: 'Back to projects', exact: true }).click();
    await page.waitForFunction(() => !window.__workspace.isAppReady);
    await projectCard.waitFor();
    if (process.env.SHADOW_SCREENSHOT) await page.screenshot({ path: process.env.SHADOW_SCREENSHOT, fullPage: true });
    await projectCard.click();
    await ready(); await recovered();
    assert.equal(await page.evaluate(() => window.__workspace.project.id), id);
    const icons = page.locator('img[src*="vscode-icons/"]');
    await icons.first().waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('img[src*="vscode-icons/"]')].every(img => img.complete && img.naturalWidth > 0));
    await page.getByRole('button', { name: 'Back to projects', exact: true }).click();
    await projectCard.waitFor();
    const card = page.locator('article').filter({ has: projectCard });
    page.removeAllListeners('dialog');
    page.once('dialog', dialog => dialog.dismiss());
    await card.getByRole('button', { name: 'Remove from browser' }).click();
    await page.waitForFunction(() => !window.__workspace.deletingProjectId);
    assert.equal(await projectCard.count(), 1);
    page.once('dialog', dialog => dialog.accept());
    await card.getByRole('button', { name: 'Remove from browser' }).click();
    await page.waitForFunction(() => !window.__workspace.deletingProjectId);
    assert.equal(await projectCard.count(), 0);
    const removal = await page.evaluate(async id => {
      const { projectStore } = await import('/state/project-store.js');
      const remaining = await projectStore.list();
      const fixture = await projectStore.load(remaining[0].id);
      let conflict = false, missing = false, stale = false;
      try { await projectStore.remove(fixture.project.id, fixture.revision - 1); } catch { conflict = true; }
      try { await projectStore.load(id); } catch { missing = true; }
      const handle = fixture.project.directoryHandle;
      const file = await handle.getFileHandle('keep.txt', { create: true });
      const writer = await file.createWritable(); await writer.write('keep'); await writer.close();
      await projectStore.remove(fixture.project.id, fixture.revision);
      try { await projectStore.save(fixture, fixture.revision); } catch { stale = true; }
      return { conflict, missing, stale, disk: await (await file.getFile()).text(), count: (await projectStore.list()).length };
    }, id);
    assert.deepEqual(removal, { conflict: true, missing: true, stale: true, disk: 'keep', count: 0 });
    console.log('PASS local icon images, cancel/confirm removal, atomic deletion, revision conflicts and device-file preservation');
    assert.deepEqual(errors, []);
    console.log('PASS atomic storage rollback, concurrent revision conflict, quota failure/retry and return to project library');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
