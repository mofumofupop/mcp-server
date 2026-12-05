import {
  AuthorizationError,
  authorizationErrorRedirect,
  CimdFetchError,
} from '@cloudflare/workers-oauth-provider'
import type { AuthProps } from './auth-props'
import { renderConsentPage, renderErrorPage } from './consent-page'
import {
  buildDiscordAuthorizeUrl,
  type DiscordOAuthClient,
  exchangeDiscordCode,
  fetchOwnGuildMember,
  revokeDiscordToken,
} from './discord-api'
import { isActiveMember } from './membership-checker'

export const AUTHORIZE_PATH = '/authorize'
export const DISCORD_CALLBACK_PATH = '/callback'

export type AuthorizeHandlerOptions = {
  discord: DiscordOAuthClient
  guildId: string
}

const redirect = (location: string, headers = new Headers()) => {
  headers.set('location', location)
  return new Response(null, { status: 302, headers })
}

/**
 * MCP クライアント向け OAuth の `defaultHandler`。同意画面を出したあと Discord で
 * ログインさせ、ギルドに参加しているユーザーにだけトークンを発行する。
 */
export const createAuthorizeHandler = ({ discord, guildId }: AuthorizeHandlerOptions) => {
  const showConsent = async (request: Request, env: Env) => {
    const oauth = env.OAUTH_PROVIDER
    const authRequest = await oauth.parseAuthRequest(request)
    // describeConsent が先: 失敗したときに KV へ何も残さない。
    const details = await oauth.describeConsent(authRequest)
    const consent = await oauth.beginConsent(authRequest)
    consent.headers.set('content-type', 'text/html; charset=utf-8')
    return new Response(renderConsentPage(details, consent.handle), { headers: consent.headers })
  }

  const answerConsent = async (request: Request, env: Env) => {
    const oauth = env.OAUTH_PROVIDER
    const form = await request.formData()
    const handle = String(form.get('handle'))
    if (form.get('decision') !== 'approve') {
      const denied = await oauth.denyConsent(request, handle)
      return new Response(null, { status: 302, headers: denied.headers })
    }
    const approved = await oauth.approveConsent(request, handle)
    const upstream = await oauth.beginUpstream(approved.request, { headers: approved.headers })
    return redirect(buildDiscordAuthorizeUrl(discord, upstream.state), upstream.headers)
  }

  const finishDiscordSignIn = async (request: Request, env: Env, ctx: ExecutionContext) => {
    const oauth = env.OAUTH_PROVIDER
    const { request: authRequest, headers } = await oauth.finishUpstream(request)
    const params = new URL(request.url).searchParams
    const code = params.get('code')
    if (params.has('error') || code === null) {
      return redirect(authorizationErrorRedirect(authRequest, 'access_denied'), headers)
    }

    const accessToken = await exchangeDiscordCode(discord, code)
    ctx.waitUntil(
      revokeDiscordToken(discord, accessToken).catch((error: unknown) => {
        console.error(JSON.stringify({ event: 'discord_revoke_failed', error: String(error) }))
      }),
    )
    const member = await fetchOwnGuildMember(accessToken, guildId)
    if (!isActiveMember(member)) {
      return renderErrorPage(
        'この MCP サーバーは Discord サーバーに参加しているメンバーだけが使えます。参加して、ルールに同意してからもう一度接続してください。',
        403,
      )
    }

    const props: AuthProps = { userId: member.user.id, username: member.user.username }
    const { redirectTo } = await oauth.completeAuthorization({
      request: authRequest,
      userId: member.user.id,
      metadata: { username: member.user.username },
      scope: authRequest.scope,
      props,
    })
    console.log(JSON.stringify({ event: 'authorized', userId: member.user.id }))
    return redirect(redirectTo, headers)
  }

  return {
    fetch: async (request: Request, env: Env, ctx: ExecutionContext) => {
      const { pathname } = new URL(request.url)
      try {
        if (pathname === AUTHORIZE_PATH && request.method === 'GET') {
          return await showConsent(request, env)
        }
        if (pathname === AUTHORIZE_PATH && request.method === 'POST') {
          return await answerConsent(request, env)
        }
        if (pathname === DISCORD_CALLBACK_PATH && request.method === 'GET') {
          return await finishDiscordSignIn(request, env, ctx)
        }
        return new Response('Not found', { status: 404 })
      } catch (error) {
        if (error instanceof AuthorizationError && error.redirectTo) {
          return redirect(error.redirectTo)
        }
        if (error instanceof AuthorizationError) return renderErrorPage(error.description, 400)
        if (error instanceof CimdFetchError) {
          return renderErrorPage('接続しようとしたアプリの情報を確認できませんでした。', 400)
        }
        throw error
      }
    },
  } satisfies ExportedHandler<Env>
}
