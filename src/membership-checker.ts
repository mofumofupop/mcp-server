import { fetchGuildMemberAsBot, type GuildMember } from './discord-api'

export type MembershipCheckerOptions = {
  kv: KVNamespace
  botToken: string
  guildId: string
  cacheTtlSeconds: number
}

/** 審査待ちのメンバーはルールに同意していないので、参加者として扱わない。 */
export const isActiveMember = (member: GuildMember | undefined): member is GuildMember =>
  member !== undefined && member.pending !== true

/**
 * ユーザーがギルドに参加しているかを bot で確認する。参加しているという結果だけを
 * KV に `cacheTtlSeconds` 秒保持し、抜けたユーザーは遅くともその秒数後に使えなくなる。
 */
export const createMembershipChecker = ({
  kv,
  botToken,
  guildId,
  cacheTtlSeconds,
}: MembershipCheckerOptions) => {
  const cacheKey = (userId: string) => `membership:${guildId}:${userId}`
  return {
    isMember: async (userId: string) => {
      if ((await kv.get(cacheKey(userId))) !== null) return true
      const member = await fetchGuildMemberAsBot(botToken, guildId, userId)
      if (!isActiveMember(member)) return false
      await kv.put(cacheKey(userId), '1', { expirationTtl: cacheTtlSeconds })
      return true
    },
  }
}

export type MembershipChecker = ReturnType<typeof createMembershipChecker>
