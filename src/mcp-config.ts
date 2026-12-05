import { type ParseError, parse, printParseErrorCode } from 'jsonc-parser'
import { z } from 'zod'

/** リポジトリで管理する設定 (`mcp.config.jsonc`)。秘密や環境ごとの値は env に置く。 */
export const McpConfigSchema = z.strictObject({
  /** 名前の検証は discord-mcp が `DISCORD_TOOLSETS` として行う。 */
  toolsets: z.array(z.string().min(1)).min(1),
  allowedTools: z
    .array(z.string().min(1))
    .min(1)
    .transform((names): ReadonlySet<string> => new Set(names)),
  membershipCacheTtlSeconds: z.number().int().min(60),
})

export type McpConfig = z.infer<typeof McpConfigSchema>

/** JSONC の設定を検証する。構文エラーと不正な項目はすべて並べて例外にする。 */
export const parseMcpConfig = (text: string) => {
  const errors: ParseError[] = []
  const json: unknown = parse(text, errors, { allowTrailingComma: true })
  if (errors.length > 0) {
    const details = errors.map((error) => `${printParseErrorCode(error.error)} at ${error.offset}`)
    throw new Error(`Invalid mcp.config.jsonc:\n${details.join('\n')}`)
  }
  const result = McpConfigSchema.safeParse(json)
  if (!result.success) {
    throw new Error(`Invalid mcp.config.jsonc:\n${z.prettifyError(result.error)}`)
  }
  return result.data
}
