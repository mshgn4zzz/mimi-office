import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { handleHook, officeSnapshot, updateOffice } from '../mimi-office/server/office.mjs'

let stateDir
const session = 'chat-one'
const hook = (event, fields = {}) => handleHook({ session_id: session, hook_event_name: event, ...fields })
beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), 'mimi-test-'))
  process.env.MIMI_OFFICE_STATE = stateDir
})
afterEach(() => {
  delete process.env.MIMI_OFFICE_STATE
  rmSync(stateDir, { recursive: true, force: true })
})

test('tracks the native subagent independently and holds completion until acceptance', () => {
  hook('SessionStart')
  hook('SubagentStart', { agent_id: 'a-1', agent_type: 'office-momo' })
  hook('PreModelRequest', { agent_id: 'a-1' })
  assert.equal(officeSnapshot(session).desks.find(d => d.agentId === 'a-1')?.pose, 'thinking')
  hook('PreToolUse', { agent_id: 'a-1', tool_name: 'apply_patch' })
  assert.equal(officeSnapshot(session).desks.find(d => d.agentId === 'a-1')?.pose, 'work')
  updateOffice({ session, agentId: 'a-1', pose: 'blocked', note: 'Ждём ответ' })
  assert.equal(officeSnapshot(session).desks.find(d => d.agentId === 'a-1')?.pose, 'blocked')
  hook('SubagentStop', { agent_id: 'a-1', agent_type: 'office-momo' })
  assert.equal(officeSnapshot(session).desks.find(d => d.agentId === 'a-1')?.pose, 'blocked')
  updateOffice({ session, agentId: 'a-1', pose: 'work' })
  hook('SubagentStop', { agent_id: 'a-1', agent_type: 'office-momo' })
  assert.equal(officeSnapshot(session).desks.find(d => d.agentId === 'a-1')?.pose, 'waiting')
  updateOffice({ session, agentId: 'a-1', pose: 'done' })
  assert.equal(officeSnapshot(session).desks.find(d => d.agentId === 'a-1')?.pose, 'done')
})

test('never records prompts, commands, replies or file paths', () => {
  hook('UserPromptSubmit', { prompt: 'do-not-copy-prompt', cwd: '/private-path' })
  hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'secret-command' } })
  hook('Stop', { last_assistant_message: 'secret-reply' })
  const file = readFileSync(join(stateDir, session + '.jsonl'), 'utf8')
  for (const secret of ['do-not-copy', 'private-path', 'secret-command', 'secret-reply']) assert.ok(!file.includes(secret))
  assert.throws(() => officeSnapshot('../' + session))
})

test('keeps sessions isolated and retains two concurrent agents sharing a role', () => {
  hook('SubagentStart', { agent_id: 'a-1', agent_type: 'office-momo' })
  hook('SubagentStart', { agent_id: 'a-2', agent_type: 'office-momo' })
  handleHook({ session_id: 'chat-two', hook_event_name: 'SessionStart' })
  const active = officeSnapshot(session).desks.filter(d => d.agentId && d.role === 'momo')
  assert.deepEqual(active.map(d => d.name), ['Момо', 'Момо 2'])
  assert.ok(!officeSnapshot('chat-two').desks.some(d => d.agentId === 'a-2'))
})

