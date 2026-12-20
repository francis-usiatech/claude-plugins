// usiatech-engineering: SessionStart hook (ESP-179). Warns when a repo's copied CI scripts (.github/scripts) differ
// from the running plugin's templates, so an upgrade isn't left half done. Advice only: it never blocks. A repo
// without the kit gets nothing, and scripts of its own are ignored. Line endings don't count. The workflow file isn't
// compared, since setup edits its branch list. Node built-ins only.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMainModule } from '../../templates/github/scripts/main-module.mjs'

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const TEMPLATES = path.join(PLUGIN_ROOT, 'templates', 'github', 'scripts')
// Either of these means the repo installed the kit.
const KIT_MARKERS = ['governance-gate.mjs', 'governance-rules.mjs']

const read = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n')

/** The warning for the project at `root`, or null when its copy matches or it has no copy. */
const driftWarning = (root) => {
  const copies = path.join(root, '.github', 'scripts')
  if (!KIT_MARKERS.some((name) => existsSync(path.join(copies, name)))) return null
  const changed = []
  const missing = []
  for (const name of readdirSync(TEMPLATES).filter((n) => n.endsWith('.mjs')).sort()) {
    const copy = path.join(copies, name)
    if (!existsSync(copy)) missing.push(name)
    else if (read(copy) !== read(path.join(TEMPLATES, name))) changed.push(name)
  }
  if (!changed.length && !missing.length) return null
  const { version } = JSON.parse(readFileSync(path.join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'), 'utf8'))
  const parts = [changed.length && `changed: ${changed.join(', ')}`, missing.length && `missing: ${missing.join(', ')}`].filter(Boolean)
  return `The CI scripts in .github/scripts differ from plugin ${version} (${parts.join('; ')}). If the plugin is newer, copy templates/github/ again and commit the scripts and workflow to the base branch first.`
}

const main = async () => {
  let message = null
  try {
    let raw = ''
    for await (const chunk of process.stdin) raw += chunk
    const input = JSON.parse(raw)
    if (input.source === 'compact') return
    message = driftWarning(process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd())
  } catch (e) {
    message = `The CI scripts could not be compared with the plugin's: ${e.message}`
  }
  if (message) process.stdout.write(JSON.stringify({ systemMessage: `usiatech-engineering: ${message}`, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: message } }))
}

if (isMainModule(import.meta.url)) main()
