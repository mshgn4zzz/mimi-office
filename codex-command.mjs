import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'

// npm's Windows entry point is a .cmd shim. Run its Node entry directly.
export function codexCommand(args) {
  if (process.env.MIMI_CODEX_BIN) return [process.env.MIMI_CODEX_BIN, args]
  if (process.platform !== 'win32') return ['codex', args]
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    const path = directory.replace(/^"|"$/g, '')
    if (!path) continue
    const executable = join(path, 'codex.exe')
    if (existsSync(executable)) return [executable, args]
    const npmEntry = join(path, 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
    if (existsSync(npmEntry)) return [process.execPath, [npmEntry, ...args]]
  }
  return ['codex.exe', args]
}