test('shows follow-ups, nested assignments and peer messages without crossing chat boundaries', () => {
  const codexHome = join(stateDir, 'codex')
  const previous = process.env.CODEX_HOME
  process.env.CODEX_HOME = codexHome
  const at = Date.parse('2026-03-19T10:00:00Z')
  const prefix = at.toString(16).padStart(12, '0')
  const thread = n => prefix.slice(0, 8) + '-' + prefix.slice(8) + '-7000-8000-' + String(n).padStart(12, '0')
  const [parent, teamLead, developer, unrelated, nestedWorker] = [1, 2, 3, 4, 5].map(thread)
  const stamp = time => new Date(time).toISOString()
  const day = join(codexHome, 'sessions', '2026', '03', '19')
  mkdirSync(day, { recursive: true })
  const writeRollout = (id, entries, spawn, ownHistoryStart) => {
    const meta = { type: 'session_meta', timestamp: stamp(at), payload: {
      id, source: spawn ? { subagent: { thread_spawn: spawn } } : 'cli', subagent_history_start_ordinal: ownHistoryStart,
    } }
    writeFileSync(join(day, 'rollout-2026-03-19T10-00-00-' + id + '.jsonl'), [meta, ...entries].map(row => JSON.stringify(row)).join('\n') + '\n')
  }
  const item = (offset, payload) => ({ type: 'response_item', timestamp: stamp(at + offset), payload })
  const event = (offset, type) => ({ type: 'event_msg', timestamp: stamp(at + offset), payload: { type } })
  const tool = (id, name, args, offset = 100) => item(offset, {
    type: 'function_call', namespace: 'collaboration', name, call_id: id,
    arguments: JSON.stringify({ ...args, message: 'do-not-copy-worker-message' }),
  })
  const result = (id, output = '', offset = 110) => item(offset, { type: 'function_call_output', call_id: id, output })
  try {
    writeRollout(parent, [
      tool('call-spawn', 'spawn_agent', { task_name: 'worker-code' }), result('call-spawn', '{"task_name":"/root/worker-code"}'),
      tool('call-follow', 'followup_task', { target: 'team-lead' }), result('call-follow'),
      tool('call-message', 'send_message', { target: '/root/worker-code' }), result('call-message'),
      tool('call-outside', 'send_message', { target: 'outside' }), result('call-outside'),
      tool('call-failed', 'send_message', { target: 'worker-code' }), result('call-failed', 'Target no longer exists'),
    ])
    writeRollout(teamLead, [
      event(120, 'task_started'),
      tool('call-peer', 'send_message', { target: '/root/worker-code' }, 125), result('call-peer', '', 126),
      tool('call-nested', 'spawn_agent', { task_name: 'implementation' }, 127),
      result('call-nested', '{"task_name":"/root/team-lead/implementation"}', 128),
      item(130, { type: 'function_call', name: 'exec_command' }),
    ],
      { parent_thread_id: parent, agent_path: '/root/team-lead', agent_role: 'office-nika' })
    writeRollout(developer, [event(12, 'task_started'), event(20, 'task_complete')],
      { parent_thread_id: parent, agent_path: '/root/worker-code', agent_role: 'office-momo' })
    writeRollout(nestedWorker, [
      tool('call-peer', 'send_message', { target: '/root/worker-code' }, 125), result('call-peer', '', 126),
      event(129, 'task_started'),
      tool('call-nested-worker', 'send_message', { target: '/root/team-lead' }, 131), result('call-nested-worker', '', 132),
    ], { parent_thread_id: teamLead, agent_path: '/root/team-lead/implementation', agent_role: 'office-momo' }, 3)
    writeRollout(unrelated, [event(120, 'task_started')],
      { parent_thread_id: thread(6), agent_path: '/root/outside', agent_role: 'office-momo' })
    const snapshot = officeSnapshot(parent)
    assert.equal(snapshot.desks.find(d => d.agentId === teamLead)?.pose, 'work')
    assert.equal(snapshot.desks.find(d => d.agentId === developer)?.pose, 'waiting')
    assert.equal(snapshot.desks.find(d => d.agentId === nestedWorker)?.role, 'momo')
    assert.deepEqual(snapshot.contacts.map(({ kind, from, to }) => [kind, from, to]), [
      ['assign', 'lead', developer], ['message', 'lead', teamLead], ['message', 'lead', developer],
      ['message', teamLead, developer], ['assign', teamLead, nestedWorker], ['message', nestedWorker, teamLead],
    ])
    assert.ok(!snapshot.desks.some(d => d.agentId === unrelated))
    assert.doesNotMatch(JSON.stringify(snapshot), /do-not-copy-worker-message|Target no longer exists/)
    writeRollout(teamLead, [event(120, 'task_started'), event(130, 'task_complete')],
      { parent_thread_id: parent, agent_path: '/root/team-lead', agent_role: 'office-nika' })
    assert.equal(officeSnapshot(parent).desks.find(d => d.agentId === teamLead)?.pose, 'waiting')
    updateOffice({ session: parent, agentId: teamLead, pose: 'done' })
    assert.equal(officeSnapshot(parent).desks.find(d => d.agentId === teamLead)?.role, 'nika')
    const newTurn = Date.now() - at + 100
    writeRollout(teamLead, [event(newTurn, 'task_started')],
      { parent_thread_id: parent, agent_path: '/root/team-lead', agent_role: 'office-nika' })
    assert.equal(officeSnapshot(parent).desks.find(d => d.agentId === teamLead)?.pose, 'thinking')
  } finally {
    if (previous === undefined) delete process.env.CODEX_HOME
    else process.env.CODEX_HOME = previous
  }
})

