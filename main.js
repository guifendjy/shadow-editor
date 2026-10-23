import "./style.css";
import "@xterm/xterm/css/xterm.css";
import Realm, { Shadow } from "@guifendjy/shadow-realm";

// stores
import ThemeStore from "./stores/themeStore";
Shadow.store("ThemeStore", ThemeStore);

// states
import WorkSpace from "./state/index";
Shadow.state("Workspace", WorkSpace);

new Realm().initialize();
