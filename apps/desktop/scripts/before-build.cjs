/**
 * Desktop bundles ship precompiled renderer assets. Returning false here tells
 * electron-builder to skip the node_modules collector/install step, which
 * avoids workspace dependency graph explosions and keeps packaging
 * deterministic across environments. The Hermes Agent Python payload is no
 * longer bundled; the Electron app ships install.sh / install.ps1 plus an
 * optional prebuilt Agent runtime under resources/bundled-agent/ for offline
 * first launch. See `electron/bundled-agent.cjs`.
 */
module.exports = async function beforeBuild() {
  return false
}
