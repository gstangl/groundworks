import { accessSync, constants, existsSync, readFileSync, realpathSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { PACKAGE_DIR } from './paths.mjs'
import { runtimeFingerprint, withRuntime } from '../nudge/scripts/package-runtime.mjs'

const read = file => {
  try { return JSON.parse(readFileSync(file, 'utf8')) }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null }
}
const run = (entry, args, additions = {}) => new Promise((resolve, reject) => {
  const env = { ...process.env, ...additions }
  const child = spawn(process.execPath, [entry, ...args], { stdio: 'inherit', env })
  child.once('error', reject)
  child.once('exit', code => resolve(code ?? 1))
})

function nativeHost(home, live) {
  const relative = process.platform === 'darwin'
    ? 'Library/Application Support/Google/Chrome' : '.config/google-chrome'
  const path = join(home, relative, 'NativeMessagingHosts/dev.groundworks.nudge.json')
  try {
    const host = read(path)
    if (!host) return { state: 'missing', path }
    const extension = realpathSync(join(live, 'extension'))
    const id = createHash('sha256').update(extension).digest('hex').slice(0, 32)
      .replace(/[0-9a-f]/g, digit => 'abcdefghijklmnop'[parseInt(digit, 16)])
    const wrapper = join(live, 'bridge/native-host-wrapper.sh')
    accessSync(wrapper, constants.X_OK)
    const registered = host.path === wrapper && host.name === 'dev.groundworks.nudge'
      && host.allowed_origins?.includes(`chrome-extension://${id}/`)
    return { state: registered ? 'registered' : 'different', path, extensionId: id }
  } catch (error) {
    return { state: 'unverified', path, detail: error.message }
  }
}

export async function nudgeCommand(args) {
  const root = join(PACKAGE_DIR, 'nudge')
  const home = homedir()
  const live = join(home, '.local/share/groundworks-nudge')
  const active = join(live, 'agent/groundworks-nudge.mjs')
  const [command, subcommand] = args
  const help = !command || ['help', '-h', '--help'].includes(command)
  if (help) console.log('groundworks nudge setup [all|claude-code|codex]\n  Activate the included Nudge runtime for this user.\n')
  if (help || command === '--version') return run(join(root, 'agent/groundworks-nudge.mjs'), args)

  const settings = read(join(home, '.local/state/groundworks-nudge/setup/installation.json'))
  const bundled = read(join(root, 'extension/manifest.json')).version_name
  const installed = read(join(live, 'extension/manifest.json'))?.version_name ?? null
  const fingerprint = runtimeFingerprint()
  const homebrew = process.env.GROUNDWORKS_INSTALL_SOURCE === 'homebrew'
  const state = !installed ? 'setup_required' : settings?.fingerprint === fingerprint ? 'current' : 'update_available'
  const synchronize = homebrew && state === 'update_available' && settings?.source === 'homebrew'
  const setup = async (target, quiet) => {
    if (Number(process.versions.node.split('.')[0]) < 22) {
      console.error('Nudge setup requires Node 22 or newer.')
      return 1
    }
    const version = read(join(PACKAGE_DIR, 'package.json')).version
    try {
      return await withRuntime(dir => run(join(dir, 'agent/homebrew.mjs'), ['setup', target], {
        GROUNDWORKS_NUDGE_FINGERPRINT: fingerprint,
        GROUNDWORKS_NUDGE_PACKAGE_VERSION: version,
        GROUNDWORKS_NUDGE_SOURCE: homebrew ? 'homebrew' : 'groundworks',
        GROUNDWORKS_NUDGE_QUIET: quiet ? '1' : '',
      }))
    } catch (error) {
      console.error('Groundworks Nudge setup: ' + (error.stderr?.toString().trim() || error.message))
      return 1
    }
  }
  if (command === 'setup') {
    if (args.length > 2) { console.error('Usage: groundworks nudge setup [all|claude-code|codex]'); return 2 }
    return setup(subcommand ?? settings?.runtime ?? 'all', false)
  }
  if (command === 'sync' || command === 'watch' || command === 'ensure-bridge' || (command === 'tailnet' && subcommand === 'start')) {
    if (synchronize) {
      const result = await setup(settings.runtime, true)
      if (result !== 0) console.error('Nudge upgrade deferred. Existing runtime retained. Run groundworks nudge setup to retry.')
      if (command === 'sync') return result
    } else if (command === 'sync') return 0
  }

  const context = {
    state, bundled, installed, groundworksVersion: settings?.groundworksVersion ?? null,
    source: settings?.source ?? null, runtime: settings?.runtime ?? null,
    extension: join(live, 'extension'), safariPreview: join(live, 'safari-preview'),
    nativeHost: nativeHost(home, live),
  }
  if (command === 'status' && (existsSync(active) || args.includes('--check'))) {
    return run(existsSync(active) ? active : join(root, 'agent/groundworks-nudge.mjs'), args, {
      GROUNDWORKS_NUDGE_STATUS: JSON.stringify(context),
    })
  }
  if (!existsSync(active)) {
    console.error('Run groundworks nudge setup first.')
    return 1
  }
  if (command === 'tailnet') return run(join(live, 'lib/tailnet/tailnet-preview.mjs'), args.slice(1))
  return run(active, args, { GROUNDWORKS_NUDGE_SYNCED: '1' })
}
