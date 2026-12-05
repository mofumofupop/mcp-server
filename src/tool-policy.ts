import { z } from 'zod'

const JsonRpcMessageSchema = z.looseObject({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  // クライアントからの応答 (elicitation の結果など) は method を持たない。
  method: z.string().optional(),
  params: z.unknown().optional(),
})

export type JsonRpcMessage = z.infer<typeof JsonRpcMessageSchema>

const ToolCallParamsSchema = z.looseObject({
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()).optional(),
})

const ToolSchema = z.looseObject({
  name: z.string(),
  inputSchema: z
    .looseObject({
      properties: z.record(z.string(), z.unknown()).optional(),
      required: z.array(z.string()).optional(),
    })
    .optional(),
})

type Tool = z.infer<typeof ToolSchema>

const ToolsListResponseSchema = z.looseObject({
  result: z.looseObject({ tools: z.array(ToolSchema) }),
})

/**
 * サーバー側で値を決める引数。`tools/list` の入力スキーマから消し、`tools/call` で上書きする。
 * discord-mcp のツールは未知の引数を捨てるので、その引数を持たないツールに渡しても害はない。
 */
export type FixedArguments = Readonly<Record<string, unknown>>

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

/** `tools/call` の引数を `fixedArguments` で上書きする。それ以外のメッセージはそのまま返す。 */
export const withFixedArguments = (message: JsonRpcMessage, fixedArguments: FixedArguments) => {
  if (message.method !== 'tools/call') return message
  const params = ToolCallParamsSchema.safeParse(message.params)
  if (!params.success) return message
  return {
    ...message,
    params: { ...params.data, arguments: { ...params.data.arguments, ...fixedArguments } },
  }
}

const hideArguments = (tool: Tool, fixedArguments: FixedArguments): Tool => {
  if (tool.inputSchema === undefined) return tool
  const isFixed = (name: string) => Object.hasOwn(fixedArguments, name)
  const { properties, required } = tool.inputSchema
  return {
    ...tool,
    inputSchema: {
      ...tool.inputSchema,
      ...(properties && {
        properties: Object.fromEntries(Object.entries(properties).filter(([name]) => !isFixed(name))),
      }),
      ...(required && { required: required.filter((name) => !isFixed(name)) }),
    },
  }
}

/**
 * `tools/list` の応答から許可リストにないツールを除き、`fixedArguments` を入力スキーマから消す。
 * それ以外のメッセージはそのまま返す。
 */
export const rewriteToolsListResponse = (
  message: unknown,
  allowedTools: ReadonlySet<string>,
  fixedArguments: FixedArguments,
) => {
  const response = ToolsListResponseSchema.safeParse(message)
  if (!response.success) return message
  return {
    ...response.data,
    result: {
      ...response.data.result,
      tools: response.data.result.tools
        .filter((tool) => allowedTools.has(tool.name))
        .map((tool) => hideArguments(tool, fixedArguments)),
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
