export const KEYBINDING_STORAGE_KEY = "shadow-code.keybindings.v1";
export const COMMANDS = [
  {
    id: "file.new",
    label: "New file",
    bindings: ["Mod+Alt+N", "Mod+N"],
    run: (state) => state.createWorkspaceEntry(false),
  },
  {
    id: "folder.new",
    label: "New folder",
    bindings: ["Mod+Alt+Shift+N"],
    run: (state) => state.createWorkspaceEntry(true),
  },
];

export function parseBinding(binding) {
  if (typeof binding !== "string") return null;
  const parts = binding.toLowerCase().split("+");
  const key = parts.pop();
  if (
    !/^[a-z0-9]$/.test(key) ||
    new Set(parts).size !== parts.length ||
    parts.some(
      (part) => !["mod", "ctrl", "meta", "alt", "shift"].includes(part),
    )
  )
    return null;
  if (
    parts.includes("mod") &&
    (parts.includes("ctrl") || parts.includes("meta"))
  )
    return null;
  if (!parts.some((part) => ["mod", "ctrl", "meta"].includes(part)))
    return null;
  return { key, modifiers: new Set(parts) };
}

export function matchesBinding(event, binding, mac = false) {
  const parsed = parseBinding(binding);
  if (!parsed) return false;
  const { modifiers: mods, key } = parsed;
  // Physical letters keep Alt/Option bindings usable when event.key is a composed character.
  const pressed = /^Key[A-Z]$/.test(event.code || "")
    ? event.code.slice(3).toLowerCase()
    : String(event.key).toLowerCase();
  return (
    pressed === key &&
    !!event.ctrlKey === (mods.has("ctrl") || (mods.has("mod") && !mac)) &&
    !!event.metaKey === (mods.has("meta") || (mods.has("mod") && mac)) &&
    !!event.altKey === mods.has("alt") &&
    !!event.shiftKey === mods.has("shift")
  );
}

export function shortcutScopeAllowed(event) {
  if (
    event.defaultPrevented ||
    event.repeat ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.getModifierState?.("AltGraph")
  )
    return false;
  const target = event.target;
  if (target?.closest?.(".xterm, [data-entry-input]")) return false;
  if (target?.closest?.(".cm-editor")) return true;
  return !target?.closest?.(
    'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
  );
}
