'use strict'

/**
 * Stage a complete Hermes Agent runtime for offline first-launch bootstrap.
 *
 * When HERMES_DESKTOP_BUNDLE_AGENT=1 (set automatically by dist:* scripts),
 * this script:
 *   1. Copies the repo checkout into a staging HERMES_HOME/hermes-agent tree
 *   2. Runs install.sh / install.ps1 bootstrap stages locally (build-time
 *      network is OK) to create venv, Python deps, node deps, path shims,
 *      and config templates
 *   3. Writes build/bundled-agent/{manifest.json,hermes-home/} for
 *      electron-builder extraResources
 *
 * Skip with HERMES_DESKTOP_SKIP_AGENT_PAYLOAD=1 (fast dev builds).
 */

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const APP_ROOT = path.resolve(__dirname, '..')
const REPO_ROOT = path.resolve(APP_ROOT, '..', '..')
const OUTPUT_ROOT = path.join(APP_ROOT, 'build', 'bundled-agent')
const STAMP_FILE = path.join(APP_ROOT, 'build', 'install-stamp.json')
const MANIFEST_SCHEMA_VERSION = 1

function buildStagesForPlatform(platform = process.platform) {
  if (platform === 'win32') {
    // install.ps1 stage names differ from install.sh. Skip repository because
    // we copy the checkout into the staging tree before running stages.
    return [
      'uv',
      'python',
      'git',
      'node',
      'system-packages',
      'venv',
      'dependencies',
      'node-deps',
      'path',
      'config-templates',
      'platform-sdks'
    ]
  }
  return ['prerequisites', 'venv', 'python-deps', 'node-deps', 'path', 'config']
}

const COPY_SKIP_DIRS = new Set([
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.idea',
  '.cursor',
  '.git',
  'build',
  'release',
  'dist',
  '.agent-payload-work',
  'bundled-agent',
  'bundled-installer',
  'native-deps',
  // Non-runtime repo content. Keeps the offline payload small and avoids
  // Windows MAX_PATH / WiX LGHT0103 failures on deep website i18n paths.
  'website',
  'tests',
  '.github',
  'desktop',
  'bootstrap-installer'
])

function shouldCopyRelative(relPath) {
  const parts = relPath.split(/[/\\]/).filter(Boolean)
  return !parts.some(part => COPY_SKIP_DIRS.has(part))
}

function ensureDir(target) {
  fs.mkdirSync(target, { recursive: true })
}

function readInstallStamp() {
  if (!fs.existsSync(STAMP_FILE)) {
    throw new Error(
      `[stage-agent-payload] missing ${STAMP_FILE}. Run write-build-stamp.cjs first.`
    )
  }
  return JSON.parse(fs.readFileSync(STAMP_FILE, 'utf8'))
}

function installScriptPath() {
  return path.join(
    REPO_ROOT,
    'scripts',
    process.platform === 'win32' ? 'install.ps1' : 'install.sh'
  )
}

function venvPythonRelative() {
  return process.platform === 'win32'
    ? path.join('venv', 'Scripts', 'python.exe')
    : path.join('venv', 'bin', 'python')
}

function createWorkRoot() {
  // Must live outside REPO_ROOT — staging under apps/desktop/build/ would be
  // copied into itself when we rsync the checkout (ERR_FS_CP_EINVAL).
  const workRoot = path.join(os.tmpdir(), `agentos-agent-payload-${process.pid}`)
  fs.rmSync(workRoot, { recursive: true, force: true })
  ensureDir(workRoot)
  return workRoot
}

function copyRepoToAgentDir(destAgentDir, workRoot) {
  ensureDir(destAgentDir)
  const workRootResolved = path.resolve(workRoot)
  const entries = fs.readdirSync(REPO_ROOT, { withFileTypes: true })
  for (const entry of entries) {
    const src = path.join(REPO_ROOT, entry.name)
    const rel = entry.name
    if (!shouldCopyRelative(rel)) continue
    const dest = path.join(destAgentDir, rel)
    fs.cpSync(src, dest, {
      recursive: true,
      force: true,
      filter: srcPath => {
        const resolved = path.resolve(srcPath)
        if (resolved === workRootResolved || resolved.startsWith(workRootResolved + path.sep)) {
          return false
        }
        const relToRepo = path.relative(REPO_ROOT, srcPath)
        if (!relToRepo || relToRepo.startsWith('..')) return false
        return shouldCopyRelative(relToRepo)
      }
    })
  }
}

