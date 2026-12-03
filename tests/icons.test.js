import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import icons, { entryIconName, entryIconUrl } from '../state/icons.js';

test('file, folder and open-folder icons resolve to local SVG assets', () => {
  for (const name of ['app.js', 'App.jsx', 'App.svelte', 'package.json', 'Dockerfile', 'unknown.xyz']) {
    const icon = entryIconName({ name, type: 'file' });
    assert.ok(existsSync(new URL(`../public/vscode-icons/${icon}`, import.meta.url)), icon);
  }
  const folder = { name: 'src', type: 'folder' };
  assert.notEqual(entryIconName(folder), entryIconName({ ...folder, isOpen: true }));
  assert.match(entryIconUrl(folder, '/editor/'), /^\/editor\/vscode-icons\/.*\.svg$/);
});

test('unusual filenames and missing assets have bounded fallbacks', () => {
  for (const name of ['__proto__', 'constructor', '', null])
    assert.equal(entryIconName({ name, type: 'file' }), 'default_file.svg');
  const image = { src: '/missing.svg', style: {}, getAttribute() { return this.src; }, setAttribute(key, value) { this.src = value; } };
  icons.handleEntryIconError({ target: image }, { type: 'file' });
  assert.match(image.src, /default/);
  icons.handleEntryIconError({ target: image }, { type: 'file' });
  assert.equal(image.style.visibility, 'hidden');
});
