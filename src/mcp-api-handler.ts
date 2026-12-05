import { AuthPropsSchema } from './auth-props'
import type { MembershipChecker } from './membership-checker'
import {
  checkToolCall,
  type FixedArguments,
  type JsonRpcMessage,
  parseRequestBody,
  rewriteToolsListResponse,
  transformJsonText,
  transformSseData,
  withFixedArguments,
} from './tool-policy'

export type McpApiHandlerOptions = {
  /** discord-mcp の Hono アプリ。`internalToken` を Bearer で受け付ける。 */
  discordMcp: { fetch: (request: Request) => Response | Promise<Response> }
  internalToken: string
  allowedTools: ReadonlySet<string>
  /** AI に指定させず、サーバーが決める引数。対象ギルドの `guild_id` など。 */
  fixedArguments: FixedArguments
  membership: MembershipChecker
}

// JSON-RPC 2.0 の Invalid params。MCP は未知のツールにこのコードを使う。
const INVALID_PARAMS = -32602

const jsonRpcError = (id: JsonRpcMessage['id'], code: number, message: string) =>
  Response.json({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })

/** 上流の応答本文を書き換える。`tools/list` の応答は小さく、返し終えたら閉じるので読み切ってよい。 */
const rewriteResponse = async (response: Response, rewrite: (body: string) => string) => {
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  return new Response(rewrite(await response.text()), {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

/**
 * OAuth で認証済みのリクエストを discord-mcp に中継する `apiHandler`。リクエストごとに
 * ギルドへの参加を確かめ、許可リストにないツールの呼び出しを拒否し、`tools/list` からも除く。
 * `fixedArguments` は AI に見せずにサーバー側で埋める。
 */
export const createMcpApiHandler = ({
  discordMcp,
  internalToken,
  allowedTools,
  fixedArguments,
  membership,
}: McpApiHandlerOptions) => ({
  fetch: async (request: Request, _env: Env, ctx: ExecutionContext) => {
    const { userId } = AuthPropsSchema.parse(ctx.props)
    if (!(await membership.isMember(userId))) {
      return new Response('このサーバーに参加しているメンバーだけが使えます。', { status: 403 })
    }

    const headers = new Headers(request.headers)
    headers.set('authorization', `Bearer ${internalToken}`)
    if (request.method !== 'POST') {
      return discordMcp.fetch(new Request(request, { headers }))
    }

    const body = await request.text()
    const parsed = parseRequestBody(body)
    if (parsed.kind === 'invalid') {
      return jsonRpcError(null, parsed.code, parsed.reason)
    }
    const { message } = parsed
    const toolCall = checkToolCall(message, allowedTools)
    if (toolCall.kind !== 'not-a-tool-call') {
      console.log(JSON.stringify({ event: 'tool_call', userId, ...toolCall }))
    }
    if (toolCall.kind === 'denied') {
      return jsonRpcError(message.id, INVALID_PARAMS, `Tool ${toolCall.tool ?? '(unnamed)'} is not available`)
    }

    const forwardedBody = JSON.stringify(withFixedArguments(message, fixedArguments))
    const response = await discordMcp.fetch(new Request(request, { headers, body: forwardedBody }))
    if (message.method !== 'tools/list') return response
    const filterTools = (json: string) =>
      transformJsonText(json, (value) =>
        rewriteToolsListResponse(value, allowedTools, fixedArguments),
      )
    const contentType = response.headers.get('content-type') ?? ''
    if (contentType.includes('text/event-stream')) {
      return rewriteResponse(response, (stream) => transformSseData(stream, filterTools))
    }
    if (contentType.includes('application/json')) return rewriteResponse(response, filterTools)
    return response
  },
})