test('clears model failures on retry and preserves manual blockers', () => {
  const pose = () => officeSnapshot(session).desks[0].pose
  hook('PreModelRequest')
  hook('PostModelRequest', { status: 'failed' })
  assert.equal(pose(), 'blocked')
  hook('PreModelRequest')
  assert.equal(pose(), 'thinking')
  updateOffice({ session, pose: 'blocked' })
  hook('PreModelRequest')
  assert.equal(pose(), 'blocked')
})

test('rejects invalid combined updates without changing the phase', () => {
  hook('SessionStart')
  assert.throws(() => updateOffice({ session, phase: 'Проверка', pose: 'unknown' }))
  assert.equal(officeSnapshot(session).phase, '')
  const snapshot = updateOffice({ session, phase: 'Проверка', pose: 'work' })
  assert.equal(snapshot.phase, 'Проверка')
  assert.equal(snapshot.desks[0].pose, 'work')
})

test('requires a current verdict from the dedicated reviewer before the lead can deliver', () => {
  const session = 'antislop-delivery'
  hook('SessionStart', { session_id: session })
  const deliver = () => updateOffice({ session, pose: 'done', phase: 'Сдано', done: 1, total: 1 })
  assert.throws(deliver, /Нэми/)
  assert.equal(updateOffice({ session, review: 'start', pose: 'work', total: 1 }).review, 'required')
  assert.throws(() => updateOffice({ session, done: 1 }), /Нэми/)
  assert.throws(() => updateOffice({ session, review: 'passed' }), /проверк/i)
  function agent(hookName, id, type, message) {
    handleHook({ session_id: session, hook_event_name: hookName, agent_id: id, agent_type: type, last_assistant_message: message })
  }
  agent('SubagentStart', 'fake-review', 'office-mei')
  agent('SubagentStop', 'fake-review', 'office-mei', 'ANTI_SLOP: PASS')
  assert.throws(deliver, /Нэми/)

  agent('SubagentStart', 'first-review', 'office-nemi')
  assert.equal(officeSnapshot(session).review, 'in_review')
  agent('SubagentStop', 'first-review', 'office-nemi', 'ANTI_SLOP: CHANGES\nНе сохранять текст вердикта.')
  assert.equal(officeSnapshot(session).review, 'changes')
  assert.throws(deliver, /Нэми/)

  agent('SubagentStart', 'old-review', 'office-nemi')
  updateOffice({ session, review: 'start' })
  agent('SubagentStop', 'old-review', 'office-nemi', 'ANTI_SLOP: PASS')
  assert.equal(officeSnapshot(session).review, 'required')
  assert.throws(deliver, /Нэми/)

  agent('SubagentStart', 'actual-review', 'office-nemi')
  agent('SubagentStop', 'actual-review', 'office-nemi', 'ANTI_SLOP: PASS\nДифф и визуал проверены.')
  const approved = deliver()
  assert.equal(approved.review, 'passed')
  assert.equal(approved.done, 1)
  assert.equal(approved.desks.find(desk => desk.role === 'mimi').pose, 'done')
  assert.ok(approved.desks.some(desk => desk.role === 'nemi' && desk.agentId === 'actual-review'))
  assert.doesNotMatch(JSON.stringify(approved), /Дифф и визуал проверены|Не сохранять текст/)
})

test('records directed delegation, contact and explicit QA handoff without message bodies', () => {
  hook('SessionStart')
  hook('SubagentStart', { agent_id: 'dev-a', agent_type: 'office-momo' })
  hook('PostToolUse', { tool_name: 'spawn_agent', tool_use_id: 'spawn-1',
    tool_response: '{"agent_id":"dev-a"}' })
  hook('SubagentStart', { agent_id: 'qa-a', agent_type: 'office-mira' })
  hook('PostToolUse', { tool_name: 'spawn_agent', tool_use_id: 'spawn-2',
    tool_response: '{"agent_id":"qa-a"}' })
  hook('PreToolUse', { agent_id: 'dev-a', tool_name: 'multi_agent_v1send_input',
    tool_use_id: 'send-1', tool_input: { target: 'qa-a', message: 'do-not-copy-message' } })
  hook('PostToolUse', { agent_id: 'dev-a', tool_name: 'multi_agent_v1send_input',
    tool_use_id: 'send-1', tool_response: 'error', tool_input: { target: 'qa-a' } })
  for (let delivery = 0; delivery < 2; delivery++) hook('PostToolUse', {
    agent_id: 'dev-a', tool_name: 'multi_agent_v1send_input', tool_use_id: 'send-2',
    tool_response: '{"submission_id":"reply-2"}', tool_input: { target: 'qa-a', message: 'do-not-copy-message' },
  })
  const { contacts } = updateOffice({ session, handoff: { from: 'dev-a', to: 'qa-a', purpose: 'test' } })
  assert.deepEqual(contacts.map(({ from, to, kind, purpose }) => [from, to, kind, purpose]), [
    ['lead', 'dev-a', 'assign', undefined], ['lead', 'qa-a', 'assign', undefined],
    ['dev-a', 'qa-a', 'message', undefined], ['dev-a', 'qa-a', 'handoff', 'test'],
  ])
  assert.ok(!readFileSync(join(stateDir, session + '.jsonl'), 'utf8').includes('do-not-copy-message'))
})

