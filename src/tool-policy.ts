import { z } from 'zod'

const JsonRpcMessageSchema = z.looseObject({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  // クライアントからの応答 (elicitation の結果など) は method を持たない。
  method: z.string().optional(),
  params: z.unknown().optional(),
})

export type JsonRpcMessage = z.infer<typeof JsonRpcMessageSchema>

const ToolCallParamsSchema = z.looseObject({ name: z.string() })

const ToolsListResponseSchema = z.looseObject({
  result: z.looseObject({ tools: z.array(z.looseObject({ name: z.string() })) }),
})

export type ParsedRequestBody =
  | { kind: 'message'; message: JsonRpcMessage }
  | { kind: 'invalid'; code: number; reason: string }

// JSON-RPC 2.0 で予約されたエラーコード。
export const PARSE_ERROR = -32700
export const INVALID_REQUEST = -32600

/**
 * POST された本文を JSON-RPC メッセージ 1 件として読む。MCP は 2025-06-18 で
 * バッチを廃止したので、配列は拒否する。
 */
export const parseRequestBody = (body: string): ParsedRequestBody => {
  const json = (() => {
    try {
      return { ok: true as const, value: JSON.parse(body) as unknown }
    } catch {
      return { ok: false as const }
    }
  })()
  if (!json.ok) return { kind: 'invalid', code: PARSE_ERROR, reason: 'Parse error' }
  const result = JsonRpcMessageSchema.safeParse(json.value)
  if (!result.success) return { kind: 'invalid', code: INVALID_REQUEST, reason: 'Invalid Request' }
  return { kind: 'message', message: result.data }
}

/** `tools/call` の呼び出し先。名前が読めない呼び出しは許可リストに照らせないので拒否する。 */
export const checkToolCall = (message: JsonRpcMessage, allowedTools: ReadonlySet<string>) => {
  if (message.method !== 'tools/call') return { kind: 'not-a-tool-call' as const }
  const params = ToolCallParamsSchema.safeParse(message.params)
  if (!params.success) return { kind: 'denied' as const, tool: undefined }
  const tool = params.data.name
  return allowedTools.has(tool) ? { kind: 'allowed' as const, tool } : { kind: 'denied' as const, tool }
}

/** `tools/list` の応答から許可リストにないツールを除く。それ以外のメッセージはそのまま返す。 */
export const filterToolsListResponse = (message: unknown, allowedTools: ReadonlySet<string>) => {
  const response = ToolsListResponseSchema.safeParse(message)
  if (!response.success) return message
  return {
    ...response.data,
    result: {
      ...response.data.result,
      tools: response.data.result.tools.filter((tool) => allowedTools.has(tool.name)),
    },
  }
}

/** `transform` を JSON として読める文字列にだけ適用する。 */
export const transformJsonText = (text: string, transform: (value: unknown) => unknown) => {
  try {
    return JSON.stringify(transform(JSON.parse(text)))
  } catch (error) {
    if (error instanceof SyntaxError) return text
    throw error
  }
}

/**
 * SSE の各 `data:` 行を書き換える。discord-mcp はメッセージを 1 行の JSON で送るので、
 * 複数行にまたがる data は想定しない。
 */
export const transformSseData = (stream: string, transform: (data: string) => string) =>
  stream
    .split('\n')
    .map((line) => {
      if (!line.startsWith('data:')) return line
      return `data: ${transform(line.slice('data:'.length).replace(/^ /, ''))}`
    })
    .join('\n')
