import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { HANDOFF_PURPOSES, officeSnapshot, POSES, updateOffice } from './office.mjs'
import { bundledVersion, currentPanel } from './visuals.mjs'
import { prepareWorkspace } from './workspace.mjs'

const uri = 'ui://mimi-office/panel-live-v1.html'
const legacyUri = /^ui:\/\/mimi-office\/panel-v[1-7]\.html$/
const uiType = 'text/html;profile=mcp-app'
const defaultPreviewPort = 42587
const serverInfo = { name: 'mimi-office', version: bundledVersion }
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
const source = { type: 'string', description: 'Точный ID чата Codex. Для текущего чата возьми CODEX_THREAD_ID.' }
const readSchema = { type: 'object', additionalProperties: false, properties: { session: source } }
const tools = [
  { name: 'open_office', title: 'Открыть офис Мими', description: 'Показывает панель выбранного чата. Передай текущий CODEX_THREAD_ID для закрепления.',
    inputSchema: readSchema, annotations: readOnly, _meta: { ui: { resourceUri: uri }, 'openai/outputTemplate': uri } },
  { name: 'office_snapshot', title: 'Статусы офиса Мими', description: 'Читает статусы и адрес панели переданного чата. Без ID возвращает список чатов для выбора.',
    inputSchema: readSchema, annotations: readOnly, _meta: { ui: { visibility: ['model', 'app'] }, 'openai/widgetAccessible': true } },
  { name: 'office_visual', title: 'Визуал офиса Мими', description: 'Получает установленную версию панели для её обновления.',
    inputSchema: { type: 'object', additionalProperties: false }, annotations: readOnly,
    _meta: { ui: { visibility: ['app'] }, 'openai/widgetAccessible': true } },
  { name: 'office_workspace', title: 'Подготовить рабочую папку чата', description: 'Возвращает пути к документам и адрес панели текущего чата. При первом запуске создаёт именованную папку в AIWORK, при повторном сохраняет правки.',
    annotations: { ...readOnly, readOnlyHint: false },
    inputSchema: { ...readSchema, required: ['session'], properties: { ...readSchema.properties,
      title: { type: 'string', maxLength: 160, description: 'Короткое человеческое название задачи при первом запуске.' },
    } } },
  { name: 'office_update', title: 'Обновить статус офиса Мими', description: 'Отмечает фазу, блокер, приёмку или передачу работы в текущей сессии.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: { type: 'object', additionalProperties: false, required: ['session'], properties: {
      session: source, agentId: { type: 'string', description: 'ID из office_snapshot. lead — Мими.' },
      pose: { type: 'string', enum: POSES }, note: { type: 'string', maxLength: 150 },
      phase: { type: 'string', maxLength: 65 }, done: { type: 'integer', minimum: 0 }, total: { type: 'integer', minimum: 0 },
      review: { type: 'string', enum: ['start'], description: 'Открывает проверку Нэми для новой задачи или обновлённого результата.' },
      handoff: { type: 'object', additionalProperties: false, required: ['from', 'to', 'purpose'], properties: {
        from: { type: 'string', description: 'ID исполнителя, передающего работу.' },
        to: { type: 'string', description: 'ID получателя из той же сессии.' },
        purpose: { type: 'string', enum: HANDOFF_PURPOSES },
      } },
    } } },
]
const resource = { uri, name: 'Офис Мими', mimeType: uiType }

export function officePage() {
  return currentPanel().html
}

function snapshotForPanel(session) {
  return { ...officeSnapshot(session), uiVersion: currentPanel().version }
}

function browserUrl(session) {
  const port = previewPort(process.env.MIMI_OFFICE_PREVIEW_PORT ?? defaultPreviewPort) || defaultPreviewPort
  const url = new URL('http://127.0.0.1:' + port + '/')
  if (session) url.searchParams.set('session', session)
  return url.href
}

function format(snapshot) {
  const desks = snapshot.desks.filter(desk => desk.agentId)
  const summary = !snapshot.session ? 'Выбери чат для офиса.' :
    desks.length ? desks.map(desk => desk.name + ': ' + desk.pose).join(', ') : 'Офис Мими ждёт событий выбранного чата.'
  const review = snapshot.review ? '\nСтатус проверки Нэми — ' + snapshot.review : ''
  return { structuredContent: snapshot, content: [{ type: 'text', text: summary + review }] }
}

function callTool(name, args) {
  try {
    if (name === 'open_office' || name === 'office_snapshot') {
      const snapshot = snapshotForPanel(args.session)
      return format({ ...snapshot, browserUrl: browserUrl(snapshot.session) })
    }
    if (name === 'office_visual') return { structuredContent: currentPanel(), content: [] }
    if (name === 'office_workspace') {
      const workspace = prepareWorkspace(args.session, args.title)
      const url = browserUrl(workspace.session)
      const text = [workspace.directory, workspace.instructions, workspace.specification, workspace.plan, workspace.progress, url].join('\n')
      return { structuredContent: { ...workspace, browserUrl: url }, content: [{ type: 'text', text }] }
    }
    if (name === 'office_update') return format(updateOffice(args))
    throw new Error('Неизвестный инструмент.')
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: error.message }] }
  }
}

