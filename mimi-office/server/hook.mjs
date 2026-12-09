import { readFileSync } from 'node:fs'
import { handleHook } from './office.mjs'
let event
try {
  event = JSON.parse(readFileSync(0, 'utf8'))
  handleHook(event)
} catch (error) {
  // A read-only monitor must never block the agent when telemetry is unavailable.
  process.stderr.write('Офис Мими: событие статуса не сохранено.\n')
}
if (event?.hook_event_name === 'Stop' || event?.hook_event_name === 'SubagentStop') {
  process.stdout.write('{}\n')
}
