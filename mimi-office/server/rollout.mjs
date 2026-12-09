import { closeSync, fstatSync, openSync, readSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const rolloutName = /-([a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[a-f0-9]{4}-[a-f0-9]{12})\.jsonl$/i
const agentPath = /^(?:\/[a-zA-Z0-9_-]+)+$/
const callId = /^[a-zA-Z0-9][\w.:-]{0,127}$/
const day = 86400000
const names = new Set(['spawn_agent', 'send_message', 'followup_task'])
const metadataCache = new Map()
const activityCache = new Map()

function parse(value) {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return undefined }
}

function threadDate(id) {
  return uuid.test(id) ? Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16) : undefined
}

function directories(root, times) {
  const found = new Set()
  for (const time of times) {
    if (!Number.isFinite(time)) continue
    for (const offset of [-day, 0, day]) {
      const date = new Date(time + offset).toISOString().slice(0, 10).split('-')
      found.add(join(root, ...date))
    }
  }
  return found
}

function filesIn(paths) {
  const files = new Map()
  for (const path of paths) {
    let entries
    try { entries = readdirSync(path, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.startsWith('rollout-')) continue
      const id = rolloutName.exec(entry.name)?.[1]
      if (id) files.set(id, join(path, entry.name))
    }
  }
  return files
}

function readSegment(file, limit, tail = false, startOffset = 0) {
  const fd = openSync(file, 'r')
  try {
    const { size } = fstatSync(fd)
    const position = tail ? Math.max(startOffset, size - limit) : 0
    const length = Math.max(0, Math.min(size - position, limit))
    const buffer = Buffer.alloc(length)
    const read = readSync(fd, buffer, 0, length, position)
    if (!tail) {
      const end = buffer.indexOf(10)
      return end >= 0 && end < read ? [buffer.subarray(0, end).toString('utf8')] : []
    }
    const lines = buffer.subarray(0, read).toString('utf8').split('\n')
    if (position > startOffset) lines.shift()
    // Codex can be in the middle of appending the last item.
    lines.pop()
    return lines
  } finally { closeSync(fd) }
}

function offsetAtOrdinal(file, ordinal) {
  if (!Number.isSafeInteger(ordinal) || ordinal <= 0) return 0
  const fd = openSync(file, 'r')
  try {
    const buffer = Buffer.alloc(64 * 1024)
    let position = 0
    let remaining = ordinal
    for (let count; (count = readSync(fd, buffer, 0, buffer.length, position)) > 0; position += count) {
      const block = buffer.subarray(0, count)
      for (let end = block.indexOf(10); end !== -1; end = block.indexOf(10, end + 1)) {
        if (--remaining === 0) return position + end + 1
      }
    }
  } finally { closeSync(fd) }
}

function remember(cache, file, value) {
  if (!cache.has(file) && cache.size >= 256) cache.delete(cache.keys().next().value)
  cache.set(file, value)
  return value
}

function metadata(file, id) {
  if (metadataCache.has(file)) return metadataCache.get(file)
  try {
    const line = readSegment(file, 256 * 1024)[0]
    const row = parse(line)
    if (row?.type !== 'session_meta' || row.payload?.id !== id) return
    const spawn = row.payload.source?.subagent?.thread_spawn
    // Forked transcripts can include copies of the parent's calls with fresh timestamps.
    const startOffset = offsetAtOrdinal(file, row.payload.subagent_history_start_ordinal)
    if (startOffset === undefined) return
    return remember(metadataCache, file, {
      id, file, startOffset, parent: spawn?.parent_thread_id, role: spawn?.agent_role,
      path: typeof spawn?.agent_path === 'string' && agentPath.test(spawn.agent_path) ? spawn.agent_path : undefined,
    })
  } catch { return undefined }
}

