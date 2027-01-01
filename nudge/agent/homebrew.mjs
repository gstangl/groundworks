#!/usr/bin/env node
// Installer for the staged Groundworks payload. Preserve the existing
// unpacked extension path, native host registration and shared store.
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { bridgeIdentity, compatibleIdentity, ensureBridge } from '../bridge/lifecycle.mjs'
import { acquireStoreLease } from '../bridge/lease.mjs'
import { resolveStoreDir } from './runtime.mjs'
import { syncT3SandboxService, t3SandboxPlistPath } from './t3-connection.mjs'

const ENTRY = fs.realpathSync(fileURLToPath(import.meta.url))
const PACKAGE = path.resolve(path.dirname(ENTRY), '..')
const LIVE = path.join(os.homedir(), '.local/share/groundworks-nudge')
const LAUNCHER = path.join(os.homedir(), '.local/bin/groundworks-nudge')
const SETUP_STATE = path.join(os.homedir(), '.local/state/groundworks-nudge/setup')
const SETTINGS = path.join(SETUP_STATE, 'installation.json')
const BRIDGE = path.join(LIVE, 'bridge/bridge.mjs')
const PATH_ENV = { ...process.env, PATH: path.dirname(process.execPath) + path.delimiter + (process.env.PATH || '') }
const PORT = Number(process.env.NUDGE_PORT || 4700)
const cli = root => path.join(root, 'agent/groundworks-nudge.mjs')
const version = root => JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8')).version_name
const die = message => { console.error(message); process.exit(1) }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// The package's own inventory: everything setup may write, replace or remove.
function inventory(root) {
  if (fs.lstatSync(root).isSymbolicLink() || JSON.parse(fs.readFileSync(path.join(root, 'RUNTIME.json'), 'utf8')).kind !== 'groundworks-nudge-portable-runtime') throw new Error('not a Groundworks Nudge package')
  const files = fs.readFileSync(path.join(root, 'RUNTIME-SHA256'), 'utf8').trim().split('\n').map(line => line.slice(66))
  if (files.some(file => !file || path.isAbsolute(file) || file.split('/').includes('..'))) throw new Error('unsafe package inventory')
  // Last, so an interrupted upgrade still knows the previous version's files.
  return [...files, 'RUNTIME-SHA256']
}

// Read the whole package before anything is written. Its hashes are not compared:
// Homebrew checked the archive and then pointed the scripts' first line at its Node.
function readPackage() {
  const files = new Map()
  for (const file of inventory(PACKAGE)) {
    // Homebrew moves top-level files such as LICENSE out of the package folder.
    const from = [path.join(PACKAGE, file), path.join(PACKAGE, '..', file)].find(candidate => fs.existsSync(candidate))
    if (!from) throw new Error(`The installed package is incomplete (${file}). Run: groundworks nudge setup`)
    files.set(file, { bytes: fs.readFileSync(from), mode: fs.statSync(from).mode & 0o111 ? 0o755 : 0o644 })
  }
  return files
}

function snapshot(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return null
  if (stat.isSymbolicLink() && file === LAUNCHER) return { link: fs.readlinkSync(file) }
  if (!stat.isFile()) throw new Error(`Expected a regular file: ${file}`)
  return { bytes: fs.readFileSync(file), mode: stat.mode & 0o777 }
}

