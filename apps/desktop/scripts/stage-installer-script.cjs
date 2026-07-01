'use strict'

/**
 * Stage platform installer scripts for electron-builder packaging.
 *
 * First-launch bootstrap previously downloaded install.sh / install.ps1 from
 * raw.githubusercontent.com at runtime. That fails offline or when GitHub
 * raw is unreachable. We copy the scripts from the repo checkout at build
 * time (pinned to the same commit as install-stamp.json) and ship them via
 * extraResources so packaged apps can bootstrap without network access to
 * GitHub raw.
 *
 * Runs as part of `npm run build`. Idempotent -- always re-stages on each
 * build to pick up installer changes.
 */

const fs = require('node:fs')
const path = require('node:path')

const APP_ROOT = path.resolve(__dirname, '..')
const REPO_ROOT = path.resolve(APP_ROOT, '..', '..')
const STAGE_ROOT = path.join(APP_ROOT, 'build', 'bundled-installer')

const INSTALLER_SCRIPTS = ['install.sh', 'install.ps1']

function ensureDir(target) {
  fs.mkdirSync(target, { recursive: true })
}

function stageOne(name) {
  const src = path.join(REPO_ROOT, 'scripts', name)
  const dest = path.join(STAGE_ROOT, name)
  if (!fs.existsSync(src)) {
    throw new Error(
      `[stage-installer-script] missing ${src}. Run from a full hermes-agent checkout.`
    )
  }
  fs.copyFileSync(src, dest)
  if (name.endsWith('.sh') && process.platform !== 'win32') {
    try {
      fs.chmodSync(dest, 0o755)
    } catch {
      // best-effort; packaged apps invoke via bash explicitly
    }
  }
  console.log(`[stage-installer-script] ${path.relative(REPO_ROOT, src)} -> ${path.relative(APP_ROOT, dest)}`)
}

function main() {
  fs.rmSync(STAGE_ROOT, { recursive: true, force: true })
  ensureDir(STAGE_ROOT)
  for (const name of INSTALLER_SCRIPTS) {
    stageOne(name)
  }
}

main()
