import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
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
const factoryHashes = JSON.parse(readFileSync(join(roles, 'original-hashes.json'), 'utf8'))
const teamWorkflow = readFileSync(join(roleSkills, 'team-workflow.md'), 'utf8').trim()

function installProfile(target, profile, mode = 0o666) {
  const entry = basename(target)
  if (!existsSync(target)) {
    try {
      writeFileSync(target, profile, { flag: 'wx', mode })
      return
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  const stat = lstatSync(target)
  if (!stat.isFile()) {
    console.log('Существующий профиль сохранён: ' + entry)
    return
  }
  const current = readFileSync(target)
  if (current.equals(Buffer.from(profile))) return
  const hash = createHash('sha256').update(current).digest('hex')
  if (!factoryHashes[entry]?.includes(hash)) {
    console.log('Существующий профиль сохранён: ' + entry)
    return
  }
  const staged = join(dirname(target), '.' + entry + '.' + randomUUID())
  writeFileSync(staged, profile, { flag: 'wx', mode: stat.mode & 0o777 })
  try {
    if (readFileSync(target).equals(current)) renameSync(staged, target)
    else console.log('Существующий профиль сохранён: ' + entry)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    console.log('Профиль изменился во время установки: ' + entry)
  } finally { rmSync(staged, { force: true }) }
}

mkdirSync(localAgents, { recursive: true })
for (const entry of readdirSync(roles).filter(name => name.endsWith('.toml'))) {
  const template = readFileSync(join(roles, entry), 'utf8')
  const skillDir = join(roleSkills, entry.slice(0, -5))
  const skill = readFileSync(join(skillDir, 'SKILL.md'), 'utf8')
  const body = skill.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
  const marker = '{{OFFICE_ROLE_SKILL}}'
  if (!template.includes(marker) || !body) throw new Error('В профиле отсутствует инструкция: ' + entry)
  const guides = readdirSync(skillDir, { withFileTypes: true })
    .filter(file => file.isFile() && file.name !== 'SKILL.md' && file.name.endsWith('.md'))
    .map(file => file.name).sort()
    .map(name => readFileSync(join(skillDir, name), 'utf8').trim())
  const instructions = [body, ...guides, teamWorkflow].join('\n\n')
  const profile = template.replace(marker, () => JSON.stringify(instructions).slice(1, -1))
  installProfile(join(localAgents, entry), profile)
}
const leader = 'mimi-office.config.toml'
installProfile(join(home, leader), readFileSync(join(root, leader), 'utf8'), 0o600)
publishPanel(home)
