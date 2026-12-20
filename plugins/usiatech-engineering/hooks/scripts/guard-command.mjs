// The guard's decisions about shell commands. governance-policy.mjs is the public entry (ESP-180).
import path from 'node:path'
import {
  matchAny, escapeRegExp, DENY_COMMANDS, DROP_DATABASE_RULE, ASK_COMMANDS, BRANCH_DELETE_RULE, RECURSIVE_DELETE_RULE,
  GIT_PREFIX, COMMAND_SETTINGS,
} from '../../templates/github/scripts/governance-rules.mjs'
import { CASE_INSENSITIVE_FS, NEVER_TRUSTED_DELETE_SEGMENTS, decision, fixed, bySetting } from './guard-config.mjs'
import { realOf } from './guard-edit.mjs'
import { tokenAt } from './shell-tokens.mjs'

// A branch is targeted when it appears as a whole refspec token: `origin main`, `HEAD:main`, `refs/heads/main`,
// optionally quoted (`"main"`, `HEAD:"main"`). Forced refspecs (`+main`) fall through to the force-push ask rule.
// A quoted push option that equals the branch name (`-m "main"`) also matches; that only adds a prompt.
const pushTargets = (cmd, branch) =>
  new RegExp(String.raw`${GIT_PREFIX}push\b[^;&|]*(\s["']?|:["']?|refs/heads/)${escapeRegExp(branch)}["']?(?=\s|$|[;&|])`).test(cmd)

