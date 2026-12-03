import icons from "../state/icons.js";
import Realm, { Shadow } from '@guifendjy/shadow-realm';
import TabViewPlugin from '../plugins/tab-view-plugin.js';
import tabs from '../state/tabs.js';
import editor from '../state/editor.js';
import template from '../partials/editor-view.html?raw';
import '../style.css';

Shadow.use(TabViewPlugin);
const output = document.querySelector('#results');
const report = text => { output.textContent += `\n${text}`; };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (condition, name) => { if (!condition) throw new Error(name); report(`PASS: ${name}`); };
window.addEventListener('error', event => report(`ERROR: ${event.message}`));
window.addEventListener('unhandledrejection', event => report(`ERROR: ${event.reason}`));

async function videoFixture() {
  const canvas = document.createElement('canvas');
  canvas.width = 160; canvas.height = 90;
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(12);
  const type = ['video/mp4', 'video/webm;codecs=vp8', 'video/webm'].find(value => MediaRecorder.isTypeSupported(value));
  const recorder = new MediaRecorder(stream, { mimeType: type });
  const chunks = [];
  recorder.ondataavailable = event => chunks.push(event.data);
  const stopped = new Promise(resolve => { recorder.onstop = resolve; });
  let frame = 0;
  const paint = setInterval(() => {
    ctx.fillStyle = `hsl(${frame++ * 15} 60% 40%)`; ctx.fillRect(0, 0, 160, 90);
    ctx.fillStyle = 'white'; ctx.fillText(`Shadow test ${frame}`, 10, 45);
  }, 80);
  recorder.start();
  await delay(4000);
  recorder.stop();
  await stopped;
  clearInterval(paint);
  stream.getTracks().forEach(track => track.stop());
  return new Blob(chunks, { type });
}

document.querySelector('#run').onclick = async event => {
  event.target.disabled = true;
  output.textContent = 'Recording a local test clip…';
  try {
    const blob = await videoFixture();
    const url = URL.createObjectURL(blob);
    const media = { id: 'clip', path: 'clip.mp4', name: 'clip.mp4', type: 'file', viewType: 'video', previewUrl: url, isPinned: false, isSupported: false };
    const a = { id: 'a', path: 'a.js', name: 'a.js', type: 'file', viewType: 'text', content: 'const a = 1;', isPinned: true, isSupported: true };
    const b = { ...a, id: 'b', path: 'b.js', name: 'b.js' };
    let state;
    Shadow.state('TabChecks', () => ({
      ...icons, ...tabs, ...editor,
      runtime: { openSequence: 0, opening: new Map(), saves: new Map(), syncing: new Set() },
      openTabs: [media, a, b], activeFile: media, files: [media, a, b],
      EditorInstances: {}, outputLogs: [], clickTimer: null, draggedId: null, dropTargetId: null,
      WebContainerInstance: { fs: { readFile() { throw new Error('Unexpected reread'); } } },
      init() { state = this; },
    }));
    const root = document.querySelector('#fixture');
    root.setAttribute('s-state', 'TabChecks');
    root.innerHTML = template;
    new Realm(root).initialize();
    await delay(500);
    const video = root.querySelector('video');
    check(!!video, 'Actual editor template creates a video element');
    video.muted = true;
    video.loop = true;
    await video.play();
    await delay(350);
    let loads = 0;
    video.addEventListener('loadstart', () => loads++);
    const before = video.currentTime;
    const header = name => [...root.querySelectorAll('[draggable="true"]')].find(el => el.textContent.includes(name));
    header('clip.mp4').click();
    await delay(350);
    check(video.currentTime > before && !video.paused, 'Clicking the active media tab preserves playback');
    header('clip.mp4').click(); header('clip.mp4').click();
    await delay(350);
    check(state.openTabs.find(tab => tab.id === 'clip').isPinned, 'Double-click pins the existing media tab');
    check(loads === 0, 'Pinning does not reload the media source');
    header('a.js').click();
    await delay(300);
    header('clip.mp4').click();
    await delay(300);
    check(root.querySelector('video') === video && !video.paused && loads === 0, 'Switching tabs preserves the player and playback');
    const drag = (from, to) => {
      const source = header(from); const target = header(to);
      const transfer = new DataTransfer();
      source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer }));
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }));
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
      source.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: transfer }));
    };
    const names = () => [...root.querySelectorAll('[draggable="true"]')].map(el => el.querySelector('span').textContent.trim());
    drag('clip.mp4', 'b.js');
    await delay(350);
    check(names().join(',') === 'a.js,b.js,clip.mp4', 'Forward drop changes actual DOM tab order');
    drag('clip.mp4', 'a.js');
    await delay(350);
    check(names().join(',') === 'clip.mp4,a.js,b.js', 'Backward drop changes actual DOM tab order');
    check(root.querySelector('video') === video && !video.paused && loads === 0, 'Reordering never recreates or reloads the media player');
    check(state.activeFile.id === 'clip', 'Reordering preserves the active tab');
    report('ALL BROWSER CHECKS PASSED');
  } catch (error) {
    report(`FAIL: ${error.stack || error.message}`);
  }
};
