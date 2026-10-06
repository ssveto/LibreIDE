'use strict';

// Single source of truth for the hardcoded ignore rules shared by the
// FileIndexer walk/watch matcher and the ripgrep glob list. Keeping both in one
// place means a newly ignored directory can never drift between the two
// engines (which previously had independently hand-maintained literals).

// Directory names are matched as path SEGMENTS (bounded by `/`), not as raw
// substrings. A bare `out` would also match `layout.js`, `router/`, or
// `without.js` — silently excluding unrelated files. `.DS_Store` and the
// LibreIDE restore points are the only file-name patterns.
const DEFAULT_IGNORED_DIRS = [
  // VCS + editor/build config.
  '.git', '.svn', '.hg', '.vscode', '.idea', '.libreide',
  // Dependency trees.
  'node_modules', 'bower_components', 'vendor',
  // Python virtualenvs + caches.
  '.venv', 'venv', 'env', 'virtualenv', '.tox',
  '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache',
  // Build outputs (JS/TS, Rust, Java, generic).
  'dist', 'build', 'out', 'target', 'coverage', '.cache',
  '.next', '.nuxt', '.angular', '.turbo', '.svelte-kit', '.parcel-cache',
  // Other tool caches / vendored deps.
  '.gradle', '.terraform', '.nyc_output', '.dart_tool', '.stack-work', 'Pods',
];

const IGNORE_FILE_RE = /(^|\/)\.DS_Store$|\.libreIDE-[\w.-]*\.bak$/;

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const IGNORE_DIR_SEG_RE = new RegExp(
  '(^|/)(' + DEFAULT_IGNORED_DIRS.map(escapeRe).join('|') + ')(/|$)'
);

// Ignore matching runs on forward-slash paths and only considers segments
// *beneath the workspace root*: a root that itself lives under an ignored
// name (`~/out/myproject`) must still index its contents.
function isIgnoredPath(p, root = null) {
  const norm = String(p == null ? '' : p).replace(/\\/g, '/');
  if (IGNORE_FILE_RE.test(norm)) return true;
  let subject = norm;
  if (root) {
    const rootNorm = String(root).replace(/\\/g, '/').replace(/\/+$/, '');
    // Files directly inside the root: the pattern must not see ancestor dirs.
    if (norm === rootNorm || norm.startsWith(rootNorm + '/')) {
      subject = norm.slice(rootNorm.length);
    }
  }
  return IGNORE_DIR_SEG_RE.test(subject);
}

// ripgrep --glob patterns mirroring DEFAULT_IGNORED_DIRS. A glob containing `/`
// is anchored to the search root, so both the top-level (`!dir/**`) and the
// any-depth (`!**/dir/**`) forms are emitted. rg uses the leading `!` to mark
// the pattern as an exclusion.
function toRgIgnoreGlobs() {
  const globs = [];
  for (const dir of DEFAULT_IGNORED_DIRS) {
    globs.push(`!${dir}/**`, `!**/${dir}/**`);
  }
  globs.push('!**/*.libreIDE-*.bak');
  return globs;
}

module.exports = {
  DEFAULT_IGNORED_DIRS,
  IGNORE_FILE_RE,
  isIgnoredPath,
  toRgIgnoreGlobs,
};