function replace(file, value) {
  if (!value) {
    fs.rmSync(file, { force: true })
    return
  }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.nudge-${randomUUID()}`
  try {
    if (value.link) fs.symlinkSync(value.link, temporary)
    else fs.writeFileSync(temporary, value.bytes, { mode: value.mode, flag: 'wx' })
    fs.renameSync(temporary, file)
  } finally { fs.rmSync(temporary, { force: true }) }
}

function installationFiles(runtime) {
  const home = os.homedir()
  const files = [LAUNCHER, SETTINGS, path.join(LIVE, 'bridge/native-host-wrapper.sh'),
    ...(process.platform === 'darwin' ? [t3SandboxPlistPath(home)] : [])]
  for (const [prefix, browsers] of process.platform === 'darwin'
    ? [['Library/Application Support', ['Google/Chrome', 'Chromium']]]
    : [['.config', ['google-chrome', 'chromium']]]) {
    for (const browser of browsers) files.push(path.join(home, prefix, browser, 'NativeMessagingHosts/dev.groundworks.nudge.json'))
  }
  for (const [name, skillHome, config] of [
    ['claude-code', '.claude/skills', '.claude/settings.json'],
    ['codex', '.agents/skills', '.codex/hooks.json'],
    ['grok', '.grok/skills', null],
  ]) {
    if (runtime !== 'all' && runtime !== name) continue
    for (const skill of ['groundworks-nudge', 'nudge']) files.push(path.join(home, skillHome, skill, 'SKILL.md'))
    if (config) {
      files.push(path.join(home, config))
      for (const hook of ['nudge-context.mjs', 'runtime.mjs', 'nudge-session-start.sh']) {
        files.push(path.join(home, path.dirname(config), 'hooks', hook))
      }
    }
  }
  return files
}

const script = (file, args, env = {}) => {
  try {
    return execFileSync('bash', [path.join(LIVE, file), ...args], { env: { ...PATH_ENV, ...env }, stdio: 'pipe', encoding: 'utf8' })
  } catch (error) {
    throw new Error(`${file} failed: ${String(error.stderr || error.message).trim()}`)
  }
}

function nativeNode() {
  for (const dir of (process.env.PATH || '').split(path.delimiter).filter(path.isAbsolute)) {
    const node = path.join(dir, 'node')
    if (fs.existsSync(node) && fs.realpathSync(node) === fs.realpathSync(process.execPath)) return node
  }
  return process.execPath
}

function listener() {
  let evidence
  try { evidence = execFileSync('lsof', ['-tnP', `-iTCP:${PORT}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).trim() }
  catch (error) { if (error.status === 1 && !error.stderr?.length) return null; throw error }
  if (!/^\d+$/.test(evidence)) throw new Error(`Multiple or unidentified listeners on port ${PORT}`)
  const pid = Number(evidence)
  const command = execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).trim()
  return { pid, command }
}

async function stop(known) {
  const current = listener()
  if (!current) return
  if (current.pid !== known.pid || current.command !== known.command) throw new Error(`Listener on port ${PORT} changed during setup`)
  process.kill(known.pid)
  for (let i = 0; i < 30; i++) {
    await sleep(100)
    if (listener()?.pid !== known.pid) return
  }
  throw new Error(`Bridge process ${known.pid} did not release port ${PORT} after shutdown`)
}

