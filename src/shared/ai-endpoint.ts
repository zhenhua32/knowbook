/** Keep settings validation, credential binding and the actual request destination identical. */
export function buildAiChatCompletionsEndpoint(baseUrl: string, isZh = false): string {
  const value = typeof baseUrl === 'string' ? baseUrl.trim() : ''
  if (!value) throw new Error(isZh ? '请输入 AI 基础地址。' : 'Missing AI Base URL.')
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(isZh ? 'AI 基础地址无效，请填写完整的 HTTP 或 HTTPS 地址。' : 'Invalid AI Base URL. Use http:// or https://.')
  }
  if (!/^https?:\/\/[^/]/i.test(value) || !url.hostname || /[\s\\]/.test(value)) {
    throw new Error(isZh ? 'AI 基础地址应以 http:// 或 https:// 开头，不能包含空格或反斜杠。'
      : 'Invalid AI Base URL protocol or format. Use http:// or https:// without spaces or backslashes.')
  }
  if (url.username || url.password || /[?#]/.test(value) || /^https?:\/\/[^/]*@/i.test(value)) {
    throw new Error(isZh ? 'AI 基础地址不支持内嵌凭证、查询参数或片段。请将密钥填入 API Key。'
      : 'AI Base URL cannot contain credentials, query parameters or fragments. Use the API Key field.')
  }
  const path = url.pathname.replace(/\/+$/, '')
  url.pathname = /\/chat\/completions$/i.test(path) ? path : path + '/chat/completions'
  return url.toString()
}

export function aiConnectionErrors(baseUrl: string, model: string, isZh = false) {
  let addressError = ''
  try {
    buildAiChatCompletionsEndpoint(baseUrl, isZh)
  } catch (error) {
    addressError = (error as Error).message
  }
  const modelError = typeof model === 'string' && model.trim() ? '' : isZh ? '请输入模型名称。' : 'Enter an AI model name.'
  return { addressError, modelError }
}

export function sameAiEndpoint(previous: unknown, current: string): boolean {
  if (typeof previous !== 'string') return false
  try {
    return buildAiChatCompletionsEndpoint(previous) === buildAiChatCompletionsEndpoint(current)
  } catch {
    return false
  }
}
