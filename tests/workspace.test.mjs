import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('prepares separate workspaces, backfills missing workflow files and keeps edits', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'mimi-workspace-'))
  const workspace = join(scratch, 'AIWORK')
  const server = fileURLToPath(new URL('../mimi-office/server/mcp.mjs', import.meta.url))
  const call = (name, args) => {
    const request = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
    const result = spawnSync(process.execPath, [server], {
      input: JSON.stringify(request) + '\n', encoding: 'utf8',
      env: { ...process.env, CODEX_HOME: join(scratch, 'codex'), MIMI_OFFICE_STATE: join(scratch, 'state'), MIMI_OFFICE_WORKSPACE: workspace },
    })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout).result
  }
  try {
    assert.equal(call('open_office', { session: 'chat-one' }).isError, undefined)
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

    const first = call('office_workspace', { session: 'chat-one' })
    assert.equal(first.isError, undefined)
    const directory = join(workspace, 'chat-one')
    const specification = join(directory, 'SPEC.md')
    const plan = join(directory, 'PLAN.md')
    const progress = join(directory, 'PROGRESS.md')
    const instructions = join(directory, 'AGENTS.md')
    assert.deepEqual(first.structuredContent, { session: 'chat-one', directory, specification, plan, progress, instructions })
    assert.deepEqual(readdirSync(directory).sort(), ['AGENTS.md', 'PLAN.md', 'PROGRESS.md', 'SPEC.md'])
    assert.match(readFileSync(specification, 'utf8'), /Критерии приёмки/)
    assert.match(readFileSync(plan, 'utf8'), /Навыки и правила/)

    writeFileSync(specification, 'Утверждённое ТЗ\n')
    writeFileSync(plan, 'Согласованный план\n')
    writeFileSync(progress, 'Решение принято\n')
    writeFileSync(instructions, 'Локальные правила\n')
    assert.deepEqual(call('office_workspace', { session: 'chat-one' }).structuredContent, first.structuredContent)
    assert.equal(readFileSync(specification, 'utf8'), 'Утверждённое ТЗ\n')
    assert.equal(readFileSync(plan, 'utf8'), 'Согласованный план\n')
    assert.equal(readFileSync(progress, 'utf8'), 'Решение принято\n')
    assert.equal(readFileSync(instructions, 'utf8'), 'Локальные правила\n')
    const second = call('office_workspace', { session: 'chat-two' }).structuredContent
    assert.notEqual(second.directory, directory)
    assert.equal(second.specification, join(workspace, 'chat-two', 'SPEC.md'))
    assert.equal(second.progress, join(workspace, 'chat-two', 'PROGRESS.md'))
    assert.match(readFileSync(second.specification, 'utf8'), /Критерии приёмки/)
    assert.equal(call('office_update', { session: 'chat-one', review: 'start', pose: 'work' }).structuredContent.review, 'required')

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
