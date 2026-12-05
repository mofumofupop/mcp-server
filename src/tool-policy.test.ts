import { describe, expect, it } from 'vitest'
import {
  checkToolCall,
  filterToolsListResponse,
  parseRequestBody,
  transformJsonText,
  transformSseData,
} from './tool-policy'

const allowedTools = new Set(['discord_get_message'])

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

describe('tools/list の応答', () => {
  const response = {
    jsonrpc: '2.0',
    id: 1,
    result: { tools: [{ name: 'discord_get_message' }, { name: 'discord_ban_member' }] },
  }
  const filter = (json: string) =>
    transformJsonText(json, (value) => filterToolsListResponse(value, allowedTools))

  it('JSON の応答から許可リストにないツールを除く', () => {
    expect(JSON.parse(filter(JSON.stringify(response))).result.tools).toEqual([
      { name: 'discord_get_message' },
    ])
  })

  it('SSE の応答でも除く', () => {
    const stream = `event: message\ndata: ${JSON.stringify(response)}\n\n`
    const data = transformSseData(stream, filter).split('\n')[1]?.slice('data: '.length)
    expect(JSON.parse(data ?? '').result.tools).toEqual([{ name: 'discord_get_message' }])
  })
})
