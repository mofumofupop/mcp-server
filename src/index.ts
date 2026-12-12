import { OAuthProvider } from '@cloudflare/workers-oauth-provider'
import { createDiscordMcpApp } from '@djsk/discord-mcp'
import configText from '../mcp.config.jsonc'
import { AUTHORIZE_PATH, createAuthorizeHandler, DISCORD_CALLBACK_PATH } from './authorize-handler'
import { createMcpApiHandler } from './mcp-api-handler'
import { parseMcpConfig } from './mcp-config'
import { createMembershipChecker } from './membership-checker'
import { parseSettings } from './settings'

const MCP_PATH = '/mcp'

// 既定の 1 時間だと、つないだクライアントが毎時リフレッシュし、そのたびに KV に 2 回書く。
// KV の書き込みは無料プランで 1 日 1,000 回までで、アカウントの中の Worker で共有するので伸ばす。
// ギルドへの参加はリクエストごとに確かめるので、伸ばしても抜けたメンバーは使えなくなる。
const ACCESS_TOKEN_TTL_SECONDS = 24 * 60 * 60

const createRandomToken = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')

const createWorker = (env: Env) => {
  const settings = parseSettings(env)
  const config = parseMcpConfig(configText)

  // discord-mcp はこの Worker の内側でだけ呼ぶので、Bearer トークンは isolate ごとに作り捨てる。
  const internalToken = createRandomToken()
  const discordMcp = createDiscordMcpApp({
    env: {
      DISCORD_BOT_TOKEN: settings.DISCORD_BOT_TOKEN,
      DISCORD_TOOLSETS: config.toolsets.join(','),
      DISCORD_MCP_ALLOWED_GUILDS: settings.DISCORD_GUILD_ID,
      DISCORD_MCP_HTTP_TOKEN: internalToken,
    },
  })
  const apiHandler = createMcpApiHandler({
    discordMcp,
    internalToken,
    allowedTools: config.allowedTools,
    fixedArguments: { guild_id: settings.DISCORD_GUILD_ID },
    membership: createMembershipChecker({
      kv: env.OAUTH_KV,
      botToken: settings.DISCORD_BOT_TOKEN,
      guildId: settings.DISCORD_GUILD_ID,
      cacheTtlSeconds: config.membershipCacheTtlSeconds,
    }),
  })

  // OAuth のメタデータとリダイレクト URI は公開 URL を含むので、届いたオリジンごとに作る。
  const providers = new Map<string, OAuthProvider<Env>>()
  return (origin: string) => {
    const cached = providers.get(origin)
    if (cached !== undefined) return cached
    const provider = new OAuthProvider<Env>({
      apiRoute: MCP_PATH,
      apiHandler,
      defaultHandler: createAuthorizeHandler({
        discord: {
          clientId: settings.DISCORD_CLIENT_ID,
          clientSecret: settings.DISCORD_CLIENT_SECRET,
          redirectUri: `${origin}${DISCORD_CALLBACK_PATH}`,
        },
        guildId: settings.DISCORD_GUILD_ID,
      }),
      authorizeEndpoint: AUTHORIZE_PATH,
      tokenEndpoint: '/token',
      clientRegistrationEndpoint: '/register',
      clientIdMetadataDocumentEnabled: true,
      accessTokenTTL: ACCESS_TOKEN_TTL_SECONDS,
      resourceMetadata: { resource: `${origin}${MCP_PATH}`, authorization_servers: [origin] },
    })
    providers.set(origin, provider)
    return provider
  }
}

// 乱数の生成と secret の検証はグローバルスコープでできない (検証が失敗するとデプロイ自体が
// 通らず、secret を設定する前の初回デプロイができない) ので、最初のリクエストで行う。
const getWorker = (() => {
  let worker: ReturnType<typeof createWorker> | undefined
  return (env: Env) => {
    worker ??= createWorker(env)
    return worker
  }
})()

export default {
  fetch: (request, env, ctx) =>
    getWorker(env)(new URL(request.url).origin).fetch(request, env, ctx),
} satisfies ExportedHandler<Env>
