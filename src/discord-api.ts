import { OAuth2Routes, OAuth2Scopes, RouteBases, Routes } from 'discord-api-types/v10'
import { z } from 'zod'

export type DiscordOAuthClient = {
  clientId: string
  clientSecret: string
  redirectUri: string
}

/** 参加確認に要るスコープ。`guilds.members.read` だけで自分のメンバー情報とユーザー情報が取れる。 */
const AUTHORIZE_SCOPES = [OAuth2Scopes.Identify, OAuth2Scopes.GuildsMembersRead]

/** Discord の認可画面の URL。`state` は呼び出し側がブラウザに紐付けたものを渡す。 */
export const buildDiscordAuthorizeUrl = (client: DiscordOAuthClient, state: string) => {
  const url = new URL(OAuth2Routes.authorizationURL)
  url.search = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: client.redirectUri,
    response_type: 'code',
    scope: AUTHORIZE_SCOPES.join(' '),
    state,
    prompt: 'none',
  }).toString()
  return url.href
}

const AccessTokenSchema = z.object({ access_token: z.string().min(1) })

/** 認可コードをユーザーのアクセストークンに交換する。 */
export const exchangeDiscordCode = async (client: DiscordOAuthClient, code: string) => {
  const response = await fetch(OAuth2Routes.tokenURL, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: client.redirectUri,
      client_id: client.clientId,
      client_secret: client.clientSecret,
    }),
  })
  if (!response.ok) {
    throw new Error(`Discord token exchange failed: ${response.status} ${await response.text()}`)
  }
  return AccessTokenSchema.parse(await response.json()).access_token
}

/** 参加確認のあとは使わないので、受け取ったトークンをすぐ失効させる。 */
export const revokeDiscordToken = async (client: DiscordOAuthClient, accessToken: string) => {
  const response = await fetch(OAuth2Routes.tokenRevocationURL, {
    method: 'POST',
    body: new URLSearchParams({
      token: accessToken,
      token_type_hint: 'access_token',
      client_id: client.clientId,
      client_secret: client.clientSecret,
    }),
  })
  if (!response.ok) {
    throw new Error(`Discord token revocation failed: ${response.status} ${await response.text()}`)
  }
}

const GuildMemberSchema = z.object({
  user: z.object({ id: z.string(), username: z.string() }),
  /** メンバーシップ審査 (ルールへの同意) を終えていないメンバーは true。 */
  pending: z.boolean().optional(),
})

export type GuildMember = z.infer<typeof GuildMemberSchema>

/** 404 (参加していない) なら undefined、それ以外の失敗は例外。 */
const fetchGuildMember = async (path: string, authorization: string) => {
  const response = await fetch(`${RouteBases.api}${path}`, { headers: { authorization } })
  if (response.status === 404) return undefined
  if (!response.ok) {
    throw new Error(`Discord GET ${path} failed: ${response.status} ${await response.text()}`)
  }
  return GuildMemberSchema.parse(await response.json())
}

/** ユーザー自身のトークンで、そのユーザーのギルドメンバー情報を取る。 */
export const fetchOwnGuildMember = (userAccessToken: string, guildId: string) =>
  fetchGuildMember(Routes.userGuildMember(guildId), `Bearer ${userAccessToken}`)

/** bot のトークンで、指定ユーザーのギルドメンバー情報を取る。 */
export const fetchGuildMemberAsBot = (botToken: string, guildId: string, userId: string) =>
  fetchGuildMember(Routes.guildMember(guildId, userId), `Bot ${botToken}`)
