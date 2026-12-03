// These are diagnostic hints based on process output, not proof of a package's
// compatibility. Keep the original output and never rewrite dependencies.
export function diagnoseRuntimeOutput(text) {
  const nativeFailure = /cannot find native binding|cannot load native addon|native addons? (?:are |is )?(?:not supported|disabled)|ERR_DLOPEN_FAILED|ERR_DLOPEN_DISABLED|failed to load native binding/i.test(text);
  if (nativeFailure && /rolldown|@oxc|oxc-parser/i.test(text)) {
    return {
      code: 'VITE_NATIVE_BINDING',
      title: 'Possible Vite / native dependency incompatibility',
      message: 'This error can occur when a build tool requires native bindings unavailable in the browser runtime. Vite 8 projects using Rolldown have a known failure here. Reinstalling the same dependencies may not resolve it.',
      help: 'For a Vite project, try Vite 7 with compatible plugins: npm install -D vite@7. If used, align @vitejs/plugin-react to v5 or @sveltejs/vite-plugin-svelte to v6 (Svelte 5). Run this inside the generated project folder. Otherwise use a browser-compatible release or run the project locally.',
      url: 'https://github.com/stackblitz/webcontainer-core/issues/2142',
    };
  }
  if (nativeFailure || /gyp ERR!|cannot find module ['"]@(?:rollup\/rollup-|swc\/core-)/i.test(text)) {
    return {
      code: 'NATIVE_DEPENDENCY',
      title: 'Possible native dependency incompatibility',
      message: 'A dependency failed to load or build native code. WebContainers cannot run arbitrary native addons; missing optional packages can also cause this error.',
      help: 'Check the package named in the terminal output. Use its supported browser/WASM implementation or a compatible release, or run the project locally. Changing Vite will not fix every native dependency.',
      url: 'https://webcontainers.io/guides/troubleshooting',
    };
  }
  if (/\bEBADENGINE\b|unsupported engine|requires Node\.js version|requires a Node version/i.test(text)) {
    return {
      code: 'NODE_ENGINE',
      title: 'Node.js version requirement detected',
      message: 'A package reports that this runtime does not meet its Node.js requirement. An npm engine warning may allow installation but the tool can still fail to run.',
      help: 'Compare node -v with the required version shown in the terminal. Choose a package release supporting this runtime, or run locally with the required Node.js version. Updating Node.js on your computer does not update this browser runtime.',
      url: 'https://webcontainers.io/guides/troubleshooting',
    };
  }
  if (/\bERESOLVE\b|unable to resolve dependency tree/i.test(text)) {
    return {
      code: 'DEPENDENCY_PEERS',
      title: 'Dependency versions conflict',
      message: 'The package manager could not resolve compatible dependency versions. This can happen when a framework plugin and its build tool require different versions.',
      help: 'Check the peer dependency requirements printed in the terminal and install compatible versions together. Avoid using --force or --legacy-peer-deps as a compatibility fix.',
      url: 'https://docs.npmjs.com/cli/v11/configuring-npm/package-json#peerdependencies',
    };
  }
  return null;
}

export function createRuntimeOutputMonitor(report) {
  let buffer = '';
  const seen = new Set();
  return {
    reset() { buffer = ''; seen.clear(); },
    push(chunk) {
      // Retain split messages/ANSI sequences without retaining an entire session.
      buffer = (buffer + chunk).slice(-16384);
      const text = buffer
        .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '')
        .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
      const warning = diagnoseRuntimeOutput(text);
      if (warning && !seen.has(warning.code)) {
        seen.add(warning.code);
        report(warning);
      }
    },
  };
}
