import type { ConsentDescription } from '@cloudflare/workers-oauth-provider'

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

/**
 * MCP クライアントへの許可を求める画面。クライアント名などは登録時に相手が自由に
 * 決められるので、すべてエスケープする。
 */
export const renderConsentPage = (details: ConsentDescription, handle: string) => {
  const clientName = escapeHtml(details.clientName)
  const publisher = details.clientDomain
    ? `<p>発行元: <strong>${escapeHtml(details.clientDomain)}</strong></p>`
    : '<p>このアプリは自己登録したもので、名前は検証されていません。</p>'
  const loopbackWarning = details.redirectIsLoopback
    ? '<p class="warn">このコンピューター上のアプリにアクセス権を渡します。自分で接続を始めた場合だけ許可してください。</p>'
    : ''
  return `<!doctype html>
<html lang="ja">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${clientName} に許可しますか？</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 32rem; margin: 3rem auto; padding: 0 1rem; line-height: 1.6; }
  .warn { color: #b45309; }
  button { font: inherit; padding: 0.5rem 1.25rem; margin-right: 0.5rem; }
</style>
<h1>${clientName} に Discord サーバーの MCP へのアクセスを許可しますか？</h1>
${publisher}
<p>アクセス権の送信先: <strong>${escapeHtml(details.redirectHost)}</strong></p>
${loopbackWarning}
<p>許可すると Discord でログインし、サーバーに参加しているかを確認します。</p>
<form method="post">
  <input type="hidden" name="handle" value="${escapeHtml(handle)}">
  <button name="decision" value="approve">許可する</button>
  <button name="decision" value="deny">拒否する</button>
</form>
</html>`
}

/** 認可の途中で起きた、利用者に見せてよいエラーの画面。 */
export const renderErrorPage = (message: string, status: number) =>
  new Response(
    `<!doctype html><html lang="ja"><meta charset="utf-8"><title>エラー</title><p>${escapeHtml(message)}</p></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8' } },
  )
