const { execSync } = require('child_process');

// index.html loads ui/editor.bundle.js; make sure it exists before E2E runs.
module.exports = async function globalSetup() {
  execSync('npm run build:editor', { stdio: 'inherit' });
};
