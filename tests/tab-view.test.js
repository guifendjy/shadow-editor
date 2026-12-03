import test from 'node:test';
import assert from 'node:assert/strict';
import tabs from '../state/tabs.js';
import TabViewPlugin from '../plugins/tab-view-plugin.js';

function state() {
  const media = { id: 'video', type: 'file', viewType: 'video', previewUrl: 'blob:clip', isPinned: false };
  return {
    ...tabs, isFile: file => file.type === 'file',
    WebContainerInstance: { fs: { readFile() { throw new Error('Existing tabs must not reread files'); } } },
    runtime: { openSequence: 0, opening: new Map() }, openTabs: [media], activeFile: media,
  };
}
function directives() {
  const result = {};
  TabViewPlugin({ directive(name, fn) { result[name] = fn; } });
  return result;
}

test('activating an already active media tab preserves both object and array identity', async () => {
  const app = state();
  const list = app.openTabs;
  const media = app.activeFile;
  await app.openFile(media, false);
  assert.equal(app.openTabs, list);
  assert.equal(app.activeFile, media);
});

test('pinning changes the tab once, preserving its media URL', async () => {
  const app = state();
  const old = app.activeFile;
  await app.openFile(old, true);
  assert.equal(app.activeFile.isPinned, true);
  assert.equal(app.activeFile.previewUrl, old.previewUrl);
  const pinned = app.activeFile;
  const list = app.openTabs;
  await app.openFile(pinned, true);
  assert.equal(app.activeFile, pinned);
  assert.equal(app.openTabs, list);
});

test('switching to an existing tab does not replace the tab list', async () => {
  const app = state();
  const other = { id: 'text', type: 'file' };
  app.openTabs.push(other);
  const list = app.openTabs;
  await app.openFile(other, false);
  assert.equal(app.activeFile, other);
  assert.equal(app.openTabs, list);
});

test('source binding writes a blob URL once and only changes it for a new URL', () => {
  const bind = directives()['s-media-src'];
  let source = null;
  let writes = 0;
  const el = {
    getAttribute() { return source; },
    setAttribute(_, value) { source = value; writes++; },
    removeAttribute() { source = null; writes++; },
  };
  const apply = value => bind({ el, expression: '', execute: () => value });
  apply('blob:one'); apply('blob:one');
  assert.equal(writes, 1);
  apply('blob:two');
  assert.equal(writes, 2);
  apply(null); apply(null);
  assert.equal(writes, 3);
  apply('javascript:alert(1)');
  assert.equal(source, null);
  assert.equal(writes, 3);
});

test('dragging reorders tabs without changing the active document', () => {
  const app = state();
  app.openTabs.push({ id: 'b' }, { id: 'c' });
  const active = app.activeFile;
  let payload;
  const event = { preventDefault() {}, stopPropagation() {}, dataTransfer: { setData(type, id) { payload = [type, id]; } } };
  app.handleDragStart(event, app.openTabs[2]);
  app.handleDragOver(event, app.openTabs[0]);
  app.handleDrop(event, app.openTabs[0]);
  assert.deepEqual(payload, ['text/plain', 'c']);
  assert.deepEqual(app.openTabs.map(tab => tab.id), ['c', 'video', 'b']);
  assert.equal(app.activeFile, active);
  assert.equal(app.draggedId, null);
  assert.equal(app.dropTargetId, null);
});

test('header reconciliation moves existing nodes in both directions without recreation', async () => {
  const bind = directives()['s-tab-order'];
  let moves = 0;
  const parent = {
    children: [], ownerDocument: { activeElement: null },
    get firstElementChild() { return this.children[0] || null; },
    insertBefore(node, before) {
      this.children.splice(this.children.indexOf(node), 1);
      const index = before ? this.children.indexOf(before) : this.children.length;
      this.children.splice(index, 0, node);
      moves++;
    },
  };
  const nodes = ['a', 'b', 'c'].map(id => ({
    id, parentElement: parent,
    get nextElementSibling() { return parent.children[parent.children.indexOf(this) + 1] || null; },
  }));
  parent.children = [...nodes];
  const order = async ids => {
    for (const node of nodes) bind({ el: node, expression: '', execute: () => ids.indexOf(node.id) });
    await Promise.resolve();
    assert.deepEqual(parent.children.map(node => node.id), ids);
    assert.ok(parent.children.every(node => nodes.includes(node)));
  };
  await order(['b', 'c', 'a']);
  await order(['a', 'b', 'c']);
  const before = moves;
  await order(['a', 'b', 'c']);
  assert.equal(moves, before);
});
