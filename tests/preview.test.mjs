import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)

test('redirects an old preview address to the current visual while preserving the chosen chat', async () => {
  const state = await mkdtemp(join(tmpdir(), 'mimi-preview-'))
  const codexHome = join(state, 'codex')
  const plugin = new URL('../mimi-office/', import.meta.url)
  const { version } = JSON.parse(await readFile(new URL('.codex-plugin/plugin.json', plugin), 'utf8'))
  const child = spawn(process.execPath, [fileURLToPath(new URL('server/mcp.mjs', plugin)), '--preview'], {
    env: { ...process.env, CODEX_HOME: codexHome, MIMI_OFFICE_STATE: state, MIMI_OFFICE_PREVIEW_PORT: '0', MIMI_OFFICE_PREVIEW_ALIAS_PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const closed = once(child, 'close')
  const output = createInterface({ input: child.stdout })
  try {
    const addresses = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Preview did not expose a legacy redirect.')), 1700)
      const lines = []
      output.on('line', line => {
        lines.push(line)
        if (lines.length !== 2) return
        clearTimeout(timer)
        resolve(lines)
      })
    })
    const [main, alias] = addresses.map(line => line.match(/http:\/\/127\.0\.0\.1:[0-9]+\//)?.[0])
    assert.ok(main && alias && main !== alias)
    const legacy = alias + '?session=chat-orig&demo'
    const response = await fetch(legacy, { redirect: 'manual' })
    assert.equal(response.status, 307)
    assert.equal(response.headers.get('location'), main + '?session=chat-orig&demo')
    const page = await fetch(legacy)
    assert.match(await page.text(), /idle:'Готова к работе'/)
    const snapshot = await (await fetch(main + 'snapshot?session=chat-orig')).json()
    assert.equal(snapshot.session, 'chat-orig')
    assert.equal(snapshot.uiVersion, version)
    const secondLaunch = await exec(process.execPath, [fileURLToPath(new URL('server/mcp.mjs', plugin)), '--preview'], {
      env: { ...process.env, CODEX_HOME: codexHome, MIMI_OFFICE_STATE: state, MIMI_OFFICE_PREVIEW_PORT: new URL(main).port },
      timeout: 3500,
    })
    assert.equal(secondLaunch.stdout.trim(), main)

    await mkdir(join(codexHome, 'mimi-office'), { recursive: true })
    await writeFile(join(codexHome, 'mimi-office', 'visuals.json'), JSON.stringify({
      version: '90.0.0', html: '<!doctype html><title>Office update marker</title>',
    }))
    const updated = await (await fetch(main + 'snapshot?session=chat-orig')).json()
    assert.equal(updated.uiVersion, '90.0.0')
    assert.equal(updated.session, 'chat-orig')
    assert.equal(await (await fetch(main + 'visual-version')).text(), '90.0.0')
    const throughAlias = await fetch(legacy)
    assert.match(await throughAlias.text(), /Office update marker/)
  } finally {
    output.close()
    child.kill()
    await closed
    await rm(state, { recursive: true, force: true })
  }
})
