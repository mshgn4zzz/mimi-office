import { randomUUID } from 'node:crypto'
import { linkSync, lstatSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureOfficeSession, officeChatTitle } from './office.mjs'

const sessionName = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/
const windowsDevice = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const invalidNameCharacters = /[<>:"/\\|?*\p{Cc}\p{Cf}]/gu
const marker = '.mimi-session'
const templates = new URL('../workspace/', import.meta.url)

function ensureDirectory(path) {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  if (!lstatSync(path).isDirectory()) throw new Error('Путь рабочего каталога должен быть обычной папкой.')
}

function entry(path) {
  return lstatSync(path, { throwIfNoEntry: false })
}

function readRegular(path) {
  const stat = entry(path)
  if (!stat) return undefined
  if (!stat.isFile()) throw new Error('Служебная привязка рабочей папки должна быть обычным файлом.')
  return readFileSync(path, 'utf8')
}

function folderName(title) {
  if (typeof title !== 'string') return ''
  const cleaned = title.normalize('NFC').replace(invalidNameCharacters, ' ').replace(/\s+/gu, ' ').replace(/^[. ]+|[. ]+$/gu, '')
  const name = [...cleaned].slice(0, 55).join('').replace(/[. ]+$/u, '')
  return windowsDevice.test(name) || uuid.test(name) ? '' : name
}

function boundDirectory(root, reference, session) {
  const name = readRegular(reference)
  if (name === undefined) return undefined
  if (!name || name !== basename(name) || name.startsWith('.') || !entry(join(root, name))?.isDirectory() ||
      readRegular(join(root, name, marker)) !== session) {
    throw new Error('Именованная папка этого чата перемещена или изменена.')
  }
  return join(root, name)
}

function namedDirectory(root, session, title) {
  const bindings = join(root, '.mimi-office')
  ensureDirectory(bindings)
  const reference = join(bindings, session)
  const existing = boundDirectory(root, reference, session)
  if (existing) return existing

  const legacy = join(root, session)
  const legacyEntry = entry(legacy)
  if (legacyEntry && !legacyEntry.isDirectory()) throw new Error('Путь рабочего каталога должен быть обычной папкой.')
  if (legacyEntry && readRegular(join(legacy, marker)) === undefined) return legacy

  const base = folderName(title) || folderName(officeChatTitle(session)) || 'Задача офиса'
  const prefix = base === session ? 'Проект ' + base : base
  let name
  let directory
  for (let number = 1; ; number++) {
    name = number === 1 ? prefix : prefix + ' (' + number + ')'
    directory = join(root, name)
    try {
      mkdirSync(directory, { mode: 0o700 })
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }

  const staged = join(bindings, '.' + randomUUID())
  const owner = join(directory, marker)
  try {
    writeFileSync(owner, session, { flag: 'wx', mode: 0o600 })
    writeFileSync(staged, name, { flag: 'wx', mode: 0o600 })
    // The exclusive link publishes a complete binding even if two processes start the same chat.
    linkSync(staged, reference)
    return directory
  } catch (error) {
    if (entry(owner)) unlinkSync(owner)
    rmdirSync(directory)
    if (error.code !== 'EEXIST') throw error
    const winner = boundDirectory(root, reference, session)
    if (!winner) throw error
    return winner
  } finally {
    if (entry(staged)) unlinkSync(staged)
  }
}

function seed(path, template) {
  try {
    writeFileSync(path, readFileSync(new URL(template, templates)), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    if (!lstatSync(path).isFile()) throw new Error('Рабочий документ должен быть обычным файлом: ' + template)
  }
}

export function prepareWorkspace(session, title) {
  if (typeof session !== 'string' || !sessionName.test(session) || windowsDevice.test(session)) {
    throw new Error('Передай точный ID текущего чата Codex.')
  }
  const root = resolve(process.env.MIMI_OFFICE_WORKSPACE || join(homedir(), 'AIWORK'))
  ensureDirectory(root)
  const directory = namedDirectory(root, session, title)
  const specification = join(directory, 'SPEC.md')
  const plan = join(directory, 'PLAN.md')
  const progress = join(directory, 'PROGRESS.md')
  const instructions = join(directory, 'AGENTS.md')
  seed(specification, 'SPEC.md')
  seed(plan, 'PLAN.md')
  seed(progress, 'PROGRESS.md')
  seed(instructions, 'AGENTS.md')
  ensureOfficeSession(session)
  return { session, directory, specification, plan, progress, instructions }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const session = process.argv[2] ?? (process.env.CODEX_THREAD_ID || process.env.CODEX_SESSION_ID)
    console.log(JSON.stringify(prepareWorkspace(session, process.argv[3])))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
