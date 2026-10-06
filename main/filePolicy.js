'use strict';

// Shared limits and content checks so the indexer and every reader (search,
// embedding worker, context pack) agree on what is indexable/readable. A file
// offered as a `/` mention must always be readable by the consumers — the caps
// used to differ (5 MB index vs 2 MB read), which made some mentions dead.

// Never index or read more than this from a single file.
const MAX_FILE_BYTES = 2 * 1024 * 1024;

// Probe only the leading bytes when sniffing for binary content.
const BINARY_SNIFF_BYTES = 512;

// Files that carry no extension (or only a leading-dot name) but are text by
// convention. `path.extname` returns '' for all of these, so an extension-only
// check would silently mark them non-text.
const TEXT_FILENAMES = new Set([
  'dockerfile', 'makefile', 'gnumakefile', 'rakefile', 'gemfile', 'brewfile',
  'procfile', 'vagrantfile', 'justfile', 'pkgbuild', 'build', 'workspace',
  'license', 'licence', 'copying', 'notice', 'readme', 'changelog',
  'authors', 'contributing', 'codeowners',
  // Common configuration dotfiles.
  '.gitignore', '.gitattributes', '.gitmodules', '.dockerignore', '.ignore',
  '.npmrc', '.nvmrc', '.editorconfig', '.env', '.babelrc', '.eslintrc',
  '.prettierrc', '.stylelintrc', '.python-version', '.ruby-version',
  '.tool-versions', '.browserslistrc',
]);

function isTextName(name) {
  return TEXT_FILENAMES.has(String(name == null ? '' : name).toLowerCase());
}

// A NUL byte in the leading window reliably marks binary content; a high ratio
// of other control bytes catches UTF-16/compressed files without NULs.
function looksBinary(buf) {
  if (!buf || !buf.length) return false;
  const n = Math.min(buf.length, BINARY_SNIFF_BYTES);
  let control = 0;
  for (let i = 0; i < n; i++) {
    const b = buf[i];
    if (b === 0) return true;
    if (b < 7 || (b > 13 && b < 32)) control++;
  }
  return control / n > 0.3;
}

module.exports = {
  MAX_FILE_BYTES,
  BINARY_SNIFF_BYTES,
  TEXT_FILENAMES,
  isTextName,
  looksBinary,
};
