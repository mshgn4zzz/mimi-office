import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readSync, readdirSync, statSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { STAFF } from './staff.mjs'
import { collaborationActivity } from './rollout.mjs'

export { STAFF } from './staff.mjs'
export const POSES = ['idle', 'work', 'thinking', 'blocked', 'waiting', 'done']
export const HANDOFF_PURPOSES = ['test', 'review', 'work']
const reviewVerdicts = new Map([
  ['ANTI_SLOP: PASS', 'passed'],
  ['ANTI_SLOP: CHANGES', 'changes'],
  ['ANTI_SLOP: BLOCKED', 'blocked'],
])
const ids = /^[a-zA-Z0-9][\w.:-]{0,127}$/
const eventFile = /^[a-zA-Z0-9][\w.:-]{0,127}\.jsonl$/
const MAX_READ = 1024 * 1024
const root = () => process.env.MIMI_OFFICE_STATE || join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'mimi-office')
const time = () => Date.now()
const clean = (text, max) => typeof text === 'string' ? text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : ''

function checkedId(value) {
  if (typeof value !== 'string' || !ids.test(value)) throw new Error('Некорректный идентификатор.')
  return value
}

function pathOf(session) {
  return join(root(), checkedId(session) + '.jsonl')
}

function append(session, ...values) {
  mkdirSync(root(), { recursive: true, mode: 0o700 })
  const at = time()
  appendFileSync(pathOf(session), values.map(value => JSON.stringify({ ...value, at }) + '\n').join(''), { mode: 0o600 })
}

export function ensureOfficeSession(session) {
  if (!existsSync(pathOf(session))) append(session, { kind: 'touch' })
}