function parseStageJson(stdout) {
  const lines = stdout.split('\n').map(line => line.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (!lines[i].startsWith('{')) continue
    try {
      return JSON.parse(lines[i])
    } catch {
      // keep scanning
    }
  }
  return null
}

function formatStageFailureOutput(result) {
  const chunks = []
  if (result.stdout && result.stdout.trim()) {
    chunks.push(`stdout:\n${result.stdout.trim()}`)
  }
  if (result.stderr && result.stderr.trim()) {
    chunks.push(`stderr:\n${result.stderr.trim()}`)
  }
  return chunks.length ? `\n${chunks.join('\n\n')}` : ''
}

function bootstrapWindowsManagedUv(hermesHome) {
  if (process.platform !== 'win32') return

  const binDir = path.join(hermesHome, 'bin')
  const managedUv = path.join(binDir, 'uv.exe')
  if (fs.existsSync(managedUv)) {
    console.log(`[stage-agent-payload] managed uv already present at ${managedUv}`)
    return
  }

  ensureDir(binDir)

  const where = spawnSync('where.exe', ['uv'], { encoding: 'utf8', shell: true })
  if (where.status === 0) {
    const candidates = where.stdout
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean)
    for (const src of candidates) {
      if (!/\\uv\.exe$/i.test(src) || !fs.existsSync(src)) continue
      fs.copyFileSync(src, managedUv)
      console.log(`[stage-agent-payload] seeded managed uv from ${src}`)
      return
    }
  }

  console.log('[stage-agent-payload] installing managed uv via astral installer...')
  const escapedBinDir = binDir.replace(/'/g, "''")
  const install = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      `$ErrorActionPreference='Stop'; $env:UV_INSTALL_DIR='${escapedBinDir}'; irm https://astral.sh/uv/install.ps1 | iex`
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  )

  if (!fs.existsSync(managedUv)) {
    throw new Error(
      `[stage-agent-payload] failed to bootstrap managed uv at ${managedUv}` +
        formatStageFailureOutput(install)
    )
  }

  console.log(`[stage-agent-payload] installed managed uv at ${managedUv}`)
}

function runInstallStage({ scriptPath, stage, hermesHome, installDir, stamp }) {
  const isWin = process.platform === 'win32'
  let args
  if (isWin) {
    args = [
      '-Stage',
      stage,
      '-NonInteractive',
      '-Json',
      '-SkipSetup',
      '-HermesHome',
      hermesHome,
      '-InstallDir',
      installDir
    ]
    if (stamp.commit) args.push('-Commit', stamp.commit)
    if (stamp.branch) args.push('-Branch', stamp.branch)
  } else {
    args = [
      '--stage',
      stage,
      '--non-interactive',
      '--json',
      '--dir',
      installDir,
      '--hermes-home',
      hermesHome,
      '--skip-setup'
    ]
    if (stamp.branch) args.push('--branch', stamp.branch)
    if (stamp.commit) args.push('--commit', stamp.commit)
  }

  const command = isWin ? 'powershell.exe' : 'bash'
  const commandArgs = isWin
    ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...args]
    : [scriptPath, ...args]

  console.log(`[stage-agent-payload] running stage ${stage}...`)
  const result = spawnSync(command, commandArgs, {
    cwd: REPO_ROOT,
    env: { ...process.env, HERMES_HOME: hermesHome },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  })

  if (result.status !== 0) {
    const json = parseStageJson(result.stdout || '')
    const reason = json?.reason || result.stderr?.trim() || `exit ${result.status}`
    throw new Error(
      `[stage-agent-payload] stage '${stage}' failed: ${reason}${formatStageFailureOutput(result)}`
    )
  }

  const json = parseStageJson(result.stdout || '')
  if (json && json.ok === false && json.skipped !== true) {
    throw new Error(
      `[stage-agent-payload] stage '${stage}' reported failure: ${json.reason || 'unknown'}`
    )
  }
}

