const { execSync } = require('child_process');

// index.html loads ui/editor.bundle.js and ui/terminal.html loads
// ui/terminal.bundle.js; make sure both exist before E2E runs.
module.exports = async function globalSetup() {
  execSync('npm run build:editor', { stdio: 'inherit' });
  execSync('npm run build:terminal', { stdio: 'inherit' });
};
