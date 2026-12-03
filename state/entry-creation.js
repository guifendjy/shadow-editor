import { IGNORED_NAMES } from "./constants.js";

// Exit codes are the protocol. Output is diagnostic only and never determines
// whether a filesystem mutation succeeded.
export const CREATE_ENTRY_SCRIPT = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const codes = { EEXIST: 10, ENOENT: 11, EACCES: 12, EPERM: 12, EINVAL: 13, ENOTDIR: 14, ELOOP: 15, EPROTOCOL: 17 };
let created = false;
try {
  let request;
  try { request = JSON.parse(process.env.SHADOW_ENTRY_REQUEST); }
  catch { throw Object.assign(new Error(), { code: 'EPROTOCOL' }); }
  if (!request || typeof request !== 'object' || typeof request.parent !== 'string' || typeof request.name !== 'string' || !['file', 'folder'].includes(request.kind)) {
    throw Object.assign(new Error(), { code: 'EPROTOCOL' });
  }
  const { parent, name, kind } = request;
  if (typeof parent !== 'string' || !name || /[\\/\x00-\x1f]/.test(name) || name === '.' || name === '..' || !['file', 'folder'].includes(kind)) {
    throw Object.assign(new Error(), { code: 'EINVAL' });
  }
  const parts = parent === '' ? [] : parent.split('/');
  if (path.isAbsolute(parent) || parts.some(part => !part || part === '.' || part === '..' || /[\\\x00-\x1f]/.test(part))) {
    throw Object.assign(new Error(), { code: 'EACCES' });
  }
  const root = fs.realpathSync('.');
  for (const part of parts) {
    if (fs.lstatSync(part).isSymbolicLink()) throw Object.assign(new Error(), { code: 'ELOOP' });
    // Enter before validating the actual destination, then create by basename.
    // Do not re-resolve the original parent path after checking it.
    process.chdir(part);
    const relative = path.relative(root, fs.realpathSync('.'));
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      throw Object.assign(new Error(), { code: 'EACCES' });
    }
  }
  if (kind === 'folder') {
    fs.mkdirSync(name);
    created = true;
  } else {
    const file = fs.openSync(name, 'wx');
    created = true;
    fs.closeSync(file);
  }
} catch (error) {
  // A close error after successful open must not imply that creation failed.
  process.exitCode = created ? 0 : (codes[error.code] || 16);
}
`;

const failureMessages = {
  10: "A file or folder with this name already exists.",
  11: "The destination folder no longer exists. Cancel and select another folder.",
  12: "The destination is outside this workspace or cannot be accessed.",
  13: "Use a valid file or folder name.",
  14: "The destination is no longer a folder. Cancel and select another folder.",
  15: "Creating items through symbolic links is not supported. Select a workspace folder.",
  16: "Could not create this item. Check the destination and try again.",
  17: "The workspace could not read the creation request. Reload the workspace and try again.",
};

export async function createEntry(container, draft) {
  let process;
  try {
    // Keep empty root paths and user-supplied names out of CLI parsing.
    // WebContainer parses -e arguments through its shell and consumes backslashes.
    // Base64 also keeps multiline source intact through environment transport.
    process = await container.spawn("node", ["-e", "eval(Buffer.from(process.env.SHADOW_ENTRY_SCRIPT,'base64').toString())"], {
      output: false,
      env: {
        SHADOW_ENTRY_SCRIPT: btoa(CREATE_ENTRY_SCRIPT),
        SHADOW_ENTRY_REQUEST: JSON.stringify({
          parent: draft.parentPath,
          name: draft.name,
          kind: draft.kind,
        }),
      },
    });
  } catch (cause) {
    return { status: "unknown", cause };
  }
  // This helper communicates through exit codes; no output stream needs cancellation.
  try {
    const exit = await process.exit;
    if (exit === 0) return { status: "created" };
    if (Object.hasOwn(failureMessages, exit))
      return { status: "failed", message: failureMessages[exit] };
    return {
      status: "unknown",
      cause: new Error(`Creation process exited with code ${exit}.`),
    };
  } catch (cause) {
    return { status: "unknown", cause };
  }
}
export function validateEntryName(name) {
  if (typeof name !== "string") return "Enter a name.";
  if (!name.trim()) return "Enter a name.";
  if (name !== name.trim()) return "Remove spaces at the beginning or end.";
  if (name === "." || name === ".." || /[<>:"/\\|?*\x00-\x1f\x7f]/.test(name))
    return "Use a name without path separators or special characters.";
  if (
    name.endsWith(".") ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)
  )
    return "This name cannot be saved on all supported systems.";
  if (new TextEncoder().encode(name).length > 255)
    return "This name is too long.";
  if (IGNORED_NAMES.includes(name))
    return "This name is excluded from the workspace explorer.";

  return "";
}
