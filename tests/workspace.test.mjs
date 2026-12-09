import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

test('prepares separate workspaces, backfills missing workflow files and keeps edits', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'mimi-workspace-'))
  const workspace = join(scratch, 'AIWORK')
  const server = fileURLToPath(new URL('../mimi-office/server/mcp.mjs', import.meta.url))
  const call = (name, args) => {
    const request = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
    const result = spawnSync(process.execPath, [server], {
      input: JSON.stringify(request) + '\n', encoding: 'utf8',
      env: { ...process.env, CODEX_HOME: join(scratch, 'codex'), MIMI_OFFICE_STATE: join(scratch, 'state'),
        MIMI_OFFICE_WORKSPACE: workspace, MIMI_OFFICE_PREVIEW_PORT: '42587' },
    })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout).result
  }
  try {
    const opened = call('open_office', { session: 'chat-one' })
    assert.equal(opened.isError, undefined)
    assert.equal(opened.structuredContent.browserUrl, 'http://127.0.0.1:42587/?session=chat-one')
    assert.equal(call('office_snapshot', { session: 'chat-one' }).structuredContent.browserUrl, opened.structuredContent.browserUrl)
    assert.ok(!existsSync(workspace))
    const existing = join(workspace, 'previous-chat')
    const previousSpec = join(existing, 'SPEC.md')
    const previousPlan = join(existing, 'PLAN.md')
    mkdirSync(existing, { recursive: true })
    writeFileSync(previousSpec, 'ТЗ до обновления\n')
    writeFileSync(previousPlan, 'План до обновления\n')
    const upgraded = call('office_workspace', { session: 'previous-chat' })
    assert.equal(upgraded.isError, undefined)
    assert.equal(readFileSync(previousSpec, 'utf8'), 'ТЗ до обновления\n')
    assert.equal(readFileSync(previousPlan, 'utf8'), 'План до обновления\n')
    assert.equal(upgraded.structuredContent.progress, join(existing, 'PROGRESS.md'))
    assert.equal(upgraded.structuredContent.instructions, join(existing, 'AGENTS.md'))

    const first = call('office_workspace', { session: 'chat-one', title: 'Бюро находок' })
    assert.equal(first.isError, undefined)
    const directory = join(workspace, 'Бюро находок')
    const specification = join(directory, 'SPEC.md')
    const plan = join(directory, 'PLAN.md')
    const progress = join(directory, 'PROGRESS.md')
    const instructions = join(directory, 'AGENTS.md')
    assert.deepEqual(first.structuredContent, { session: 'chat-one', directory, specification, plan, progress, instructions,
      browserUrl: opened.structuredContent.browserUrl })
    assert.match(first.content[0].text, /http:\/\/127\.0\.0\.1:42587\/\?session=chat-one/)
    assert.deepEqual(readdirSync(directory).filter(name => !name.startsWith('.')).sort(), ['AGENTS.md', 'PLAN.md', 'PROGRESS.md', 'SPEC.md'])
    assert.match(readFileSync(specification, 'utf8'), /Критерии приёмки/)
    assert.match(readFileSync(plan, 'utf8'), /Навыки и правила/)

    writeFileSync(specification, 'Утверждённое ТЗ\n')
    writeFileSync(plan, 'Согласованный план\n')
    writeFileSync(progress, 'Решение принято\n')
    writeFileSync(instructions, 'Локальные правила\n')
    assert.deepEqual(call('office_workspace', { session: 'chat-one', title: 'Переименованный чат' }).structuredContent, first.structuredContent)
    assert.equal(readFileSync(specification, 'utf8'), 'Утверждённое ТЗ\n')
    assert.equal(readFileSync(plan, 'utf8'), 'Согласованный план\n')
    assert.equal(readFileSync(progress, 'utf8'), 'Решение принято\n')
    assert.equal(readFileSync(instructions, 'utf8'), 'Локальные правила\n')
    const second = call('office_workspace', { session: 'chat-two', title: 'Бюро находок' }).structuredContent
    assert.equal(second.directory, join(workspace, 'Бюро находок (2)'))
    assert.equal(second.browserUrl, 'http://127.0.0.1:42587/?session=chat-two')
    assert.equal(second.specification, join(second.directory, 'SPEC.md'))
    assert.equal(second.progress, join(second.directory, 'PROGRESS.md'))
    assert.match(readFileSync(second.specification, 'utf8'), /Критерии приёмки/)
    assert.equal(call('office_update', { session: 'chat-one', review: 'start', pose: 'work' }).structuredContent.review, 'required')

    const codexHome = join(scratch, 'codex')
    mkdirSync(codexHome, { recursive: true })
    writeFileSync(join(codexHome, 'session_index.jsonl'), JSON.stringify({ id: 'named-chat', thread_name: 'План / картинок' }) + '\n')
    const indexed = call('office_workspace', { session: 'named-chat' }).structuredContent
    assert.equal(indexed.directory, join(workspace, 'План картинок'))
    const unsafe = call('office_workspace', { session: 'unsafe-title', title: '../CON.txt' }).structuredContent
    assert.equal(unsafe.directory, join(workspace, 'Задача офиса'))

    assert.equal(call('office_workspace', { session: '../outside' }).isError, true)
    assert.ok(!existsSync(join(scratch, 'outside')))
    if (process.platform !== 'win32') {
      symlinkSync(scratch, join(workspace, 'linked'))
      assert.equal(call('office_workspace', { session: 'linked' }).isError, true)
      assert.ok(!existsSync(join(scratch, 'SPEC.md')))
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})

test('concurrent workspace requests keep one named folder per chat and preserve unrelated paths', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'mimi-workspace-race-'))
  const workspace = join(scratch, 'AIWORK')
  const script = fileURLToPath(new URL('../mimi-office/server/workspace.mjs', import.meta.url))
  const run = promisify(execFile)
  try {
    mkdirSync(workspace)
    const unrelated = join(workspace, 'Тихий архив')
    writeFileSync(unrelated, 'Мои данные')
    const dirs = await Promise.all(['same-chat', 'same-chat', 'other-chat', 'same-chat'].map(async session => {
      const { stdout } = await run(process.execPath, [script, session, 'Тихий архив'], {
        env: { ...process.env, CODEX_HOME: join(scratch, 'codex'), MIMI_OFFICE_WORKSPACE: workspace, MIMI_OFFICE_STATE: join(scratch, 'state') },
      })
      return JSON.parse(stdout).directory
    }))
    assert.equal(dirs[0], dirs[1])
    assert.equal(dirs[0], dirs[3])
    assert.notEqual(dirs[0], dirs[2])
    assert.equal(readFileSync(unrelated, 'utf8'), 'Мои данные')
    const visible = readdirSync(workspace).filter(name => !name.startsWith('.'))
    assert.deepEqual(visible.map(name => join(workspace, name)).sort(), [unrelated, dirs[0], dirs[2]].sort())
    assert.ok(existsSync(join(dirs[0], 'PROGRESS.md')))
    assert.ok(existsSync(join(dirs[2], 'PROGRESS.md')))
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})
