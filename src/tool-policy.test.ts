import { describe, expect, it } from 'vitest'
import {
  checkToolCall,
  parseRequestBody,
  rewriteToolsListResponse,
  transformJsonText,
  transformSseData,
  withFixedArguments,
} from './tool-policy'

const allowedTools = new Set(['discord_get_message'])
const fixedArguments = { guild_id: '100000000000000000' }

const message = (body: unknown) => {
  const parsed = parseRequestBody(JSON.stringify(body))
  if (parsed.kind !== 'message') throw new Error(`not a message: ${parsed.reason}`)
  return parsed.message
}

describe('checkToolCall', () => {
  it.each([
    ['許可リストにあるツール', { name: 'discord_get_message' }, 'allowed'],
    ['許可リストにないツール', { name: 'discord_ban_member' }, 'denied'],
    ['名前のない呼び出し', { arguments: {} }, 'denied'],
  ])('%s', (_, params, kind) => {
    const call = message({ jsonrpc: '2.0', id: 1, method: 'tools/call', params })
    expect(checkToolCall(call, allowedTools).kind).toBe(kind)
  })

  it('tools/call 以外は判定しない', () => {
    const list = message({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    expect(checkToolCall(list, allowedTools).kind).toBe('not-a-tool-call')
  })
})

describe('parseRequestBody', () => {
  it('バッチは拒否する', () => {
    const batch = JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {} }])
    expect(parseRequestBody(batch)).toMatchObject({ kind: 'invalid', code: -32600 })
  })
})

describe('withFixedArguments', () => {
  it('AI が渡した guild_id もサーバーの値で上書きする', () => {
    const call = message({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'discord_get_message', arguments: { guild_id: '1', message_id: '2' } },
    })
    expect(withFixedArguments(call, fixedArguments)).toMatchObject({
      params: { arguments: { guild_id: '100000000000000000', message_id: '2' } },
    })
  })
})

describe('tools/list の応答', () => {
  const response = {
    jsonrpc: '2.0',
    id: 1,
    result: {
      tools: [
        {
          name: 'discord_get_message',
          inputSchema: {
            type: 'object',
            properties: { guild_id: { type: 'string' }, message_id: { type: 'string' } },
            required: ['guild_id', 'message_id'],
          },
        },
        { name: 'discord_ban_member' },
      ],
    },
  }
  const expectedTools = [
    {
      name: 'discord_get_message',
      inputSchema: {
        type: 'object',
        properties: { message_id: { type: 'string' } },
        required: ['message_id'],
      },
    },
  ]
  const rewrite = (json: string) =>
    transformJsonText(json, (value) =>
      rewriteToolsListResponse(value, allowedTools, fixedArguments),
    )

  it('許可リストにないツールと固定した引数を除く', () => {
    expect(JSON.parse(rewrite(JSON.stringify(response))).result.tools).toEqual(expectedTools)
  })

  it('SSE の応答でも除く', () => {
    const stream = `event: message\ndata: ${JSON.stringify(response)}\n\n`
    const data = transformSseData(stream, rewrite).split('\n')[1]?.slice('data: '.length)
    expect(JSON.parse(data ?? '').result.tools).toEqual(expectedTools)
  })
})