function recentSessions() {
  try {
    return readdirSync(root(), { withFileTypes: true })
      .filter(entry => entry.isFile() && eventFile.test(entry.name))
      .map(entry => ({ id: entry.name.slice(0, -6), at: statSync(join(root(), entry.name), { throwIfNoEntry: false })?.mtimeMs ?? 0 }))
      .filter(session => session.at > 0)
      .sort((a, b) => b.at - a.at)
      .slice(0, 24)
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

function readJsonLines(path) {
  let fd
  try {
    fd = openSync(path, 'r')
    const { size } = fstatSync(fd)
    const length = Math.min(size, MAX_READ)
    const pos = size - length
    const data = Buffer.alloc(length)
    const read = readSync(fd, data, 0, length, pos)
    const lines = data.subarray(0, read).toString('utf8').split('\n')
    if (pos > 0) lines.shift()
    // A hook can be in the middle of appending the last line.
    lines.pop()
    return lines.flatMap(line => {
      try { return [JSON.parse(line)] } catch { return [] }
    })
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

function readEvents(session) {
  return readJsonLines(pathOf(session))
}

function sessionsWithTitles(sessions, selected) {
  const entries = [...sessions]
  if (selected && !entries.some(session => session.id === selected)) entries.unshift({ id: selected, at: 0 })
  if (!entries.length) return entries
  const index = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'session_index.jsonl')
  const visible = new Set(entries.map(session => session.id))
  const titles = new Map()
  for (const entry of readJsonLines(index)) {
    if (visible.has(entry?.id)) titles.set(entry.id, clean(entry.thread_name, 120))
  }
  return entries.map(session => ({ ...session, title: titles.get(session.id) || '' }))
}

export function officeChatTitle(session) {
  return sessionsWithTitles([], session)[0]?.title || ''
}

function roleOf(agentType) {
  const name = clean(agentType, 100).toLowerCase().split(':').at(-1)?.replace(/^office-/, '')
  return STAFF.find(([id, , , alias]) => name === id || name === alias)?.[0] ?? 'momo'
}

function fold(session) {
  const agents = new Map()
  const activity = []
  const contacts = []
  const receipts = new Set()
  const handoffs = new Map()
  let phase = ''
  let done = 0
  let total = 0
  let updated = 0
  let review = null
  let reviewCycle
  let reviewer
  for (const event of readEvents(session)) {
    if (event.reviewCycle && (event.reviewCycle !== reviewCycle || review !== 'passed')) continue
    updated = event.at
    if (event.kind === 'review-required') {
      review = 'required'
      reviewCycle = event.id
      reviewer = undefined
    }
    if (event.kind === 'phase') {
      phase = event.phase
      done = event.done
      total = event.total
    }
    if (event.kind === 'contact' && event.contact) {
      const { id, kind, from, to, purpose } = event.contact
      if (receipts.has(id)) continue
      receipts.add(id)
      if (kind === 'handoff') {
        const key = JSON.stringify([from, to, purpose])
        if (event.at - (handoffs.get(key) ?? 0) < 8000) continue
        handoffs.set(key, event.at)
      }
      contacts.push({ ...event.contact, at: event.at })
    }
    if (event.kind === 'desk') {
      const prior = agents.get(event.agent)
      let reviewPose
      if (event.role === 'nemi' && event.reset && !prior && review && review !== 'passed') {
        review = 'in_review'
        reviewer = event.agent
      } else if (event.reviewVerdict && review === 'in_review' && event.agent === reviewer) {
        review = event.reviewVerdict
        reviewPose = review === 'passed' ? 'done' : review === 'blocked' ? 'blocked' : undefined
      }
      // A stop hook reports that a turn ended, not why a task was blocked.
      const manualStatus = prior?.pose === 'done' || (prior?.pose === 'blocked' && !prior.transient)
      const failedModel = prior?.transient && !event.retry
      if (event.automatic && !event.reset && (manualStatus || failedModel)) continue
      const pose = reviewPose ?? event.pose ?? prior?.pose ?? 'idle'
      const role = event.role ?? prior?.role ?? (event.agent === 'lead' ? 'mimi' : 'momo')
      const since = prior?.pose === pose ? prior.since : event.at
      const transient = event.pose ? Boolean(event.transient) : prior?.transient
      agents.set(event.agent, { id: event.agent, role, pose, since, at: event.at, transient, note: event.note ?? prior?.note ?? '' })
      if (event.note) activity.push({ role, text: event.note, at: event.at })
    }
  }

  return { agents, activity: activity.slice(-8), contacts: contacts.slice(-16), phase, done, total, updated, review, reviewCycle, reviewer }
}

function readOffice(session) {
  const state = fold(session)
  const runtime = collaborationActivity(session, [...state.agents.keys()])
  if (!runtime) return state
  for (const { id, role, pose, at, taskAt } of runtime.desks) {
    const prior = state.agents.get(id)
    if (prior?.at >= at) continue
    const manual = prior?.pose === 'done' || (prior?.pose === 'blocked' && !prior.transient)
    if (manual && taskAt <= prior.at) continue
    state.agents.set(id, { id, role: prior?.role ?? roleOf(role), pose, at,
      since: prior?.pose === pose ? prior.since : at, note: taskAt > (prior?.at ?? 0) ? '' : prior?.note ?? '' })
    state.updated = Math.max(state.updated, at)
  }
  state.contacts = [...state.contacts, ...runtime.contacts].sort((a, b) => a.at - b.at).slice(-24)
  return state
}

function locateAgent(session, agent) {
  if (agent || existsSync(pathOf(session))) return { session, agent: agent ?? 'lead' }
  for (const { id } of recentSessions()) {
    if (fold(id).agents.has(session)) return { session: id, agent: session }
  }
  return { session, agent: 'lead' }
}

function contactFromTool(event, from) {
  const name = typeof event.tool_name === 'string' && event.tool_name.replace(/^multi_agent_v1[.:]*/, '')
  if (name !== 'spawn_agent' && name !== 'send_input') return
  let result
  try { result = typeof event.tool_response === 'string' ? JSON.parse(event.tool_response) : event.tool_response }
  catch { return }
  const assign = name === 'spawn_agent'
  const to = assign ? result?.agent_id : event.tool_input?.target
  if (!assign && (typeof result?.submission_id !== 'string' || !ids.test(result.submission_id))) return
  if (typeof to !== 'string' || !ids.test(to) || to === from) return
  const receipt = assign ? to : result.submission_id
  return { id: (assign ? 'assign:' : 'message:') + receipt, from, to, kind: assign ? 'assign' : 'message' }
}

export function handleHook(input) {
  const name = input.hook_event_name
  const sessionId = checkedId(input.session_id)
  const id = typeof input.agent_id === 'string' && ids.test(input.agent_id) ? input.agent_id : undefined
  const nowStarted = name === 'SubagentStart'
  if (nowStarted || name === 'SubagentStop') {
    if (!id) return
    const role = roleOf(input.agent_type)
    const event = { kind: 'desk', agent: id, role, pose: nowStarted ? 'thinking' : 'waiting', automatic: true, reset: nowStarted }
    if (!nowStarted && role === 'nemi') {
      const verdict = typeof input.last_assistant_message === 'string' ? input.last_assistant_message.trimStart().split(/\r?\n/, 1)[0].trimEnd() : ''
      event.reviewVerdict = reviewVerdicts.get(verdict) ?? 'blocked'
    }
    append(sessionId, event)
    return
  }
  if (name === 'SessionStart') {
    append(sessionId, { kind: 'touch' })
    return
  }
  const { session, agent } = locateAgent(sessionId, id)
  const registered = agent === 'lead' || fold(session).agents.has(agent)
  if (!registered) return
  if (name === 'PostToolUse') {
    const contact = contactFromTool(input, agent)
    if (!contact) return
    if (contact.kind !== 'assign' && contact.to !== 'lead') {
      const { agents, contacts } = fold(session)
      const assigned = contacts.some(previous => previous.kind === 'assign' && previous.to === contact.to)
      if (!agents.has(contact.to) && !assigned) return
    }
    append(session, { kind: 'contact', contact })
    return
  }
  let pose
  let reset = false
  switch (name) {
    case 'UserPromptSubmit': pose = 'thinking'; reset = true; break
    case 'PreModelRequest': pose = 'thinking'; break
    case 'PreToolUse': pose = 'work'; break
    case 'PermissionRequest': pose = 'waiting'; break
    case 'PostModelRequest': pose = input.status === 'failed' ? 'blocked' : undefined; break
    case 'Interrupt': pose = 'waiting'; break
    case 'Stop': pose = 'idle'; break
    default: return
  }
  if (pose) append(session, { kind: 'desk', agent, pose, automatic: true, reset,
    transient: name === 'PostModelRequest', retry: name === 'PreModelRequest' })
}

export function officeSnapshot(session) {
  const active = session == null ? null : checkedId(session)
  const sessions = sessionsWithTitles(recentSessions(), active)
  const state = active ? readOffice(active) : { agents: new Map(), activity: [], contacts: [], phase: '', done: 0, total: 0, updated: 0, review: null }
  const hasEvents = Boolean(active && (state.updated || existsSync(pathOf(active))))
  const overflow = []
  const desks = STAFF.map(([role, name, title]) => {
    const agents = [...state.agents.values()].filter(value => value.role === role)
    if (role === 'nemi' && state.reviewer) agents.sort((a, b) => Number(b.id === state.reviewer) - Number(a.id === state.reviewer))
    const asDesk = (agent, index) => ({
      role, key: agent.id, agentId: agent.id, name: index ? name + ' ' + (index + 1) : name,
      title, pose: agent.pose, updated: agent.since, note: agent.note,
    })
    overflow.push(...agents.slice(1).map((agent, index) => asDesk(agent, index + 1)))
    return agents[0] ? asDesk(agents[0], 0) : { role, key: role, name, title, pose: 'idle', updated: 0, note: '' }
  })
  return { session: active, hasEvents, sessions, desks: [...desks, ...overflow], activity: state.activity, contacts: state.contacts,
    phase: state.phase, done: state.done, total: state.total, updated: state.updated, review: state.review }
}

export function updateOffice({ session, agentId, pose, note, phase, done, total, handoff, review } = {}) {
  if (!session) throw new Error('Укажи ID текущей сессии Codex.')
  const target = checkedId(session)
  const current = readOffice(target)
  if (!current.updated && !existsSync(pathOf(target))) throw new Error('В указанной сессии ещё нет событий Офиса Мими.')
  const changes = []
  if (review !== undefined) {
    if (review !== 'start') throw new Error('Для нового раунда проверки укажи review: start.')
    changes.push({ kind: 'review-required', id: randomUUID() })
  }
  const acceptedCycle = () => {
    if (review === 'start' || current.review !== 'passed') throw new Error('Сдача ждёт положительного вердикта Нэми по текущей версии.')
    return current.reviewCycle
  }
  if (phase !== undefined || done !== undefined || total !== undefined) {
    const count = total ?? current.total
    const stopped = done ?? current.done
    if (!Number.isInteger(count) || count < 0 || count > 10000 || !Number.isInteger(stopped) || stopped < 0 || stopped > count) throw new Error('Итог должен быть в пределах общего числа задач.')
    const complete = count > 0 && stopped === count && (done !== undefined || total !== undefined)
    changes.push({ kind: 'phase', phase: phase === undefined ? current.phase : clean(phase, 65), done: stopped, total: count,
      reviewCycle: complete ? acceptedCycle() : undefined })
  }
  if (pose !== undefined || note !== undefined) {
    const agent = checkedId(agentId ?? 'lead')
    if (agent !== 'lead' && !current.agents.has(agent)) throw new Error('Этого агента нет в выбранной сессии. Проверь office_snapshot.')
    if (pose !== undefined && !POSES.includes(pose)) throw new Error('Неизвестный статус.')
    changes.push({ kind: 'desk', agent, role: current.agents.get(agent)?.role, pose, note: clean(note, 150),
      reviewCycle: agent === 'lead' && pose === 'done' ? acceptedCycle() : undefined })
  }
  if (handoff !== undefined) {
    const from = checkedId(handoff?.from)
    const to = checkedId(handoff?.to)
    if (from === to || [from, to].some(agent => agent !== 'lead' && !current.agents.has(agent))) {
      throw new Error('Для передачи выбери два разных места из текущего чата.')
    }
    if (!HANDOFF_PURPOSES.includes(handoff.purpose)) throw new Error('Укажи цель передачи работы.')
    changes.push({ kind: 'contact', contact: { id: randomUUID(), from, to, kind: 'handoff', purpose: handoff.purpose } })
  }
  if (changes.length) append(target, ...changes)
  return officeSnapshot(target)
}
