import test from 'node:test';
import assert from 'node:assert/strict';
import commands from '../state/commands.js';
import { matchesBinding, parseBinding, shortcutScopeAllowed, KEYBINDING_STORAGE_KEY } from '../state/keybindings.js';

function globals(t) {
  const listeners = new Set(); const stored = new Map();
  const replacements = {
    navigator: { platform: 'Win32' },
    document: { addEventListener(type, fn) { listeners.add(fn); }, removeEventListener(type, fn) { listeners.delete(fn); } },
    localStorage: { getItem(key) { return stored.get(key) ?? null; }, setItem(key,value) { stored.set(key,value); } },
  };
  for (const [key,value] of Object.entries(replacements)) {
    const before=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
    t.after(()=>before ? Object.defineProperty(globalThis,key,before) : delete globalThis[key]);
  }
  return {listeners,stored};
}
function app() {
  const actions=[];
  return {...commands,runtime:{},keybindingOverrides:{},WebContainerInstance:{},isAppReady:true,loadingWorkspace:false,actions,createWorkspaceEntry(folder){actions.push(folder);},logToOutput(){}};
}
function event(extra={}) { return { key:'n',code:'KeyN',ctrlKey:true,altKey:true,shiftKey:false,metaKey:false,target:{closest(){return null;}},preventDefault(){this.prevented=true;},...extra }; }

test('bindings match exact platform modifiers and physical Option letters',()=>{
  assert.equal(matchesBinding(event(),'Mod+Alt+N',false),true);
  assert.equal(matchesBinding(event({shiftKey:true}),'Mod+Alt+N',false),false);
  assert.equal(matchesBinding(event({key:'˜',ctrlKey:false,metaKey:true}),'Mod+Alt+N',true),true);
  assert.equal(matchesBinding(event({metaKey:true}),'Mod+Alt+N',false),false);
  assert.equal(parseBinding('N'),null);
  assert.equal(parseBinding('Mod+Ctrl+N'),null);
});

test('shortcuts respect text fields, terminal, composition, repeat and prevented events',()=>{
  for(const fields of [{repeat:true},{isComposing:true},{defaultPrevented:true},{keyCode:229},{getModifierState:()=>true}]) assert.equal(shortcutScopeAllowed(event(fields)),false);
  assert.equal(shortcutScopeAllowed(event({target:{closest:selector=>selector.includes('.xterm')?{}:null}})),false);
  assert.equal(shortcutScopeAllowed(event({target:{closest:selector=>selector.includes('textarea')?{}:null}})),false);
  assert.equal(shortcutScopeAllowed(event({target:{closest:selector=>selector==='.cm-editor'?{}:null}})),true);
});

test('buttons and keys share commands, listener installs once and cleans up',t=>{
  const {listeners}=globals(t);const state=app();
  const dispose=state.installKeybindings(); state.installKeybindings();
  assert.equal(listeners.size,1);
  state.executeCommand('file.new');
  const key=event({shiftKey:true}); [...listeners][0](key);
  assert.deepEqual(state.actions,[false,true]); assert.equal(key.prevented,true);
  state.loadingWorkspace=true;
  const blocked=event(); [...listeners][0](blocked);
  assert.equal(blocked.prevented,undefined);assert.equal(state.actions.length,2);
  dispose();assert.equal(listeners.size,0);
});

test('valid overrides persist, update hints, can disable a binding and reject conflicts',t=>{
  const {stored}=globals(t);const state=app();
  assert.equal(state.setKeybinding('file.new',['Ctrl+Alt+P']),true);
  assert.equal(state.commandShortcut('file.new'),'Ctrl+Alt+P');
  assert.deepEqual(JSON.parse(stored.get(KEYBINDING_STORAGE_KEY))['file.new'],['Ctrl+Alt+P']);
  assert.equal(state.setKeybinding('folder.new',['Mod+Alt+P']),false);
  assert.equal(state.setKeybinding('file.new',[]),true);
  assert.equal(state.commandShortcut('file.new'),'Unassigned');
  assert.equal(state.setKeybinding('unknown',['Mod+N']),false);
});

test('malformed saved configuration does not prevent listener installation',t=>{
  const {stored,listeners}=globals(t);stored.set(KEYBINDING_STORAGE_KEY,'{broken');
  const state=app();const cleanup=state.installKeybindings();
  assert.equal(listeners.size,1);assert.deepEqual(state.commandBindings('file.new'),['Mod+Alt+N','Mod+N']);cleanup();
});
