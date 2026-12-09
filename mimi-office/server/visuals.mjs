import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { STAFF_TIERS } from './staff.mjs'

const readBundled = path => readFileSync(new URL(path, import.meta.url), 'utf8')
export const bundledVersion = JSON.parse(readBundled('../.codex-plugin/plugin.json')).version
const releasePath = (home = process.env.CODEX_HOME ?? join(homedir(), '.codex')) =>
  resolve(home, 'mimi-office', 'visuals.json')

let bundled
export function bundledPanel() {
  if (!bundled) {
    const html = readBundled('../assets/panel.html')
      .replace('/*__MIMI_ART__*/null', () => readBundled('../assets/art.json'))
      .replace('/*__MIMI_CALLS__*/null', () => readBundled('../assets/calls.json'))
      .replace('/*__MIMI_WARDROBES__*/', () => readBundled('../assets/wardrobes.js'))
      .replace('/*__MIMI_STAFF__*/null', () => JSON.stringify(STAFF_TIERS))
      .replace('/*__MIMI_VERSION__*/null', () => JSON.stringify(bundledVersion))
    bundled = { version: bundledVersion, html }
  }
  return bundled
}

let cached
export function currentPanel() {
  const file = releasePath()
  try {
    const { ino, mtimeNs, size } = statSync(file, { bigint: true })
    const revision = ino + ':' + mtimeNs + ':' + size
    if (cached?.file === file && cached.revision === revision) return cached.panel
    const panel = JSON.parse(readFileSync(file, 'utf8'))
    if (typeof panel.version === 'string' && /^\d+\.\d+\.\d+$/.test(panel.version) &&
        typeof panel.html === 'string' && panel.html.startsWith('<!doctype html>')) {
      cached = { file, revision, panel: { version: panel.version, html: panel.html } }
      return cached.panel
    }
  } catch {
    // A standalone copy can render before its first installation.
  }
  return bundledPanel()
}

export function publishPanel(home) {
  const file = releasePath(home)
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const staged = file + '.' + randomUUID()
  try {
    writeFileSync(staged, JSON.stringify(bundledPanel()), { flag: 'wx', mode: 0o600 })
    renameSync(staged, file)
  } finally {
    rmSync(staged, { force: true })
  }
}
