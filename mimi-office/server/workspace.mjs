import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureOfficeSession } from './office.mjs'

const sessionName = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/
const windowsDevice = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const templates = new URL('../workspace/', import.meta.url)

function ensureDirectory(path) {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  if (!lstatSync(path).isDirectory()) throw new Error('Путь рабочего каталога должен быть обычной папкой.')
}

function seed(path, template) {
  try {
    writeFileSync(path, readFileSync(new URL(template, templates)), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    if (!lstatSync(path).isFile()) throw new Error('Рабочий документ должен быть обычным файлом: ' + template)
  }
}

export function prepareWorkspace(session) {
  if (typeof session !== 'string' || !sessionName.test(session) || windowsDevice.test(session)) {
    throw new Error('Передай точный ID текущего чата Codex.')
  }
  const root = resolve(process.env.MIMI_OFFICE_WORKSPACE || join(homedir(), 'AIWORK'))
  const directory = join(root, session)
  const specification = join(directory, 'SPEC.md')
  const plan = join(directory, 'PLAN.md')
  const progress = join(directory, 'PROGRESS.md')
  const instructions = join(directory, 'AGENTS.md')
  ensureDirectory(root)
  ensureDirectory(directory)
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
    console.log(JSON.stringify(prepareWorkspace(session)))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
