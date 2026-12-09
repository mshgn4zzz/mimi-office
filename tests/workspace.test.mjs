import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('prepares separate workspaces on request and keeps the existing specification and plan', () => {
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
    const first = call('office_workspace', { session: 'chat-one' })
    assert.equal(first.isError, undefined)
    const directory = join(workspace, 'chat-one')
    const specification = join(directory, 'SPEC.md')
    const plan = join(directory, 'PLAN.md')
    assert.deepEqual(first.structuredContent, { session: 'chat-one', directory, specification, plan })
    assert.deepEqual(readdirSync(directory).sort(), ['PLAN.md', 'SPEC.md'])
    assert.match(readFileSync(specification, 'utf8'), /Критерии приёмки/)
    assert.match(readFileSync(plan, 'utf8'), /Навыки и правила/)

    writeFileSync(specification, 'Утверждённое ТЗ\n')
    writeFileSync(plan, 'Согласованный план\n')
    assert.deepEqual(call('office_workspace', { session: 'chat-one' }).structuredContent, first.structuredContent)
    assert.equal(readFileSync(specification, 'utf8'), 'Утверждённое ТЗ\n')
    assert.equal(readFileSync(plan, 'utf8'), 'Согласованный план\n')
    const second = call('office_workspace', { session: 'chat-two' }).structuredContent
    assert.notEqual(second.directory, directory)
    assert.equal(second.specification, join(workspace, 'chat-two', 'SPEC.md'))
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
