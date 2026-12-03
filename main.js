import "./style.css";
import "@xterm/xterm/css/xterm.css";
import Realm, { Shadow } from "@guifendjy/shadow-realm";

import TabViewPlugin from "./plugins/tab-view-plugin.js";
Shadow.use(TabViewPlugin);

import TooltipPlugin from "./plugins/tooltip-plugin.js";
Shadow.use(TooltipPlugin);

// stores
import ThemeStore from "./stores/themeStore";
Shadow.store("ThemeStore", ThemeStore);

// states
import WorkSpace from "./state/index";
Shadow.state("Workspace", WorkSpace);

new Realm().initialize();
