export const SUPPORTED_EXTENSIONS = [
  "txt", "mjs", "yaml", "yml", "toml", "xml", "sh", "env",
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
  image: ["png", "jpg", "jpeg", "gif", "svg", "webp", "ico", "avif"],
  video: ["mp4", "webm", "mov", "m4v"],
  audio: ["mp3", "wav", "ogg", "oga", "opus", "m4a", "flac"],
  pdf: ["pdf"],
};

export const FILE_MIMETYPE_MAP = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  webp: "image/webp",
  ico: "image/x-icon",
  avif: "image/avif",

  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  m4v: "video/x-m4v",

  mp3: "audio/mpeg",
  wav: "audio/wav",
  oga: "audio/ogg",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  m4a: "audio/mp4",
  flac: "audio/flac",

  pdf: "application/pdf",
};

export const IGNORED_NAMES = [
  ".vscode",
  ".DS_Store",
  ".git",
  "node_modules",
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
