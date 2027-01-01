/**
 * How long an agent waits before thinking again when nothing is happening. A thought is about 7,000
 * tokens, so an agent that thought every few seconds would use a day's allowance in minutes and then
 * stand silent when somebody came. Idle thoughts are spread over what is left of the (UTC) day and use
 * at most IDLE_SHARE of the allowance. So do conversations with other agents: the rest is kept for people.
 */
export const IDLE_SHARE = 0.6;
const DAY_MS = 86_400_000;

export function idleWaitMs(o: { now: number; allowance: number; used: number; perThought: number; atLeastMs: number }): number {
  const left = DAY_MS - (o.now % DAY_MS);
  const thoughts = Math.floor((o.allowance * IDLE_SHARE - o.used) / Math.max(1, o.perThought));
  if (thoughts < 1) return left + 1000; // tomorrow, unless someone needs it before then
  return Math.max(o.atLeastMs, Math.round(left / thoughts));
}