const SNAPSHOT_COMMAND = /usiatech-governance|bash-wf-/i
// ESP-110 item 5: some rules are quadratic, and a guard timeout fails open, so a longer command is asked unchecked.
const MAX_COMMAND_CHARS = 16 * 1024
// Over this (after squeezing space padding, as denyPieces does), even the pieces and decoded forms are too many to
// check in time, so the command is denied unchecked: asking would let other padding turn a deny into an ask.
const MAX_TOTAL_CHARS = 64 * MAX_COMMAND_CHARS
// ESP-110 item 9: the command as the shell reads it, without backtick, caret or backslash escapes, quotes or a .exe
// suffix, so `--no-ver`ify`, `'--for''ce'`, cmd's `r^d` and `git.exe` match like the plain spelling.
const unescaped = (cmd) => cmd.replace(/[`'"^]|\\(?=[a-z])|(?<=\w)\.exe\b/gi, '')

// ESP-113 item 6: a longer command is still checked for denies, in pieces of up to 4 KB cut before ; & or a line
// break (the rules don't reach past those), so padding can't hide one; it is then asked whatever the result.
// shortcut: a single part over 4 KB is skipped unchecked; split it further if that is ever used to hide a delete.
const MAX_PART_CHARS = 4 * 1024
// Runs of spaces or tabs don't change what a rule matches, so padding made of them is squeezed out first.
const squeezeSpaces = (c) => c.replace(/[ \t]{2,}/g, ' ')
const denyPieces = (c) => {
  if (c.length <= MAX_COMMAND_CHARS) return [c]
  const squeezed = squeezeSpaces(c)
  if (squeezed.length <= MAX_COMMAND_CHARS) return [squeezed]
  const pieces = []
  let piece = ''
  for (const part of squeezed.split(/(?=[;&\n])/)) {
    const fits = part.length <= MAX_PART_CHARS
    if (piece && (!fits || piece.length + part.length > MAX_PART_CHARS)) {
      pieces.push(piece)
      piece = ''
    }
    if (fits) piece += part
  }
  return piece ? [...pieces, piece] : pieces
}

// ESP-113 item 9: the text of each `-EncodedCommand` (any prefix of the name, or -ec) in a command that names
// PowerShell, or null for one the guard can't read: a value built at run time, or base64 that isn't clean UTF-16 text.
// The flag is looked for anywhere, so another tool's -e in the same command fails closed (asked). PowerShell also
// takes -- and dash characters as the flag prefix, a quoted value may hold whitespace (base64 decoding skips it),
// and a decoded text is read again for its own encoded command, up to MAX_ENCODED_DEPTH levels, then asked.
// The value is read in a lookahead, so another -e flag (`-ep -e …`) doesn't swallow the encoded flag as its value.
// A flag may also be a group or array element, ended by `,`, `;`, `)` or the next group: `@('-e';'…')`, `('-e')('…')`.
const ENCODED_FLAG = /[\s(,;](?:--?|[\/–—―])(e[a-z]*)(?=(\)?\s*[,;(]\s*|\)?\s+|:)("[^"]*"|'[^']*'|[^\s;&|),]*))/gi
// ESP-125: what makes a value one PowerShell builds at run time, by how it is quoted (cmd expands %VAR% in any quotes).
// In the unescaped form the quotes are gone, so a "(" there may have been quoted text; a group is still caught by
// its separator, and the command as written is checked with "(" too.
// Security review: bash drops a backslash before any character (and a line break after one), so a backslash outside
// single quotes can turn text that isn't base64 into base64 PowerShell runs.
// Code review: cmd with /v:on also expands !VAR!, in any quotes.
const runTimeValue = (raw, quotesKept) => (raw.startsWith("'") ? /[%!]/ : raw.startsWith('"') ? /[$`%!\\]/ : quotesKept ? /[$`%!(@{[<*?\\]/ : /[$`%!@{[<*?\\]/).test(raw)
const MAX_ENCODED_DEPTH = 3
const encodedCommands = (cmd, depth = 0, quotesKept = true) => {
  if (!/\b(?:powershell|pwsh)\b/i.test(cmd)) return []
  const values = [...cmd.matchAll(ENCODED_FLAG)]
    .filter(([, flag]) => 'encodedcommand'.startsWith(flag.toLowerCase()) || flag.toLowerCase() === 'ec')
    .map(([, , sep, raw]) => ({ raw, grouped: /[(),;]/.test(sep), b64: raw.replace(/^["']|["']$/g, '').replace(/\s+/g, '') }))
  if (values.length && depth >= MAX_ENCODED_DEPTH) return [null]
  return values.flatMap(({ raw, grouped, b64 }) => {
    // ESP-125: PowerShell refuses a literal value that isn't base64 (another tool's -e, such as node -e "…"), so it
    // runs nothing. A value built at run time, or one inside a group or array expression, can't be read: asked.
    if (!/^[a-z0-9+/]+={0,2}$/i.test(b64) || b64.length % 4) return grouped || runTimeValue(raw, quotesKept) ? [null] : []
    const bytes = Buffer.from(b64, 'base64')
    const text = bytes.toString('utf16le')
    if (bytes.length % 2 || /[\u0000-\u0008\u000e-\u001f�\ud800-\udfff]/.test(text)) return [null]
    return [text, ...encodedCommands(text, depth + 1), ...encodedCommands(unescaped(text), depth + 1, false)]
  })
}

// ESP-125: text no command runs is blanked before the command rules, so a word in a commit message, a note written
// with cat or a search pattern doesn't match them: the body of a quoted-delimiter heredoc fed to cat or tee (not
// piped), a `"$(cat <<'X' … X)"` git commit/tag or gh message, and the quoted arguments of a search command. Quotes,
// escapes and heredocs are read as the shell reads them. Anything the scan can't read leaves the command unchanged,
// so the rules see all of it: a backtick, any other $( or ${, an unquoted #, $' or $", <( or >(, a PowerShell
// here-string or --%, an unquoted-delimiter or unterminated heredoc, or a command that could redefine a name.
const SEARCH_WORDS = ['grep', 'egrep', 'fgrep', 'rg', 'select-string', 'sls', 'findstr']
const HEREDOC_WRITERS = ['cat', 'tee']
// rg --pre and --hostname-bin run a program, so that is no search; the rest could make "grep" or "cat" run something
// else.
const REDEFINES = /\b(?:alias|function|filter|set-alias|new-alias|sal|nal|enable|hash)\b|\w\s*\(\s*\)|\bpath\s*\+?=|\$env:path|--(?:pre|hostname-bin)\b/i
// A heredoc written where it runs later (a git or husky hook, a shell startup file, agent or editor config that runs
// commands, a home or system folder, any absolute path or any variable) stays visible.
const RUNS_LATER = /\.git\b|\bhooks\b|\.husky\b|\.claude\b|\.mcp\.json|\.vscode\b|\.envrc|\b(?:claude|agents)\.md\b|~|\$|(?:^|[\s"'=>&])(?:[\\/]|[a-z]:[\\/])|(?:^|[\s/])\.(?:bash|zsh|profile|config|git)/i
// Security re-review: a write target bash expands (a glob, a brace list, an extglob) can name a hooks folder that
// RUNS_LATER doesn't see as written; a cd with no folder, "-" or "..", or a path through "..", can leave the project.
const EXPANSION = /[*?[]|\{\S|[^\s;&|(<>]\(/
const LEAVES_FOLDER = /(?:^|[;&|(){}\n])[ \t]*cd(?:[ \t]*(?=$|[;&|)}\n])|[ \t]+-)|(?:^|[\s=>&/])\.\.(?=[\\/\s;&|)]|$)/
// Output sent nowhere (/dev/null, PowerShell's $null, or another stream) isn't a write. `>&file` is: bash sends both
// streams to the file.
const DISCARDED_OUTPUT = /\d*>>?[ \t]*(?:\/dev\/null|\$null)(?=[\s;&|)]|$)|\d*>&(?:\d+|-)(?=[\s;&|)]|$)/gi
// The simple command before a message heredoc: its text from the command start up to the opening quote.
const MESSAGE_COMMAND = new RegExp(String.raw`^\s*(?:${GIT_PREFIX}(?:commit|tag)\b[^;&|\n]*\s(?:-[a-z]*m|--message)|gh\s+(?:pr|issue|release)\s+(?:create|edit|comment|review)\b[^;&|\n]*\s(?:-[bt]|--body|--title|--notes))(?:=|\s+)$`, 'i')
// Governance and silent-failure reviews: a heredoc body stays unless every command beside it is one that can't run
// the file it wrote (any other program, such as psql -f, awk -f or go run, might).
// git is not one: bisect run, -c core.pager, submodule foreach and hooksPath all run a file.
const QUIET_COMMANDS = ['cat', 'tee', 'echo', 'printf', 'cd', 'pwd', 'ls', 'mkdir', 'touch', 'wc', 'head', 'tail', 'diff', 'true', 'test']
// Security re-review: beside a message, git and gh may also run, but only commands that can't run the message
// (git log | sh, git -c core.pager=sh log or git push --receive-pack could). git takes any unique prefix of a long
// option, so --e, --u and --rece are --exec, --upload-pack and --receive-pack.
const MESSAGE_PEERS = new RegExp(String.raw`^\s*(?:${GIT_PREFIX}(?:add|commit|push|status|tag)\b|gh\s+(?:pr|issue|release)\s+(?:create|edit|comment|review)\b)`, 'i')
const RUNS_PROGRAM = /(?:^|\s)(?:-c|--(?:e|u|rece|config-env))/
// Security review: PowerShell also reads typographic quotes as quotes; the scan only knows the ASCII ones.
const TYPOGRAPHIC_QUOTES = /[‘-„]/
// Security re-review: the delimiter is the whole word after <<, so a quoted part must end it, and a backslash, $ or
// backtick in it is read differently by bash (`<<'EOF'x` ends at EOFx, `<<"E\\"` at E\). Anything else fails closed.
const DELIMITER = String.raw`(?:'([^'\n]+)'|"([^"\\$` + '`' + String.raw`\n]+)"|\\([^\s;&|<>()'"\\$` + '`' + String.raw`]+))`
const HEREDOC_OP = new RegExp(String.raw`<<(-?)[ \t]*${DELIMITER}(?=[ \t\n;&|<>()]|$)`, 'y')
const MESSAGE_OP = new RegExp(String.raw`\$\([ \t]*cat[ \t]+<<(-?)[ \t]*${DELIMITER}[ \t]*\n`, 'y')
const MESSAGE_END = /\n[ \t]*\)"/y
const WORD = /[A-Za-z][\w.-]*/y
// Security re-review: (( is arithmetic in bash, so a heredoc operator inside it is no heredoc.
const UNREADABLE = ['`', '$(', '${', '$[', "$'", '$"', '<(', '>(', '((', "@'", '@"', '--%', '<#']
// A quoted redirect target is a file name the env-file and snapshot checks need to see, never a search pattern.
const REDIRECT_BEFORE = /[<>][ \t]*$/
// { and } open or close a command group only as words of their own; attached to text they are part of a word.
const groupBrace = (cmd, i) => /[\s;&|()]/.test(cmd[i - 1] ?? ' ') && /[\s;&|()]/.test(cmd[i + 1] ?? ' ')

// The heredoc body starting at `from`: where its terminator line starts and ends, or null if there is none.
// Security re-review: inside $( ) bash also ends the body at a line that starts with the delimiter and holds a ")"
// (`EOF)"; …`), so any line that starts with the delimiter without being it fails closed.
const heredocBody = (cmd, from, { delim, strip }) => {
  for (let pos = from; ;) {
    const eol = cmd.indexOf('\n', pos) === -1 ? cmd.length : cmd.indexOf('\n', pos)
    const line = strip ? cmd.slice(pos, eol).replace(/^\t+/, '') : cmd.slice(pos, eol)
    if (line === delim) return { terminator: pos, end: eol }
    if (line.startsWith(delim)) return null
    if (eol === cmd.length) return null
    pos = eol + 1
  }
}

const sticky = (re, cmd, at) => {
  re.lastIndex = at
  return re.exec(cmd)
}

// A `"$(cat <<'X' … X)"` message at `at` (the $), quoted from `quote`: its blanked text and the end of the closing
// quote, or null. The body stays when it starts with "-": an option before -m that takes a value (git commit -F -m)
// would leave it as an argument of its own, read as an option such as --no-verify. Leading space counts, since <<-
// strips tabs.
const messageHeredoc = (cmd, at, quote, cmdStart) => {
  const op = MESSAGE_COMMAND.test(cmd.slice(cmdStart, quote)) && sticky(MESSAGE_OP, cmd, at)
  if (!op) return null
  const from = at + op[0].length
  const body = heredocBody(cmd, from, { delim: op[2] ?? op[3] ?? op[4], strip: op[1] === '-' })
  const close = body && sticky(MESSAGE_END, cmd, body.end)
  if (!close) return null
  const kept = /^\s*-/.test(cmd.slice(from, body.terminator)) ? cmd.slice(from, body.terminator) : ''
  return { text: `${op[0]}${kept}${cmd.slice(body.terminator, body.end)}${close[0]}`, end: body.end + close[0].length }
}

// Governance review: Claude Code keeps the shell's folder between calls, so a cd in an earlier call can move a
// heredoc write into a hooks folder or out of the project. The hook input's cwd says where the shell is.
// Code review: the project folder stays put when Claude enters a worktree under .claude/worktrees, so the worktree
// itself is not read as .claude config; what is inside it still is.
const shellOutsideQuietFolder = (cwd, root, p) => {
  if (typeof cwd !== 'string' || !cwd) return false
  const rel = p.relative(root, cwd)
  const inWorktree = rel.split(p.sep).join('/').replace(/^\.claude\/worktrees\/[^/]+(?:\/|$)/, '')
  return rel.startsWith('..') || p.isAbsolute(rel) || RUNS_LATER.test(inWorktree)
}

// Security re-review: a command beside blanked text must be one that can't run it. Search output piped to sh, or
// PowerShell's iex, & and . on it, would run the pattern.
const quietPeer = ({ word, text }, blankedBody) => QUIET_COMMANDS.includes(word) || SEARCH_WORDS.includes(word) ||
  (!blankedBody && MESSAGE_PEERS.test(text) && !RUNS_PROGRAM.test(text))

// The command with data text blanked, or the command unchanged when the scan can't read it.
export const withoutDataText = (cmd, tool, shellMoved = false) => {
  const bash = tool === 'Bash'
  // Security re-review: quotes and backslashes split a word only for the eye (rg --pr'e'=… is --pre).
  if (cmd.length > MAX_COMMAND_CHARS || [cmd, cmd.replace(/['"\\]/g, '')].some((c) => REDEFINES.test(c)) || (!bash && TYPOGRAPHIC_QUOTES.test(cmd))) return cmd
  const commands = [] // every simple command's first word and text, to check what runs beside blanked text
  let out = ''
  let cmdStart = 0
  let commandOut = 0 // where the current simple command starts in out
  let word = null // the current simple command's first word, '' when it isn't a plain word
  const heredocs = []
  let blankedBody = false
  let blankedOther = false // a search argument or a message
  scan: for (let i = 0; i < cmd.length;) {
    const ch = cmd[i]
    const token = tokenAt(cmd, i, bash)
    const search = SEARCH_WORDS.includes(word)
    if (token.type === 'single') {
      if (!token.closed) return cmd
      const blank = search && !REDIRECT_BEFORE.test(out)
      blankedOther ||= blank
      out += blank ? "''" : cmd.slice(i, token.end)
      word ??= ''
      i = token.end
      continue
    }
    if (token.type === 'double') {
      // A message heredoc may hold quotes of its own, so it is read before the quote's end is looked at.
      if (bash && cmd.startsWith('$(', i + 1)) {
        const message = messageHeredoc(cmd, i + 1, i, cmdStart)
        if (!message) return cmd
        out += `"${message.text}`
        blankedOther = true
        word ??= ''
        i = message.end
        continue scan
      }
      if (!token.closed) return cmd
      const body = cmd.slice(i + 1, token.end - 1)
      // What expands is looked for without the escaped characters, which Bash reads as text.
      const bare = bash ? body.replace(/\\[\s\S]/g, '_') : body
      if (/`|\$\{|\$\(/.test(bare)) return cmd
      const blank = search && !body.includes('$') && !(bash && body.includes('\\')) && !REDIRECT_BEFORE.test(out)
      blankedOther ||= blank
      out += blank ? '""' : cmd.slice(i, token.end)
      word ??= ''
      i = token.end
      continue
    }
    if (UNREADABLE.some((s) => cmd.startsWith(s, i))) return cmd
    // Security re-review: PowerShell also starts a comment after , and {, so any unquoted # there fails closed.
    if (ch === '#' && (!bash || i === 0 || /[\s;&|()]/.test(cmd[i - 1]))) return cmd
    if (token.type === 'escape') {
      out += cmd.slice(i, token.end)
      word ??= ''
      i = token.end
      continue
    }
    if (token.type === 'herestring') {
      out += '<<<'
      i = token.end
      continue
    }
    if (token.type === 'heredoc') {
      const op = bash && sticky(HEREDOC_OP, cmd, i)
      if (!op) return cmd
      const eol = cmd.indexOf('\n', i) === -1 ? cmd.length : cmd.indexOf('\n', i)
      const blank = HEREDOC_WRITERS.includes(word) && !RUNS_LATER.test(cmd.slice(cmdStart, eol))
      heredocs.push({ delim: op[2] ?? op[3] ?? op[4], strip: op[1] === '-', blank })
      out += op[0]
      i += op[0].length
      continue
    }
    // A pipe hands the heredoc text to the next command, which may run it.
    if (ch === '|') heredocs.forEach((h) => { h.blank = false })
    if (ch === '\n' && heredocs.length) {
      out += ch
      i++
      for (const h of heredocs.splice(0)) {
        const body = heredocBody(cmd, i, h)
        if (!body) return cmd
        blankedBody ||= h.blank
        out += `${h.blank ? '' : cmd.slice(i, body.terminator)}${cmd.slice(body.terminator, body.end)}`
        i = body.end
      }
      continue
    }
    // The & of a redirect (>&2, <&3, &>file) is part of the same command.
    // Security re-review: an escaped \> is text, so the & after it still ends the command.
    const redirect = ch === '&' && ((/[<>]/.test(cmd[i - 1] ?? '') && cmd[i - 2] !== '\\') || cmd[i + 1] === '>')
    // Security re-review: in PowerShell any { opens a script block, which a parameter bound from the pipeline runs.
    if ((/[;&|\n()]/.test(ch) && !redirect) || (/[{}]/.test(ch) && (!bash || groupBrace(cmd, i)))) {
      if (word !== null) commands.push({ word, text: out.slice(commandOut) })
      // PowerShell's & (not &&) runs whatever follows it.
      if (!bash && ch === '&' && cmd[i - 1] !== '&' && cmd[i + 1] !== '&') commands.push({ word: '', text: ch })
      out += ch
      i++
      word = null
      cmdStart = i
      commandOut = out.length
      continue
    }
    if (word === null && !/\s/.test(ch)) {
      const name = sticky(WORD, cmd, i)
      const after = name && cmd[i + name[0].length]
      word = name && (after === undefined || /[\s;&|()<>]/.test(after)) ? name[0].toLowerCase().replace(/\.exe$/, '') : ''
      if (name) {
        out += name[0]
        i += name[0].length
        continue
      }
    }
    out += ch
    i++
  }
  if (word !== null) commands.push({ word, text: out.slice(commandOut) })
  if (heredocs.length) return cmd
  if (!blankedBody && !blankedOther) return out
  if (!commands.every((c) => quietPeer(c, blankedBody))) return cmd
  const writes = blankedBody || commands.some((c) => c.word === 'tee') || />/.test(out.replace(DISCARDED_OUTPUT, ''))
  // The whole command, not only the heredoc's own: an earlier cd can move the write into a hooks or system folder.
  // Read with quotes and backslashes gone too, as bash reads `.hus''ky` or `\/usr`.
  const unquoted = out.replace(/['"\\]/g, '')
  return writes && (shellMoved || RUNS_LATER.test(out) || RUNS_LATER.test(unquoted) || EXPANSION.test(out) || LEAVES_FOLDER.test(unquoted)) ? cmd : out
}

// ESP-70: the database-drop deny skips a command made only of read-only commands, where the phrase can only be data:
// a search, a display command that writes nothing, or git log, grep, show or diff with listed options only. Any other
// program might run SQL, so it keeps the deny. The split fails closed: a $, a backtick, an escape outside quotes, a
// line break, a comment, a heredoc or input redirect, a write, a variable assignment, an unquoted wildcard, or a
// PowerShell block, group or call keeps the deny too.
// The quiet commands, less those that write a file or change the folder.
// ESP-151: sleep too, so a wait loop reads as read-only.
const READ_ONLY_WORDS = [...SEARCH_WORDS, ...QUIET_COMMANDS.filter((w) => !['tee', 'cd', 'mkdir', 'touch'].includes(w)), 'sleep']
// ESP-151: bash loop and if keywords start a simple command without running anything; the split already ends a
// command at each ";", so `until test -f x; do sleep 1; done` is read as `test -f x`, `sleep 1` and nothing.
const BASH_KEYWORDS = ['until', 'while', 'do', 'done', 'if', 'then', 'elif', 'else', 'fi', '!']
// Full names only, since git takes any unique prefix of a long option. -O (open files in a pager), --output and
// --ext-diff are not listed, nor is any global option before the subcommand.
const GIT_FLAGS = ['-i', '-E', '-F', '-P', '-n', '-l', '-w', '-v', '-h', '-H', '-p', '--all', '--oneline', '--stat',
  '--name-only', '--name-status', '--ignore-case', '--regexp-ignore-case', '--fixed-strings', '--extended-regexp',
  '--perl-regexp', '--line-number', '--files-with-matches', '--all-match', '--invert-grep', '--no-merges', '--reverse',
  '--cached', '--patch', '--word-regexp', '--invert-match']
// Per subcommand: `values` always take a value, as the next word or attached; `equals` take one only after "=".
// An option that may take no value can't skip the next word, or that word could be -O or --output: in git grep -G
// is --basic-regexp, and a bare --pretty is valid in log and show.
const LOG_VALUES = ['-n', '-S', '-G', '--grep', '--author', '--committer', '--since', '--until', '--max-count']
const GIT_READS = {
  log: { values: LOG_VALUES, equals: ['--format', '--pretty'] },
  show: { values: LOG_VALUES, equals: ['--format', '--pretty'] },
  grep: { values: ['-e', '--max-count'], equals: [] },
  diff: { values: ['-S', '-G'], equals: [] },
}
// Output thrown away (>/dev/null, 2>&1) is not a write: DISCARDED_OUTPUT, read where the split stands.
const DISCARD_AT = new RegExp(`^(?:${DISCARDED_OUTPUT.source})`, 'i')

const readOnlyGit = (args) => {
  const read = Object.hasOwn(GIT_READS, args[0]) && GIT_READS[args[0]]
  if (!read) return false
  for (let i = 1; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--') return true
    // Values first: -n is a flag in git grep but takes the count in log and show.
    if (read.values.includes(arg)) { i++; continue }
    if (!arg.startsWith('-') || GIT_FLAGS.includes(arg) || /^-\d+$/.test(arg)) continue
    if (/^-[^-]./.test(arg) && read.values.includes(arg.slice(0, 2))) continue
    if (arg.startsWith('--') && arg.includes('=') && [...read.values, ...read.equals].includes(arg.slice(0, arg.indexOf('=')))) continue
    return false
  }
  return true
}

const readOnlySimple = (allWords, bash) => {
  const start = bash ? allWords.findIndex((w) => !BASH_KEYWORDS.includes(w)) : 0
  const words = start === -1 ? [] : allWords.slice(start)
  if (!words.length) return true
  // A variable assignment before a command (GIT_PAGER=… git log) is a first word with "=", which no listed name has.
  const name = words[0].toLowerCase().replace(/\.exe$/, '')
  return name === 'git' ? readOnlyGit(words.slice(1)) : READ_ONLY_WORDS.includes(name)
}

// The command split into simple commands of unquoted words, or null when the split can't read it.
export const simpleCommands = (cmd, bash) => {
  const commands = [[]]
  let word = null
  const endWord = () => {
    if (word !== null) commands.at(-1).push(word)
    word = null
  }
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i]
    const token = tokenAt(cmd, i, bash)
    if (token.type === 'single' || token.type === 'double') {
      if (!token.closed) return null
      const body = cmd.slice(i + 1, token.end - 1)
      // In bash double quotes a backslash can escape the closing quote; $ and the backtick expand in both shells.
      if (ch === '"' && (/[$`]/.test(body) || (bash && body.includes('\\')))) return null
      // Windows PowerShell 5.1 (and legacy argument passing) rebuilds a native argument with quotes, so a `\"` inside
      // single quotes reaches git as more than one argument.
      if (!bash && /["\\]/.test(body)) return null
      word = (word ?? '') + body
      i = token.end - 1
      continue
    }
    // An escape outside quotes, a heredoc or a here-string can't be split.
    if (token.type !== 'char') return null
    if (ch === ' ' || ch === '\t') { endWord(); continue }
    // PowerShell also splits words on other whitespace (NBSP, vertical tab, form feed, U+2002), so outside quotes
    // only printable ASCII is read.
    if (ch < ' ' || ch > '~') return null
    if (ch === '>') {
      const discard = DISCARD_AT.exec(cmd.slice(i))
      if (!discard || (word !== null && !/^\d+$/.test(word))) return null
      word = null
      i += discard[0].length - 1
      continue
    }
    if (ch === '|' || ch === ';' || (ch === '&' && (bash || cmd[i + 1] === '&')) || (bash && (ch === '(' || ch === ')'))) {
      endWord()
      if ((ch === '|' || ch === '&') && cmd[i + 1] === ch) i++
      commands.push([])
      continue
    }
    // An unquoted wildcard can expand to a file named like an option (`-O<pager>`, `--pre=<program>`).
    if (/[\n\r`$#<{}()&*?[]/.test(ch) || (!bash && ch === '@')) return null
    word = (word ?? '') + ch
  }
  endWord()
  return commands
}

/**
 * Whether every simple command in a Bash or PowerShell command only reads (ESP-70, ADR-0004). It fails closed: any
 * part the split can't read makes it false. The after-Bash check uses it for background commands (ESP-151).
 * @param {string} cmd
 * @param {string} tool 'Bash' or 'PowerShell'
 * @returns {boolean}
 */
export const readOnlyCommand = (cmd, tool) => {
  if (cmd.length > MAX_COMMAND_CHARS || [cmd, cmd.replace(/['"\\]/g, '')].some((c) => REDEFINES.test(c)) || TYPOGRAPHIC_QUOTES.test(cmd)) return false
  const bash = tool === 'Bash'
  const commands = simpleCommands(cmd, bash)
  return commands !== null && commands.every((words) => readOnlySimple(words, bash))
}

// ESP-150: a plain `git branch -d <names>`. git refuses to delete an unmerged branch with a lower-case -d, so it can
// lose no work. Any other option (-D, -f, -r, --force, a cluster such as -df) or a global option before `branch` doesn't count.
const branchDeleteReason = (words) => {
  if (words[0]?.toLowerCase().replace(/\.exe$/, '') !== 'git' || words[1] !== 'branch') return null
  const rest = words.slice(2)
  const flags = rest.filter((w) => w.startsWith('-'))
  const names = rest.filter((w) => !w.startsWith('-'))
  const plain = flags.length > 0 && names.length > 0 && flags.every((f) => f === '-d' || f === '--delete')
  return plain ? 'Merged-branch delete (git branch -d): git refuses to delete a branch that is not merged.' : null
}

// The governance.trustedDeletePaths entry a delete target falls under, or null. The target must be a plain relative
// path with no "." or ".." folder, inside the project once read from the shell folder, and reached through no link or
// junction; a folder below a trusted one is trusted too. Nothing in .git or .claude is.
// A ":" (a drive or a PowerShell provider path such as FileSystem::, Temp: or env:) and a wildcard (PowerShell expands
// one even in quotes, so the checks below would see only the literal text) are never trusted. Nor is a folder name
// ending in "." or a space, which Windows reads without it (".git." is .git).
const trustedDeleteEntry = (target, { root, cwd, p, ic, entries }) => {
  if (!target || p.isAbsolute(target) || /^~|[:\\*?[\]]/.test(target)) return null
  if (target.replace(/^\.\//, '').replace(/\/$/, '').split('/').some((s) => s === '.' || s === '..' || /[. ]$/.test(s))) return null
  const full = p.resolve(cwd, target)
  const rel = p.relative(root, full)
  if (!rel || rel.startsWith('..') || p.isAbsolute(rel)) return null
  try {
    const realRel = p.relative(realOf(root, p), realOf(full, p))
    if (ic ? realRel.toLowerCase() !== rel.toLowerCase() : realRel !== rel) return null
  } catch {
    // realOf throws on a link to a missing target: it can't be shown to stay inside, so it asks.
    return null
  }
  const parts = rel.split(p.sep)
  if (parts.some((s) => NEVER_TRUSTED_DELETE_SEGMENTS.includes(s.toLowerCase()))) return null
  for (let n = parts.length; n > 0; n--) {
    const hit = matchAny(parts.slice(0, n).join('/'), entries, ic)
    if (hit) return hit
  }
  return null
}

// rm (Bash) or a PowerShell delete with only recursive, force or verbose flags, where every target is trusted.
const PS_DELETES = ['remove-item', 'rm', 'ri', 'rmdir', 'rd', 'del', 'erase']
const BASH_DELETE_FLAG = /^-[rRfv]+$|^--(?:recursive|force|verbose)$/
const PS_DELETE_FLAG = /^-(?:recurse|force)$/i
const recursiveDeleteReason = (words, bash, ctx) => {
  const name = words[0]?.toLowerCase().replace(/\.exe$/, '')
  if (!(bash ? name === 'rm' : PS_DELETES.includes(name))) return null
  const targets = []
  let options = true
  for (const w of words.slice(1)) {
    if (options && bash && w === '--') { options = false; continue }
    if (options && w.startsWith('-')) {
      if (!(bash ? BASH_DELETE_FLAG : PS_DELETE_FLAG).test(w)) return null
      continue
    }
    // PowerShell reads a comma as an array, so `src,x/dist` names two folders; it is never trusted.
    if (!bash && w.includes(',')) return null
    targets.push(w)
  }
  const hits = targets.map((t) => trustedDeleteEntry(t, ctx))
  if (!hits.length || hits.includes(null)) return null
  return `Trusted delete path ${[...new Set(hits)].map((h) => JSON.stringify(h)).join(', ')} (governance.trustedDeletePaths).`
}

// ESP-150: the log reason when every simple command is read-only, a plain `git branch -d` or a recursive delete of
// trusted paths, and at least one is a delete; null otherwise. It fails closed like readOnlyCommand.
const trustedDeleteReason = (cmd, tool, ctx) => {
  if (cmd.length > MAX_COMMAND_CHARS || [cmd, cmd.replace(/['"\\]/g, '')].some((c) => REDEFINES.test(c)) || TYPOGRAPHIC_QUOTES.test(cmd)) return null
  const bash = tool === 'Bash'
  const commands = simpleCommands(cmd, bash)
  if (!commands) return null
  const reasons = []
  for (const words of commands) {
    if (readOnlySimple(words, bash)) continue
    const why = branchDeleteReason(words) ?? recursiveDeleteReason(words, bash, ctx)
    if (!why) return null
    reasons.push(why)
  }
  return reasons.length ? [...new Set(reasons)].join(' ') : null
}

// ESP-166: the governance.commands key of each keyed ASK_COMMANDS rule, by its reason. The rest are fixed.
const COMMAND_KEY_BY_REASON = new Map(Object.entries(COMMAND_SETTINGS).map(([key, why]) => [why, key]))

export const decideBash = (cmd, { cfg, gov, repoRules }, git, root, tool, cwd, p = path, ic = CASE_INSENSITIVE_FS, allowed = []) => {
  const commands = gov.settings.commands
  if (squeezeSpaces(cmd).length > MAX_TOTAL_CHARS) return decision('deny', `Blocked: the command is over ${MAX_TOTAL_CHARS / 1024 / 1024} MB, too long for the guard to check. Write it to a script file and run that instead.`, cmd)
  const text = withoutDataText(cmd, tool, shellOutsideQuietFolder(cwd, root, p))
  // The unescaped form too, so a quoted or split flag or name (`'-enc'`, `-e''nc`, `p''owershell`) is still read.
  const encoded = [...encodedCommands(text), ...encodedCommands(unescaped(text), 0, false)]
  const decoded = encoded.filter((t) => t !== null)
  const forms = [text, ...decoded].flatMap((c) => [c, unescaped(c)])
  const matches = (re) => forms.some((c) => new RegExp(re, 'i').test(c))
  const pieces = forms.flatMap(denyPieces)
  for (const rule of [...DENY_COMMANDS, ...repoRules.deny]) {
    const [why, re] = rule
    if (!pieces.some((piece) => new RegExp(re, 'i').test(piece))) continue
    if (rule === DROP_DATABASE_RULE && readOnlyCommand(cmd, tool)) continue
    return decision('deny', `Blocked: ${why}.`, cmd)
  }
  // ESP-166: the command-side fail-closed checks guard the destructive rules, so they are fixed (ADR-0005).
  if (forms.some((c) => c.length > MAX_COMMAND_CHARS)) return fixed('ask', `The command is over ${MAX_COMMAND_CHARS / 1024} KB, too long for the guard to check fully. Confirm it is part of the approved plan.`, cmd)
  if (encoded.includes(null)) return fixed('ask', 'The command has a PowerShell -EncodedCommand the guard could not decode. Confirm it is part of the approved plan.', cmd)
  const protectedBranches = gov.protectedBranches || [cfg.git?.releaseBranch || 'main', 'master']
  const gitAction = forms.map((c) => c.match(new RegExp(String.raw`${GIT_PREFIX}(commit|merge|push)\b`))).find(Boolean)
  if (gitAction) {
    const branch = git.currentBranch(root)
    if (branch && protectedBranches.includes(branch)) {
      const d = bySetting('governance.commands.protectedBranchWork', commands.protectedBranchWork, `Git ${gitAction[1]} while on protected branch "${branch}". Work should happen on a feature branch.`, cmd, allowed)
      if (d) return d
    }
    const pushed = protectedBranches.find((b) => forms.some((c) => pushTargets(c, b)))
    if (pushed) {
      const d = bySetting('governance.commands.protectedBranchPush', commands.protectedBranchPush, `Push to protected branch "${pushed}".`, cmd, allowed)
      if (d) return d
    }
  }
  // ESP-150: a plain `git branch -d` or a recursive delete of trusted paths skips its own rule only, and only when every
  // part of the command is trusted or read-only (so a wrapper such as pwsh -EncodedCommand never is); any other rule
  // that matches still asks.
  let trusted = null
  for (const rule of [...ASK_COMMANDS, ...repoRules.ask]) {
    const [why, re] = rule
    if (!matches(re)) continue
    if (rule === BRANCH_DELETE_RULE || rule === RECURSIVE_DELETE_RULE) {
      const ctx = { root, cwd: cwd ? p.resolve(root, cwd) : root, p, ic, entries: gov.trustedDeletePaths ?? [] }
      trusted ??= trustedDeleteReason(cmd, tool, ctx) ?? false
      if (trusted) continue
    }
    const reason = `Risky action: ${why}. Confirm it is part of the approved plan.`
    // ESP-166: a keyed rule follows its setting and an allowed one lets the loop go on, so a fixed rule that also
    // matches still asks. A built-in rule with no key is destructive and fixed; a repo's own ask rule is not.
    if (repoRules.ask.includes(rule)) return decision('ask', reason, cmd)
    const key = COMMAND_KEY_BY_REASON.get(why)
    if (!key) return fixed('ask', reason, cmd)
    const d = bySetting(`governance.commands.${key}`, commands[key], reason, cmd, allowed)
    if (d) return d
  }
  // R6: the after-Bash check trusts its snapshot, so a command that could rewrite one needs confirmation.
  if (forms.some((c) => SNAPSHOT_COMMAND.test(c))) return fixed('ask', 'The command names the after-Bash workflow snapshots (usiatech-governance, bash-wf-*), which could hide a workflow change. Confirm it is part of the approved plan.', cmd)
  return trusted ? { ...decision(null, trusted, cmd), trusted: true } : null
}
