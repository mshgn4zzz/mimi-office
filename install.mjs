import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { codexCommand } from './codex-command.mjs'
import { publishPanel } from './mimi-office/server/visuals.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const home = resolve(process.env.CODEX_HOME ?? join(homedir(), '.codex'))
mkdirSync(home, { recursive: true })
for (const args of [
  ['plugin', 'marketplace', 'add', root],
  ['plugin', 'add', 'mimi-office@mimi-local'],
]) {
  const [command, parameters] = codexCommand(args)
  const operation = spawnSync(command, parameters, { stdio: 'inherit' })
  if (operation.error) throw operation.error
  if (operation.status !== 0) process.exit(operation.status ?? 1)
}

const localAgents = join(home, 'agents')
const roles = join(root, 'agents')
const roleSkills = join(root, 'mimi-office', 'role-skills')
const legacyHashes = JSON.parse(readFileSync(join(roles, 'original-hashes.json'), 'utf8'))
mkdirSync(localAgents, { recursive: true })
for (const entry of readdirSync(roles).filter(name => name.endsWith('.toml'))) {
  const template = readFileSync(join(roles, entry), 'utf8')
  const skill = readFileSync(join(roleSkills, entry.slice(0, -5), 'SKILL.md'), 'utf8')
  const body = skill.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
  const marker = '{{OFFICE_ROLE_SKILL}}'
  if (!template.includes(marker) || !body) throw new Error('В профиле отсутствует инструкция: ' + entry)
  const profile = template.replace(marker, () => JSON.stringify(body).slice(1, -1))
  const target = join(localAgents, entry)
  if (!existsSync(target)) {
    try {
      writeFileSync(target, profile, { flag: 'wx' })
      continue
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  if (!lstatSync(target).isFile()) {
    console.log('Существующая роль сохранена: ' + entry)
    continue
  }
  const current = readFileSync(target)
  if (current.equals(Buffer.from(profile))) continue
  const hash = createHash('sha256').update(current).digest('hex')
  if (hash !== legacyHashes[entry]) {
    console.log('Существующая роль сохранена: ' + entry)
    continue
  }
  const staged = join(localAgents, '.' + entry + '.' + randomUUID())
  writeFileSync(staged, profile, { flag: 'wx', mode: lstatSync(target).mode & 0o777 })
  try {
    if (readFileSync(target).equals(current)) renameSync(staged, target)
    else console.log('Существующая роль сохранена: ' + entry)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    console.log('Роль изменилась во время установки: ' + entry)
  } finally { rmSync(staged, { force: true }) }
}
publishPanel(home)