test('repeating a handoff after a transport retry does not duplicate it inside the same session', () => {
  hook('SubagentStart', { agent_id: 'dev-a', agent_type: 'office-momo' })
  hook('SubagentStart', { agent_id: 'qa-a', agent_type: 'office-mira' })
  const request = { session, handoff: { from: 'dev-a', to: 'qa-a', purpose: 'test' } }
  updateOffice(request)
  assert.equal(updateOffice(request).contacts.filter(contact => contact.kind === 'handoff').length, 1)
  assert.throws(() => updateOffice({ ...request, phase: 'Проверка', handoff: { ...request.handoff, to: 'unknown' } }))
  assert.equal(officeSnapshot(session).phase, '')
})

test('keeps a successful message sent while the assigned subagent is still starting', () => {
  hook('PostToolUse', { tool_name: 'spawn_agent', tool_response: '{"agent_id":"dev-starting"}' })
  hook('PostToolUse', { tool_name: 'multi_agent_v1send_input', tool_input: { target: 'dev-starting' },
    tool_response: '{"submission_id":"message-before-start"}' })
  hook('SubagentStart', { agent_id: 'dev-starting', agent_type: 'office-momo' })
  assert.deepEqual(officeSnapshot(session).contacts.map(contact => [contact.kind, contact.to]), [
    ['assign', 'dev-starting'], ['message', 'dev-starting'],
  ])
})

test('requires a chat selection even when another chat has recent office events', () => {
  hook('SubagentStart', { agent_id: 'mila-old', agent_type: 'office-mila' })
  const chooser = officeSnapshot()
  assert.equal(chooser.session, null)
  assert.ok(chooser.sessions.some(chat => chat.id === session))
  assert.equal(chooser.desks.find(desk => desk.role === 'mila').pose, 'idle')
  const pinned = officeSnapshot('new-chat')
  assert.equal(pinned.session, 'new-chat')
  assert.equal(pinned.hasEvents, false)
  assert.equal(pinned.desks.find(desk => desk.role === 'mila').pose, 'idle')
  assert.equal(officeSnapshot(session).desks.find(desk => desk.role === 'mila').pose, 'thinking')
})

test('rejects a status write without a chat ID regardless of recent activity', () => {
  hook('SessionStart')
  assert.throws(() => updateOffice({ pose: 'done' }), /сесси/i)
  assert.equal(officeSnapshot(session).desks[0].pose, 'idle')
})

test('reads only titles for visible office chats from the Codex session index', () => {
  const previous = process.env.CODEX_HOME
  process.env.CODEX_HOME = join(stateDir, 'codex-home')
  mkdirSync(process.env.CODEX_HOME)
  try {
    hook('SessionStart')
    writeFileSync(join(process.env.CODEX_HOME, 'session_index.jsonl'), [
      { id: session, thread_name: 'Старое название' },
      { id: 'outside-office', thread_name: 'Другой приватный чат' },
      { id: session, thread_name: 'Новый офис', prompt: 'Содержимое' },
    ].map(value => JSON.stringify(value)).join('\n') + '\n')
    const snapshot = officeSnapshot()
    assert.deepEqual(snapshot.sessions.map(({ id, title }) => [id, title]), [[session, 'Новый офис']])
    assert.ok(!JSON.stringify(snapshot).includes('Содержимое'))
  } finally {
    if (previous === undefined) delete process.env.CODEX_HOME
    else process.env.CODEX_HOME = previous
  }
})
