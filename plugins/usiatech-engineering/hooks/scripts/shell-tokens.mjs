// The one shell tokenizer behind the guard's command readers (ESP-181): quoted text, Bash escapes and heredoc
// operators, everything else one character at a time. A reader asks for the token at a position, so it can step over
// text it reads itself, such as a heredoc body. It is pure and linear, never rejects and never throws; what to do with
// a token, an unterminated quote included, is the reader's decision. Lossless: the tokens' text joins back to the input.

// The end of the quoted text that opens at `i`, one past its closing quote, or -1 when nothing closes it. In Bash a
// backslash inside double quotes takes the next character with it.
const closingQuote = (cmd, i, bash) => {
  const quote = cmd[i]
  if (quote === "'" || !bash) {
    const end = cmd.indexOf(quote, i + 1)
    return end === -1 ? -1 : end + 1
  }
  for (let j = i + 1; j < cmd.length; j++) {
    if (cmd[j] === '\\') j++
    else if (cmd[j] === quote) return j + 1
  }
  return -1
}

/**
 * The token that starts at `i`.
 * @param {string} cmd
 * @param {number} i  a position inside cmd
 * @param {boolean} bash  false for PowerShell, where a backslash is an ordinary character
 * @returns {{ type: 'single'|'double'|'escape'|'herestring'|'heredoc'|'char', end: number, closed?: boolean }}
 *   closed is set on quoted text; an unterminated quote ends at the end of the command
 */
export const tokenAt = (cmd, i, bash) => {
  const ch = cmd[i]
  if (ch === "'" || ch === '"') {
    const end = closingQuote(cmd, i, bash)
    return { type: ch === "'" ? 'single' : 'double', end: end === -1 ? cmd.length : end, closed: end !== -1 }
  }
  if (ch === '\\' && bash) return { type: 'escape', end: Math.min(i + 2, cmd.length) }
  if (cmd.startsWith('<<<', i)) return { type: 'herestring', end: i + 3 }
  if (cmd.startsWith('<<', i)) return { type: 'heredoc', end: i + 2 }
  return { type: 'char', end: i + 1 }
}
