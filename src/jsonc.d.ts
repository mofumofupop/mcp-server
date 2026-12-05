// wrangler.jsonc の rules で、.jsonc は本文の文字列として取り込まれる。
declare module '*.jsonc' {
  const text: string
  export default text
}
