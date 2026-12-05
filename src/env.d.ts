import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider'

declare global {
  interface Env {
    /** OAuthProvider が defaultHandler に渡すヘルパー。wrangler types は生成しない。 */
    OAUTH_PROVIDER: OAuthHelpers
  }
}