function rpc(method, params) {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: ['2025-03-26', '2025-06-18', '2025-11-25'].includes(params.protocolVersion) ? params.protocolVersion : '2025-11-25',
        capabilities: { tools: {}, resources: {} }, serverInfo,
      }
    case 'ping': return {}
    case 'tools/list': return { tools }
    case 'tools/call': return callTool(params.name, params.arguments ?? {})
    case 'resources/list': return { resources: [resource] }
    case 'resources/templates/list': return { resourceTemplates: [] }
    case 'resources/read':
      if (params.uri !== uri && !legacyUri.test(params.uri)) throw Object.assign(new Error('Нет такого ресурса.'), { code: -32002 })
      return { contents: [{ uri: params.uri, mimeType: uiType, text: officePage(), _meta: {
        ui: { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: false },
        'openai/widgetCSP': { connect_domains: [], resource_domains: [] },
      } }] }
    case 'prompts/list': return { prompts: [] }
    default: throw Object.assign(new Error('Метод не поддерживается.'), { code: -32601 })
  }
}

function stdio() {
  const io = createInterface({ input: process.stdin, crlfDelay: Infinity })
  io.on('line', line => {
    let incoming
    try { incoming = JSON.parse(line) } catch { return }
    if (!incoming || incoming.jsonrpc !== '2.0' || !Object.hasOwn(incoming, 'id')) return
    const reply = { jsonrpc: '2.0', id: incoming.id }
    try { reply.result = rpc(incoming.method, incoming.params ?? {}) } catch (error) {
      reply.error = { code: error.code ?? -32603, message: error.message }
    }
    process.stdout.write(JSON.stringify(reply) + '\n')
  })
}

function previewPort(value) {
  const port = Number(value)
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Некорректный порт панели офиса.')
  return port
}

function redirectPreview(port, origin) {
  const alias = createServer((request, response) => {
    const host = '127.0.0.1:' + alias.address().port
    response.setHeader('Cache-Control', 'no-store')
    if (request.headers.host !== host) return response.writeHead(403).end()
    if (request.method !== 'GET') return response.writeHead(405).end()
    const url = new URL(request.url, 'http://' + host)
    if (url.origin !== 'http://' + host) return response.writeHead(400).end()
    response.writeHead(307, { Location: origin + url.pathname + url.search }).end()
  })
  alias.listen(port, '127.0.0.1', () => {
    process.stdout.write('Redirect http://127.0.0.1:' + alias.address().port + '/ → ' + origin + '/\n')
  })
}

async function useExistingPreview(error, port) {
  if (error.code === 'EADDRINUSE') {
    const origin = 'http://127.0.0.1:' + port
    try {
      const response = await fetch(origin + '/snapshot', { redirect: 'error', signal: AbortSignal.timeout(1500) })
      if (response.ok && (await response.json()).service === serverInfo.name) {
        process.stdout.write(origin + '/\n')
        return
      }
    } catch {
      // The occupied port might belong to another application.
    }
  }
  process.stderr.write('Не удалось запустить панель Мими: ' + error.message + '\n')
  process.exitCode = 1
}

function preview() {
  const port = previewPort(process.env.MIMI_OFFICE_PREVIEW_PORT ?? defaultPreviewPort)
  const aliasPort = process.env.MIMI_OFFICE_PREVIEW_ALIAS_PORT
  const legacy = aliasPort === undefined ? null : previewPort(aliasPort)
  if (port && port === legacy) throw new Error('Порт прежней панели совпадает с текущим.')
  const server = createServer((request, response) => {
    const host = '127.0.0.1:' + server.address().port
    if (request.headers.host !== host) {
      response.writeHead(403).end()
      return
    }
    const url = new URL(request.url, 'http://' + host)
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    if (request.method !== 'GET') {
      response.writeHead(405).end()
    } else if (url.pathname === '/') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(officePage())
    } else if (url.pathname === '/visual-version') {
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(currentPanel().version)
    } else if (url.pathname === '/snapshot') {
      try {
        const snapshot = snapshotForPanel(url.searchParams.get('session'))
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ...snapshot, service: serverInfo.name }))
      } catch {
        response.writeHead(400).end()
      }
    } else response.writeHead(404).end()
  })
  server.once('error', error => void useExistingPreview(error, port))
  server.listen(port, '127.0.0.1', () => {
    const origin = 'http://127.0.0.1:' + server.address().port
    process.stdout.write(origin + '/\n')
    if (legacy !== null) redirectPreview(legacy, origin)
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--preview')) preview()
  else stdio()
}
