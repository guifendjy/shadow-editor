import {
  COMMANDS,
  KEYBINDING_STORAGE_KEY,
  parseBinding,
  matchesBinding,
  shortcutScopeAllowed,
} from "./keybindings.js";

const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || "");

export default {
  canExecuteCommand(id) {
    return (
      COMMANDS.some((command) => command.id === id) &&
      !!this.WebContainerInstance &&
      this.isAppReady &&
      !this.loadingWorkspace
    );
  },

  executeCommand(id) {
    if (!this.canExecuteCommand(id)) return false;
    COMMANDS.find((command) => command.id === id).run(this);
    return true;
  },

  commandBindings(id) {
    const command = COMMANDS.find((item) => item.id === id);
    if (!command) return [];
    return Object.hasOwn(this.keybindingOverrides, id)
      ? this.keybindingOverrides[id]
      : command.bindings;
  },

  commandShortcut(id) {
    const binding = this.commandBindings(id)[0];
    if (!binding) return "Unassigned";
    return binding
      .replace(/Mod/gi, isMac() ? "⌘" : "Ctrl")
      .replace(/Alt/gi, isMac() ? "Option" : "Alt");
  },

  setKeybinding(id, bindings) {
    if (
      !COMMANDS.some((command) => command.id === id) ||
      !Array.isArray(bindings) ||
      bindings.some((binding) => !parseBinding(binding))
    )
      return false;
    // Reject equivalent aliases too (e.g. Ctrl+N and Mod+N on Windows).
    const signature = (binding) => {
      const parsed = parseBinding(binding);
      const mods = parsed.modifiers;
      return `${parsed.key}:${mods.has("ctrl") || (mods.has("mod") && !isMac())}:${mods.has("meta") || (mods.has("mod") && isMac())}:${mods.has("alt")}:${mods.has("shift")}`;
    };
    const used = new Set(
      COMMANDS.filter((command) => command.id !== id)
        .flatMap((command) => this.commandBindings(command.id))
        .map(signature),
    );
    if (bindings.some((binding) => used.has(signature(binding)))) return false;
    this.keybindingOverrides = {
      ...this.keybindingOverrides,
      [id]: [...new Set(bindings)],
    };
    try {
      localStorage.setItem(
        KEYBINDING_STORAGE_KEY,
        JSON.stringify(this.keybindingOverrides),
      );
    } catch {
      this.logToOutput(
        "Shortcuts",
        "Shortcut changes apply to this session; browser storage is unavailable.",
        "warn",
      );
    }
    return true;
  },

  installKeybindings() {
    if (this.runtime.keybindingCleanup) return this.runtime.keybindingCleanup;
    try {
      const stored = JSON.parse(
        localStorage.getItem(KEYBINDING_STORAGE_KEY) || "{}",
      );
      if (stored && typeof stored === "object" && !Array.isArray(stored)) {
        const valid = {};
        for (const command of COMMANDS) {
          const bindings = stored[command.id];
          if (
            Array.isArray(bindings) &&
            bindings.every((binding) => parseBinding(binding))
          )
            valid[command.id] = bindings;
        }
        this.keybindingOverrides = valid;
      }
    } catch {
      /* Invalid or unavailable storage leaves defaults intact. */
    }
    const handleKeydown = (event) => {
      if (!shortcutScopeAllowed(event)) return;
      const command = COMMANDS.find(
        (command) =>
          this.canExecuteCommand(command.id) &&
          this.commandBindings(command.id).some((binding) =>
            matchesBinding(event, binding, isMac()),
          ),
      );
      if (!command) return;
      event.preventDefault();
      this.executeCommand(command.id);
    };
    document.addEventListener("keydown", handleKeydown);
    const cleanup = () => {
      document.removeEventListener("keydown", handleKeydown);
      if (this.runtime.keybindingCleanup === cleanup)
        this.runtime.keybindingCleanup = null;
    };
    this.runtime.keybindingCleanup = cleanup;
    return cleanup;
  },
};
