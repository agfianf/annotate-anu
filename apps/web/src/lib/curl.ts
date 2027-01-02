/** Reads what a form can use out of a curl command that somebody pastes. */

/** Words of a command as a shell sees them, over several lines too. */
function wordsOf(command: string): string[] {
  const words: string[] = []
  let word: string | null = null
  let quote = ''
  const text = command.replace(/[\\^]\r?\n/g, ' ')
  for (let i = 0; i < text.length; i++) {
    const sign = text[i]
    if (quote) {
      if (sign === quote) quote = ''
      else if (sign === '\\' && quote === '"' && i + 1 < text.length) word += text[++i]
      else word += sign
    } else if (sign === '"' || sign === "'") {
      quote = sign
      word ??= ''
    } else if (/\s/.test(sign)) {
      if (word !== null) words.push(word)
      word = null
    } else if (sign === '\\' && i + 1 < text.length) word = (word ?? '') + text[++i]
    else word = (word ?? '') + sign
  }
  if (word !== null) words.push(word)
  return words
}

export interface CurlCommand {
  /** Without what stands behind a question mark. */
  url: string
  /** The bearer token, unless it is only a placeholder. */
  token?: string
  /** The name of the model, in the body of a chat request. */
  modelName?: string
}

export const isCurl = (text: string) => /^\s*(?:\$\s*)?curl(?:\.exe)?\s/i.test(text)

/** Null when it is no curl command with an address. */
export function readCurl(text: string): CurlCommand | null {
  if (!isCurl(text)) return null
  const words = wordsOf(text)
  const url = words.find(word => /^https?:\/\/[^\s/]/i.test(word))
  if (!url) return null
  const bearer = words.map(word => word.match(/^(?:-H|--header=)?\s*authorization:\s*bearer\s+(\S+)$/i)?.[1]).find(Boolean)
  const modelName = words.map(word => word.match(/"model"\s*:\s*"([^"]+)"/)?.[1]).find(Boolean)
  return {
    url: url.replace(/[?#].*$/, ''),
    // $TOKEN, ${TOKEN}, <token> and {token} stand for one
    ...(bearer && !/^[$<{]/.test(bearer) && { token: bearer }),
    ...(modelName && { modelName }),
  }
}

/** The address of a model, which is what stands in front of the paths the app adds itself. Null when the command calls another path: that API does not answer the way the app asks. */
export function addressIn(url: string, paths: readonly string[]): string | null {
  const plain = url.replace(/\/+$/, '')
  const path = paths.find(path => plain.endsWith(path))
  return path ? plain.slice(0, -path.length) : null
}

const SECRET = String.raw`[\w-]*(?:authorization|api-?key|key|token|secret|password|cookie)`

/** The same command, fit to be given to somebody else. */
export const withoutSecrets = (command: string) =>
  command
    .replace(/(\/\/)[^/\s@'"]+@/g, '$1')
    .replace(/(^|\s)(-u|--user|-b|--cookie)(\s+|=)('[^']*'|"[^"]*"|\S+)/g, '$1$2$3<secret>')
    .replace(new RegExp(`(${SECRET}\\\\?["']?\\s*:\\s*\\\\?["']?)((?:bearer|basic|token)\\s+)?[^'"\\\\\\r\\n]+`, 'gi'), '$1$2<secret>')
    .replace(new RegExp(`(${SECRET}=)[^&'"\\s]+`, 'gi'), '$1<secret>')
