'use strict'

/**
 * Offline first-launch seeding for packaged desktop builds that ship a
 * prebuilt Hermes Agent payload under resources/bundled-agent/.
 */

const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')

const MANIFEST_SCHEMA_VERSION = 1

function venvPythonRelative() {
  return process.platform === 'win32'
    ? path.join('venv', 'Scripts', 'python.exe')
    : path.join('venv', 'bin', 'python')
}

function resolveBundledAgentRoot({ resourcesPath, appRoot }) {
  const candidates = [
    resourcesPath ? path.join(resourcesPath, 'bundled-agent') : null,
    appRoot ? path.join(appRoot, 'build', 'bundled-agent') : null
  ].filter(Boolean)

  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.R_OK)
      return candidate
    } catch {
      // try next
    }
  }
  return null
}

function readBundledAgentManifest(root) {
  const manifestPath = path.join(root, 'manifest.json')
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    if (!parsed || typeof parsed !== 'object') return null
    if (parsed.schemaVersion !== MANIFEST_SCHEMA_VERSION) return null
    if (parsed.skipped === true || parsed.bundled === false) return null
    if (typeof parsed.commit !== 'string' || parsed.commit.length < 7) return null
    return parsed
  } catch {
    return null
  }
}

function bundledAgentHomeDir(root) {
  return path.join(root, 'hermes-home')
}

function isAgentTreeComplete(agentRoot) {
  if (!agentRoot) return false
  try {
    fs.accessSync(path.join(agentRoot, 'hermes_cli', 'main.py'), fs.constants.R_OK)
    fs.accessSync(path.join(agentRoot, venvPythonRelative()), fs.constants.R_OK)
    return true
  } catch {
    return false
  }
}

function hasBundledAgentPayload({ resourcesPath, appRoot }) {
  const root = resolveBundledAgentRoot({ resourcesPath, appRoot })
  if (!root) return false
  const manifest = readBundledAgentManifest(root)
  if (!manifest) return false
  const sourceHome = bundledAgentHomeDir(root)
  const sourceAgent = path.join(sourceHome, 'hermes-agent')
  return isAgentTreeComplete(sourceAgent)
}

async function copyTree(src, dest, { emit, label }) {
  await fsp.cp(src, dest, {
    recursive: true,
    force: true,
    errorOnExist: false
  })
  emit?.({
    type: 'log',
    line: `[bundled-agent] copied ${label}: ${src} -> ${dest}`
  })
}

async function seedBundledAgent({
  resourcesPath,
  appRoot,
  hermesHome,
  activeRoot,
  emit,
  installStamp
}) {
  const root = resolveBundledAgentRoot({ resourcesPath, appRoot })
  if (!root) {
    return { ok: false, error: 'bundled agent payload not found in app resources' }
  }

  const manifest = readBundledAgentManifest(root)
  if (!manifest) {
    return { ok: false, error: 'bundled agent manifest missing or invalid' }
  }

  const sourceHome = bundledAgentHomeDir(root)
  const sourceAgent = path.join(sourceHome, 'hermes-agent')
  if (!isAgentTreeComplete(sourceAgent)) {
    return { ok: false, error: 'bundled agent payload is incomplete (missing source or venv)' }
  }

  emit?.({
    type: 'log',
    line:
      `[bundled-agent] seeding offline payload ${manifest.commit.slice(0, 12)} ` +
      `(${manifest.platform}/${manifest.arch}) into ${hermesHome}`
  })
  emit?.({ type: 'stage', name: 'bundled-agent', state: 'running' })

  await fsp.mkdir(hermesHome, { recursive: true })

  if (fs.existsSync(activeRoot)) {
    await fsp.rm(activeRoot, { recursive: true, force: true })
  }

  const startedAt = Date.now()

  try {
    const entries = await fsp.readdir(sourceHome, { withFileTypes: true })
    for (const entry of entries) {
      const src = path.join(sourceHome, entry.name)
      const dest = path.join(hermesHome, entry.name)
      if (entry.name === 'hermes-agent') {
        await copyTree(src, dest, { emit, label: 'hermes-agent' })
        continue
      }
      if (entry.isDirectory()) {
        await copyTree(src, dest, { emit, label: entry.name })
      } else {
        await fsp.mkdir(path.dirname(dest), { recursive: true })
        await fsp.copyFile(src, dest)
      }
    }

    if (!isAgentTreeComplete(activeRoot)) {
      throw new Error(`seeded install failed verification at ${activeRoot}`)
    }

    const durationMs = Date.now() - startedAt
    emit?.({
      type: 'stage',
      name: 'bundled-agent',
      state: 'succeeded',
      durationMs,
      json: {
        ok: true,
        source: 'bundled-agent',
        commit: manifest.commit,
        branch: manifest.branch || installStamp?.branch || null
      }
    })

    return {
      ok: true,
      manifest,
      pinnedCommit: manifest.commit,
      pinnedBranch: manifest.branch || installStamp?.branch || null
    }
  } catch (err) {
    const durationMs = Date.now() - startedAt
    emit?.({
      type: 'stage',
      name: 'bundled-agent',
      state: 'failed',
      durationMs,
      error: err.message || String(err)
    })
    return { ok: false, error: err.message || String(err) }
  }
}

module.exports = {
  MANIFEST_SCHEMA_VERSION,
  resolveBundledAgentRoot,
  readBundledAgentManifest,
  hasBundledAgentPayload,
  isAgentTreeComplete,
  seedBundledAgent
}
