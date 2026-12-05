import { z } from 'zod'

/** `completeAuthorization` で発行するトークンに載せ、`apiHandler` の `ctx.props` で受け取る値。 */
export const AuthPropsSchema = z.object({
  userId: z.string(),
  username: z.string(),
})

export type AuthProps = z.infer<typeof AuthPropsSchema>
