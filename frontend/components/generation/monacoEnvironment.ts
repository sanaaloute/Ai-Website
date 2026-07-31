'use client';

/**
 * Monaco web-worker wiring.
 *
 * Without `MonacoEnvironment.getWorker`, Monaco runs its language services
 * (TS/JS intellisense, JSON/CSS/HTML validation) on the main thread and logs
 * a "Could not create web worker" warning. Each `new Worker(new URL(...,
 * import.meta.url))` is emitted by the bundler as its own chunk.
 *
 * Note: monaco-editor's package `exports` maps `./*` to `./esm/vs/*.js`, so
 * the worker specifiers below intentionally omit the `esm/vs` prefix and the
 * `.js` extension.
 *
 * Imported for side effects by CodeEditor before the editor mounts.
 */
if (typeof self !== 'undefined' && !self.MonacoEnvironment) {
  self.MonacoEnvironment = {
    getWorker(_workerId: string, label: string): Worker {
      switch (label) {
        case 'typescript':
        case 'javascript':
          return new Worker(new URL('monaco-editor/language/typescript/ts.worker', import.meta.url), {
            type: 'module',
          });
        case 'json':
          return new Worker(new URL('monaco-editor/language/json/json.worker', import.meta.url), { type: 'module' });
        case 'css':
        case 'scss':
        case 'less':
          return new Worker(new URL('monaco-editor/language/css/css.worker', import.meta.url), { type: 'module' });
        case 'html':
        case 'handlebars':
        case 'razor':
          return new Worker(new URL('monaco-editor/language/html/html.worker', import.meta.url), { type: 'module' });
        default:
          return new Worker(new URL('monaco-editor/editor/editor.worker', import.meta.url), { type: 'module' });
      }
    },
  };
}
