const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const {
  hasBundledAgentPayload,
  isAgentTreeComplete,
  seedBundledAgent
} = require('./bundled-agent.cjs')

function mkTmpHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-bundled-agent-test-'))
}

function writeMinimalAgentTree(agentRoot) {
  fs.mkdirSync(path.join(agentRoot, 'hermes_cli'), { recursive: true })
  fs.writeFileSync(path.join(agentRoot, 'hermes_cli', 'main.py'), '# stub\n')
  const pythonRel =
    process.platform === 'win32'
      ? path.join('venv', 'Scripts', 'python.exe')
      : path.join('venv', 'bin', 'python')
  const pythonPath = path.join(agentRoot, pythonRel)
  fs.mkdirSync(path.dirname(pythonPath), { recursive: true })
  fs.writeFileSync(pythonPath, '#!/bin/sh\necho python\n')
  if (process.platform !== 'win32') {
    fs.chmodSync(pythonPath, 0o755)
  }
}

test('isAgentTreeComplete requires source and venv python', () => {
  const home = mkTmpHome()
  try {
    assert.equal(isAgentTreeComplete(home), false)
    writeMinimalAgentTree(home)
    assert.equal(isAgentTreeComplete(home), true)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('hasBundledAgentPayload detects a valid bundled payload layout', () => {
  const root = mkTmpHome()
  try {
    const payloadRoot = path.join(root, 'bundled-agent')
    const sourceHome = path.join(payloadRoot, 'hermes-home')
    const sourceAgent = path.join(sourceHome, 'hermes-agent')
    fs.mkdirSync(sourceAgent, { recursive: true })
    writeMinimalAgentTree(sourceAgent)
    fs.writeFileSync(
      path.join(payloadRoot, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        commit: 'c'.repeat(40),
        branch: 'main',
        platform: process.platform,
        arch: process.arch,
        builtAt: new Date().toISOString()
      }) + '\n'
    )

    assert.equal(hasBundledAgentPayload({ resourcesPath: root, appRoot: null }), true)
    assert.equal(hasBundledAgentPayload({ resourcesPath: null, appRoot: null }), false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('seedBundledAgent copies payload into HERMES_HOME without network', async () => {
  const root = mkTmpHome()
  try {
    const payloadRoot = path.join(root, 'resources', 'bundled-agent')
    const sourceHome = path.join(payloadRoot, 'hermes-home')
    const sourceAgent = path.join(sourceHome, 'hermes-agent')
    fs.mkdirSync(sourceAgent, { recursive: true })
    writeMinimalAgentTree(sourceAgent)
    fs.mkdirSync(path.join(sourceHome, 'bin'), { recursive: true })
    fs.writeFileSync(path.join(sourceHome, 'bin', 'uv'), '#!/bin/sh\necho uv\n')
    fs.writeFileSync(
      path.join(payloadRoot, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        commit: 'd'.repeat(40),
        branch: 'main',
        platform: process.platform,
        arch: process.arch,
        builtAt: new Date().toISOString()
      }) + '\n'
    )

    const hermesHome = path.join(root, 'target-home')
    const activeRoot = path.join(hermesHome, 'hermes-agent')
    const events = []

    const result = await seedBundledAgent({
      resourcesPath: path.join(root, 'resources'),
      appRoot: null,
      hermesHome,
      activeRoot,
      emit: ev => events.push(ev),
      installStamp: { commit: 'd'.repeat(40), branch: 'main' }
    })

    assert.equal(result.ok, true)
    assert.equal(isAgentTreeComplete(activeRoot), true)
    assert.equal(fs.existsSync(path.join(hermesHome, 'bin', 'uv')), true)
    assert.ok(events.some(ev => ev.type === 'stage' && ev.name === 'bundled-agent' && ev.state === 'succeeded'))
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
