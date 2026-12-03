export const SUPPORTED_EXTENSIONS = [
  "txt",
  "mjs",
  "yaml",
  "yml",
  "toml",
  "xml",
  "sh",
  "env",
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

export const IGNORED_NAMES = [".vscode", ".DS_Store", ".git", "node_modules"];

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
  SCRATCH: "SCRATCH",
  TEMPLATE: "TEMPLATE", // react/svelte/solid -> any vite templates(we host-> we can give option to download templates)
  WORKSPACE: "WORKSPACE",
};

const packageFile = (data) => ({
  file: { contents: JSON.stringify(data, null, 2) },
});
export const TEMPLATES = {
  "node-basic": {
    "package.json": packageFile({
      name: "node-basic",
      private: true,
      type: "module",
      scripts: { start: "node index.js" },
    }),
    "index.js": {
      file: {
        contents:
          'import { createServer } from "node:http";\ncreateServer((req, res) => { res.setHeader("Content-Type", "text/plain"); res.end("Hello from Shadow Code!"); }).listen(3000, "0.0.0.0");\n',
      },
    },
  },
  "vite-vanilla": {
    "package.json": packageFile({
      name: "vite-vanilla",
      private: true,
      type: "module",
      scripts: {
        dev: "vite --host 0.0.0.0",
        build: "vite build",
        preview: "vite preview --host 0.0.0.0",
      },
      devDependencies: { vite: "^7.3.1" },
    }),
    "index.html": {
      file: {
        contents:
          '<!doctype html><html lang="en"><head><meta charset="UTF-8"><title>Vanilla workspace</title></head><body><div id="app"></div><script type="module" src="/src.js"></script></body></html>',
      },
    },
    "src.js": {
      file: {
        contents:
          'document.getElementById("app").textContent = "Hello from Shadow Code!";\n',
      },
    },
  },
  "vite-svelte": {
    "package.json": packageFile({
      name: "vite-svelte",
      private: true,
      type: "module",
      scripts: {
        dev: "vite --host 0.0.0.0",
        build: "vite build",
        preview: "vite preview --host 0.0.0.0",
      },
      devDependencies: {
        vite: "^7.3.1",
        "@sveltejs/vite-plugin-svelte": "^6.2.1",
        svelte: "^5.0.0",
      },
    }),
    "vite.config.js": {
      file: {
        contents:
          'import { defineConfig } from "vite";\nimport { svelte } from "@sveltejs/vite-plugin-svelte";\nexport default defineConfig({ plugins: [svelte()] });\n',
      },
    },
    "index.html": {
      file: {
        contents:
          '<!doctype html><html lang="en"><head><meta charset="UTF-8"><title>Svelte workspace</title></head><body><div id="app"></div><script type="module" src="/src.js"></script></body></html>',
      },
    },
    "src.js": {
      file: {
        contents:
          'import { mount } from "svelte";\nimport App from "./App.svelte";\nmount(App, { target: document.getElementById("app") });\n',
      },
    },
    "App.svelte": {
      file: { contents: "<h1>Hello from Shadow Code!</h1>\n" },
    },
  },
  "vite-react": {
    "package.json": packageFile({
      name: "vite-react",
      private: true,
      type: "module",
      scripts: {
        dev: "vite --host 0.0.0.0",
        build: "vite build",
        preview: "vite preview --host 0.0.0.0",
      },
      dependencies: {
        // Vite 8 native Rolldown bindings currently fail in WebContainers.
        vite: "^7.3.1",
        react: "^19.0.0",
        "react-dom": "^19.0.0",
      },
    }),
    "index.html": {
      file: {
        contents:
          '<!doctype html><html lang="en"><head><meta charset="UTF-8"><title>React workspace</title></head><body><div id="root"></div><script type="module" src="/src.jsx"></script></body></html>',
      },
    },
    "src.jsx": {
      file: {
        contents:
          'import React from "react";\nimport { createRoot } from "react-dom/client";\ncreateRoot(document.getElementById("root")).render(<h1>Hello from Shadow Code!</h1>);\n',
      },
    },
  },
};