function verifyStagedPayload(hermesHome, installDir) {
  const mainPy = path.join(installDir, 'hermes_cli', 'main.py')
  const python = path.join(installDir, venvPythonRelative())
  if (!fs.existsSync(mainPy)) {
    throw new Error(`[stage-agent-payload] missing hermes_cli/main.py at ${mainPy}`)
  }
  if (!fs.existsSync(python)) {
    throw new Error(`[stage-agent-payload] missing venv python at ${python}`)
  }
  console.log(
    `[stage-agent-payload] verified agent payload at ${path.relative(REPO_ROOT, installDir)}`
  )
  if (fs.existsSync(path.join(hermesHome, 'bin'))) {
    console.log(`[stage-agent-payload] staged HERMES_HOME tools under ${path.relative(REPO_ROOT, hermesHome)}`)
  }
}

function writeOutputManifest(stamp, hermesHome) {
  const payload = {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    commit: stamp.commit,
    branch: stamp.branch || null,
    platform: process.platform,
    arch: process.env.npm_config_arch || process.arch,
    builtAt: new Date().toISOString(),
    source: stamp.source || 'local'
  }
  fs.writeFileSync(
    path.join(OUTPUT_ROOT, 'manifest.json'),
    JSON.stringify(payload, null, 2) + '\n',
    'utf8'
  )

  const destHome = path.join(OUTPUT_ROOT, 'hermes-home')
  fs.cpSync(hermesHome, destHome, { recursive: true, force: true })
  console.log(
    `[stage-agent-payload] wrote ${path.relative(APP_ROOT, OUTPUT_ROOT)} ` +
      `(commit ${String(stamp.commit).slice(0, 12)})`
  )
}

function writeSkippedMarker(reason) {
  fs.rmSync(OUTPUT_ROOT, { recursive: true, force: true })
  ensureDir(OUTPUT_ROOT)
  fs.writeFileSync(
    path.join(OUTPUT_ROOT, 'manifest.json'),
    JSON.stringify({
      schemaVersion: MANIFEST_SCHEMA_VERSION,
      bundled: false,
      skipped: true,
      reason,
      builtAt: new Date().toISOString()
    }) + '\n',
    'utf8'
  )
  console.log(`[stage-agent-payload] wrote skip marker (${reason})`)
}

function main() {
  if (process.env.HERMES_DESKTOP_SKIP_AGENT_PAYLOAD === '1') {
    writeSkippedMarker('HERMES_DESKTOP_SKIP_AGENT_PAYLOAD=1')
    return
  }
  if (process.env.HERMES_DESKTOP_BUNDLE_AGENT !== '1') {
    writeSkippedMarker('HERMES_DESKTOP_BUNDLE_AGENT not set')
    return
  }

  const stamp = readInstallStamp()
  const scriptPath = installScriptPath()
  if (!fs.existsSync(scriptPath)) {
    throw new Error(`[stage-agent-payload] missing installer script: ${scriptPath}`)
  }

  const workRoot = createWorkRoot()
  const hermesHome = path.join(workRoot, 'hermes-home')
  const installDir = path.join(hermesHome, 'hermes-agent')

  fs.rmSync(OUTPUT_ROOT, { recursive: true, force: true })
  ensureDir(hermesHome)

  try {
    console.log('[stage-agent-payload] copying source checkout...')
    copyRepoToAgentDir(installDir, workRoot)
    fs.writeFileSync(path.join(installDir, '.install_method'), 'bundled\n', 'utf8')

    bootstrapWindowsManagedUv(hermesHome)

    for (const stage of buildStagesForPlatform()) {
      runInstallStage({ scriptPath, stage, hermesHome, installDir, stamp })
    }

    verifyStagedPayload(hermesHome, installDir)

    ensureDir(OUTPUT_ROOT)
    writeOutputManifest(stamp, hermesHome)
  } finally {
    fs.rmSync(workRoot, { recursive: true, force: true })
  }
}

module.exports = { buildStagesForPlatform, bootstrapWindowsManagedUv, shouldCopyRelative }

if (require.main === module) {
  main()
}
