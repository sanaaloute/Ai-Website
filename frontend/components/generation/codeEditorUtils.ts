/** File extensions we never open in the editor (kept read-only / hidden). */
const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'ico', 'bmp',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'mp4', 'webm', 'mov', 'mp3', 'wav', 'ogg',
  'pdf', 'zip', 'gz', 'tar', 'bin', 'exe', 'dll', 'so', 'dylib',
]);

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  css: 'css',
  scss: 'scss',
  less: 'less',
  json: 'json',
  md: 'markdown',
  markdown: 'markdown',
  html: 'html',
  htm: 'html',
  xml: 'xml',
  svg: 'xml',
  yml: 'yaml',
  yaml: 'yaml',
  py: 'python',
  sh: 'shell',
  bash: 'shell',
  env: 'ini',
  ini: 'ini',
  toml: 'ini',
  sql: 'sql',
  txt: 'plaintext',
};

/** Files larger than this stay on the read-only syntax highlighter. */
export const MAX_EDITABLE_FILE_BYTES = 1024 * 1024;

export function isBinaryFilePath(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return BINARY_EXTENSIONS.has(ext);
}

export function languageForPath(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return LANGUAGE_BY_EXTENSION[ext] ?? 'plaintext';
}

/**
 * Pending autosave registry.
 *
 * The code editor debounces saves by ~800ms; while a save is pending the file
 * may be renamed or deleted, and a late flush would re-create the old path
 * with stale content. Pending saves are tracked in this module-level map
 * (keyed by path) so the rename/delete actions can cancel or redirect them.
 */
export interface PendingSave {
  sandboxId: string;
  path: string;
  content: string;
}

const pendingSaves = new Map<string, PendingSave>();

/** Register (or replace) the pending save for a path. Called on every edit. */
export function registerPendingSave(save: PendingSave): void {
  pendingSaves.set(save.path, save);
}

/**
 * Remove and return the pending save for a path, if any. Once taken, the
 * pending save can no longer fire — used both to flush (editor) and to
 * cancel-and-redirect (rename) a pending save.
 */
export function takePendingSave(path: string): PendingSave | undefined {
  const save = pendingSaves.get(path);
  if (save) pendingSaves.delete(path);
  return save;
}

/** Drop the pending save for a path without saving (e.g. file deleted). */
export function dropPendingSave(path: string): void {
  pendingSaves.delete(path);
}

/** Clear a pending save once written, unless a newer edit replaced it. */
export function resolvePendingSave(path: string, content: string): void {
  const save = pendingSaves.get(path);
  if (save && save.content === content) pendingSaves.delete(path);
}