function readActivity({ file, startOffset }) {
  try {
    const { ino, mtimeNs, size } = statSync(file, { bigint: true })
    const version = ino + ':' + mtimeNs + ':' + size
    const cached = activityCache.get(file)
    if (cached?.version === version) return cached
    const pending = new Map()
    const contacts = []
    let pose
    let at = 0
    let taskAt = 0
    for (const line of readSegment(file, 2 * 1024 * 1024, true, startOffset)) {
      const row = parse(line)
      const entry = row?.payload
      const time = Date.parse(row?.timestamp)
      if (!entry || !Number.isFinite(time)) continue
      if (row.type === 'event_msg') {
        if (entry.type === 'task_started') {
          taskAt = time
          pose = 'thinking'
        } else if (entry.type === 'task_complete' || entry.type === 'turn_aborted') {
          pose = 'waiting'
        } else continue
        at = time
      } else if (row.type === 'response_item') {
        const began = entry.type === 'function_call' || entry.type === 'custom_tool_call'
        const ended = entry.type === 'function_call_output' || entry.type === 'custom_tool_call_output'
        if ((began || ended) && pose !== 'waiting') {
          pose = began ? 'work' : 'thinking'
          at = time
        }
        if (began && entry.namespace === 'collaboration' && names.has(entry.name) && callId.test(entry.call_id)) {
          const args = parse(entry.arguments)
          pending.set(entry.call_id, { name: entry.name, target: args?.target })
        } else if (ended && pending.has(entry.call_id)) {
          const call = pending.get(entry.call_id)
          pending.delete(entry.call_id)
          const assign = call.name === 'spawn_agent'
          const target = assign ? parse(entry.output)?.task_name : call.target
          if (typeof target === 'string' && (assign ? agentPath.test(target) : entry.output === '')) {
            contacts.push({ id: 'collaboration:' + entry.call_id, kind: assign ? 'assign' : 'message', target, at: time })
          }
        }
      }
    }
    return remember(activityCache, file, { version, pose, at, taskAt, contacts: contacts.slice(-64) })
  } catch { return undefined }
}

function targetId(target, from, paths, members) {
  if (members.has(target)) return target
  if (target.startsWith('/')) return paths.get(target)
  const path = from.path ?? '/root'
  return paths.get(path + '/' + target) ?? paths.get(path.slice(0, path.lastIndexOf('/')) + '/' + target)
}

export function collaborationActivity(session, knownAgents) {
  const created = threadDate(session)
  if (created === undefined) return
  const root = join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'sessions')
  const files = filesIn(directories(root, [created, Date.now(), ...knownAgents.map(threadDate)]))
  const parentFile = files.get(session)
  if (!parentFile) return
  const parent = metadata(parentFile, session)
  const ownActivity = parent && readActivity(parent)
  if (!ownActivity) return
  const spawnDates = ownActivity.contacts.filter(c => c.kind === 'assign').map(c => c.at)
  for (const [id, file] of filesIn(directories(root, spawnDates))) files.set(id, file)
  const candidates = []
  for (const [id, file] of files) {
    if (id === session) continue
    const other = metadata(file, id)
    if (other?.parent) candidates.push(other)
  }
  const members = new Map([[session, parent]])
  let grew
  do {
    grew = false
    for (const candidate of candidates) {
      if (!members.has(candidate.id) && members.has(candidate.parent)) {
        members.set(candidate.id, candidate)
        grew = true
      }
    }
  } while (grew)
  if (members.size === 1 && !ownActivity.contacts.length) return

  const paths = new Map([[parent.path ?? '/root', session]])
  for (const member of members.values()) if (member.path) paths.set(member.path, member.id)
  const contacts = []
  const desks = []
  const deskId = id => id === session ? 'lead' : id
  for (const member of members.values()) {
    const activity = member === parent ? ownActivity : readActivity(member)
    if (!activity) continue
    if (activity.pose) desks.push({
      id: deskId(member.id), role: member === parent ? 'lead' : member.role,
      pose: member === parent && activity.pose === 'waiting' ? 'idle' : activity.pose, at: activity.at, taskAt: activity.taskAt,
    })
    for (const { id, kind, target, at } of activity.contacts) {
      const to = targetId(target, member, paths, members)
      if (!to || to === member.id || (kind === 'assign' && members.get(to)?.parent !== member.id)) continue
      contacts.push({ id, kind, from: deskId(member.id), to: deskId(to), at })
    }
  }
  return { contacts, desks }
}
