export const SUPPORTED_EXTENSIONS = [
  "txt",
  "md",
  "cjs",
  "js",
  "map",
  "jsx",
  "json",
  "html",
  "css",
  "ts",
  "tsx",
  "svelte",
  "gitignore",
  "license",
];

export const FILE_TYPE_MAP = {
  image: ["png", "jpg", "jpeg", "gif", "svg", "webp", "ico"],
  video: ["mp4", "webm", "ogg"],
  audio: ["mp3", "wav", "ogg"],
  pdf: ["pdf"],
};

export const FILE_MIMETYPE_MAP = {
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4",
  webm: "video/webm",
  pdf: "application/pdf",
};

export const IGNORED_NAMES = [
  ".vscode",
  ".DS_Store",
  ".git",
  "node_modules",
  "package-lock.json",
];

export const TERMINAL_OPTIONS = {
  convertEol: true,
  cursorBlink: true,
  theme: {
    background: "#020617",
    foreground: "#94a3b8",
    cursor: "#22d3ee",
    selectionBackground: "rgba(6, 182, 212, 0.3)",
  },
  fontFamily: "JetBrains Mono, monospace",
  fontSize: 14,
};

export const ENV_MODES = {
  SCRATCH: "scratch",
  TEMPLATE: "template",
  WORKSPACE: "workspace",
};