async function setup(runtime = 'all') {
  if (!['all', 'claude-code', 'codex'].includes(runtime)) throw new Error('usage: groundworks nudge setup [all|claude-code|codex]')
  const lease = acquireStoreLease(SETUP_STATE)
  try {
    const before = fs.existsSync(LIVE) ? inventory(LIVE) : []
    const files = readPackage()
    const previous = new Map([...new Set([...before, ...files.keys()])].map(file => {
      const absolute = path.join(LIVE, file)
      let parent = path.dirname(absolute)
      while (parent !== LIVE) {
        if (fs.lstatSync(parent, { throwIfNoEntry: false })?.isSymbolicLink())
          throw new Error(`Refusing a symlink inside the managed runtime: ${parent}`)
        parent = path.dirname(parent)
      }
      return [file, snapshot(absolute)]
    }))
    const changed = [...previous].filter(([file, old]) => {
      const next = files.get(file)
      return next ? !old?.bytes?.equals(next.bytes) || old.mode !== next.mode : !!old
    }).map(([file]) => file)
    const registration = new Map(installationFiles(runtime).map(file => [file, snapshot(file)]))
    if (registration.get(LAUNCHER)?.bytes) throw new Error(`The compatibility command is not a symlink: ${LAUNCHER}`)
    const store = resolveStoreDir()
    const running = listener()
    let oldBridge, restart = false
    const metadata = JSON.parse(files.get('RUNTIME.json').bytes)
    if (running) {
      const identity = await bridgeIdentity({ port: PORT }).catch(() => null)
      if (!compatibleIdentity(identity, { store })) throw new Error(`Incompatible listener on port ${PORT}; existing installation was left intact`)
      oldBridge = running.command.slice(running.command.indexOf(' ') + 1)
      if (!path.isAbsolute(oldBridge) || !oldBridge.endsWith('/bridge/bridge.mjs'))
        throw new Error(`Cannot identify the Nudge process on port ${PORT}`)
      restart = oldBridge !== BRIDGE || identity.version !== metadata.bridgeVersion ||
        changed.some(file => file.startsWith('bridge/') || /^agent\/(runtime|preview-hosts|t3-[\w-]+)\.mjs$/.test(file))
    }
    const updated = []
    let registrationStarted = false, started = false, cutover = false, output = []
    try {
      for (const file of changed) {
        replace(path.join(LIVE, file), files.get(file))
        updated.push(file)
      }
      // A connected browser can invoke its native host as soon as the old
      // socket closes. Publish the entire new entry point before opening that
      // window so every managed launcher starts the same candidate.
      if (restart) {
        cutover = true
        await stop(running)
      }
      const result = await ensureBridge({ port: PORT, store, bridge: BRIDGE })
      started = result.state === 'started'
      if (result.identity.version !== metadata.bridgeVersion || !listener()?.command.endsWith(` ${BRIDGE}`))
        throw new Error(`Unexpected Nudge Bridge source or version on port ${PORT}`)
      registrationStarted = true
      output = [
        script('agent/setup-agent.sh', [runtime], { NUDGE_LAUNCHER_TARGET: path.join(LIVE, 'agent/launch.sh') }),
        script('bridge/install-native-host.sh', [], { NUDGE_NODE_BIN: nativeNode() }),
      ]
      const sandboxRestart = changed.some(file => file.startsWith('lib/') || file.startsWith('bridge/') ||
        file.startsWith('extension/t3-picker.') || /^agent\/(runtime|preview-hosts|t3-[\w-]+)\.mjs$/.test(file))
      syncT3SandboxService({ home: os.homedir(), store, live: LIVE, nodeBin: nativeNode(), restart: sandboxRestart })
      const settings = { runtime, fingerprint: process.env.GROUNDWORKS_NUDGE_FINGERPRINT ?? null,
        groundworksVersion: process.env.GROUNDWORKS_NUDGE_PACKAGE_VERSION ?? null,
        source: process.env.GROUNDWORKS_NUDGE_SOURCE ?? null }
      const bytes = Buffer.from(JSON.stringify(settings) + '\n')
      if (!registration.get(SETTINGS)?.bytes?.equals(bytes)) replace(SETTINGS, { bytes, mode: 0o600 })
    } catch (error) {
      // Restore the entry point before stopping the failed candidate, for the
      // same native-host race in the other direction.
      for (const file of updated.reverse()) replace(path.join(LIVE, file), previous.get(file))
      if (registrationStarted) {
        for (const [file, value] of registration) replace(file, value)
      }
      if (started || cutover) {
        const current = listener()
        if (current && current.pid !== running?.pid && current.command.endsWith(` ${BRIDGE}`)) {
          const identity = await bridgeIdentity({ port: PORT }).catch(() => null)
          if (compatibleIdentity(identity, { store }) && identity.version === metadata.bridgeVersion) await stop(current)
        }
      }
      if (cutover && fs.existsSync(oldBridge)) await ensureBridge({ port: PORT, store, bridge: oldBridge })
      // Preserve an unrecognised pre-existing directory; remove only our empty
      // payload directories after an unsuccessful first setup.
      if (!before.length) {
        for (const relative of [...new Set([...files.keys()].flatMap(file => {
          const dirs = []
          for (let dir = path.dirname(file); dir !== '.'; dir = path.dirname(dir)) dirs.push(dir)
          return dirs
        }))].sort((a, b) => b.length - a.length)) {
          try { fs.rmdirSync(path.join(LIVE, relative)) } catch (failure) { if (!['ENOENT', 'ENOTEMPTY'].includes(failure.code)) throw failure }
        }
        try { fs.rmdirSync(LIVE) } catch (failure) { if (!['ENOENT', 'ENOTEMPTY'].includes(failure.code)) throw failure }
      }
      throw error
    }
    const extension = path.join(LIVE, 'extension')
    if (process.env.GROUNDWORKS_NUDGE_QUIET !== '1') {
      for (const result of output) console.log(result.trim())
      console.log(`Groundworks Nudge ${version(LIVE)} is set up in ${LIVE}`)
      console.log(`  Chrome: load unpacked from ${extension}, or reload the existing card at that path.`)
      console.log('  Keep existing drafts before reloading. Existing watchers keep their current session.')
    } else if (changed.some(file => file.startsWith('extension/'))) {
      console.error('Nudge upgraded. Save active drafts, then reload the managed Chrome extension and its tabs.')
    }
  } finally { lease.release() }
}

const [command = 'help', ...args] = process.argv.slice(2)
if (command === '--version') console.log(version(PACKAGE))
else if (command === 'setup') {
  try { await setup(...args) }
  catch (error) { die(`Groundworks Nudge setup: ${error.message}`) }
}
else {
  const ready = fs.existsSync(cli(LIVE))
  const help = ['help', '--help', '-h'].includes(command)
  if (help) console.log('groundworks nudge setup [all|claude-code|codex]\n  Activate the Groundworks runtime. Run it after every install and upgrade.\n')
  else if (!ready) die('Groundworks Nudge is installed, but not set up yet. Run: groundworks nudge setup')
  else if (version(LIVE) !== version(PACKAGE)) console.error(`Groundworks Nudge ${version(PACKAGE)} is installed, ${version(LIVE)} is still active. Run: groundworks nudge setup`)
  await import(pathToFileURL(cli(ready ? LIVE : PACKAGE)))
}
