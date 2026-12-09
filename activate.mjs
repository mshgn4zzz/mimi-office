import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { codexCommand } from './codex-command.mjs'

if (!process.argv.includes('--trust-office-hooks')) {
  process.stderr.write('Проверь хуки офиса. Для подтверждения запусти node activate.mjs --trust-office-hooks\n')
  process.exit(1)
}

const codexHome = resolve(process.env.CODEX_HOME ?? join(homedir(), '.codex'))
const config = realpathSync(join(codexHome, 'config.toml'))
const bundled = join(dirname(fileURLToPath(import.meta.url)), 'mimi-office')
const hookFile = 'hooks/hooks.json'
const pluginId = 'mimi-office@mimi-local'
const commandFiles = [hookFile, '.codex-plugin/plugin.json', 'server/hook.mjs', 'server/office.mjs', 'server/staff.mjs', 'server/mcp.mjs', 'server/visuals.mjs', 'server/rollout.mjs', 'server/workspace.mjs']
const declaration = JSON.parse(readFileSync(join(bundled, hookFile), 'utf8')).hooks
const expected = new Map(Object.entries(declaration).map(([event, [group]]) => [event[0].toLowerCase() + event.slice(1), group]))
const [command, args] = codexCommand(['app-server'])
const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] })
const pending = new Map()
let nextId = 0

function send(message) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
}

function request(method, params) {
  const id = ++nextId
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('Codex не ответил на ' + method)) }, 10000)
    pending.set(id, { resolve, reject, timer })
    send({ id, method, params })
  })
}

function connectionClosed(error) {
  for (const call of pending.values()) {
    clearTimeout(call.timer)
    call.reject(error)
  }
  pending.clear()
}

child.on('error', connectionClosed)
child.stdin.on('error', connectionClosed)
child.on('exit', () => connectionClosed(new Error('Codex App Server завершился.')))
createInterface({ input: child.stdout }).on('line', line => {
  let response
  try { response = JSON.parse(line) } catch { return }
  const call = pending.get(response.id)
  if (!call) return
  clearTimeout(call.timer)
  pending.delete(response.id)
  if (response.error) call.reject(new Error(response.error.message))
  else call.resolve(response.result)
})

async function officeHooks() {
  const data = await request('hooks/list', { cwds: [process.cwd()] })
  return data.data.flatMap(entry => entry.hooks).filter(hook => hook.pluginId === pluginId)
}

try {
  await request('initialize', { clientInfo: { name: 'mimi-office-setup', version: '1.0' }, capabilities: { experimentalApi: true } })
  send({ method: 'initialized' })
  const hooks = await officeHooks()
  assert.equal(hooks.length, expected.size, 'Офис должен быть установлен через install.mjs.')
  assert.equal(new Set(hooks.map(hook => hook.eventName)).size, expected.size, 'Неверный список событий офиса.')
  const installed = dirname(dirname(realpathSync(hooks[0].sourcePath)))
  for (const file of commandFiles) {
    assert.ok(readFileSync(join(installed, file)).equals(readFileSync(join(bundled, file))), 'Отличается файл офиса ' + file)
  }
  for (const hook of hooks) {
    const group = expected.get(hook.eventName)
    assert.ok(group, 'Неизвестный хук ' + hook.eventName)
    const handler = group.hooks[0]
    assert.equal(realpathSync(hook.sourcePath), realpathSync(join(installed, hookFile)))
    assert.equal(hook.command, (process.platform === 'win32' && handler.commandWindows) || handler.command)
    assert.equal(hook.matcher ?? null, group.matcher ?? null)
    assert.equal(hook.handlerType, 'command')
    assert.equal(hook.isManaged, false)
    assert.equal(hook.enabled, true, 'Хук отключён в настройках Codex.')
    assert.ok(typeof hook.currentHash === 'string' && hook.currentHash.length > 0)
  }

  const entries = Object.fromEntries(hooks.filter(hook => hook.trustStatus !== 'trusted')
    .map(hook => [hook.key, { trusted_hash: hook.currentHash }]))
  if (Object.keys(entries).length) {
    const saved = await request('config/batchWrite', {
      edits: [{ keyPath: 'hooks.state', value: entries, mergeStrategy: 'upsert' }],
      reloadUserConfig: true,
    })
    assert.equal(realpathSync(saved.filePath), config)
  }
  const after = await officeHooks()
  assert.equal(after.filter(hook => hook.enabled && hook.trustStatus === 'trusted').length, expected.size)
  console.log('Хуки Офиса Мими включены и разрешены (' + expected.size + ').')
} finally {
  child.stdin.end()
  child.kill()
}
