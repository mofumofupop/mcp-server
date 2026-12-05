import { z } from 'zod'

const snowflakeSchema = z.string().regex(/^\d{17,20}$/, 'Discord の ID (数字 17〜20 桁) を指定する')

/** Worker の secret から読む、デプロイ先ごとの値。 */
export const SettingsSchema = z.object({
  /** 利用者が参加していなければならないギルド。MCP のツールもこのギルドだけを操作できる。 */
  DISCORD_GUILD_ID: snowflakeSchema,
  DISCORD_CLIENT_ID: snowflakeSchema,
  DISCORD_CLIENT_SECRET: z.string().min(1),
  DISCORD_BOT_TOKEN: z.string().min(1),
})

export type Settings = z.infer<typeof SettingsSchema>

/** 設定を検証し、不正な項目をすべて並べた例外を投げる。 */
export const parseSettings = (env: object) => {
  const result = SettingsSchema.safeParse(env)
  if (!result.success) throw new Error(`Invalid settings:\n${z.prettifyError(result.error)}`)
  return result.data
}
