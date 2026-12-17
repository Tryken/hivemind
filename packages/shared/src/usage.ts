import { z } from 'zod';
import { AgentRoleSchema, StoryPointsSchema } from './tickets';

/** HIVE-127: a median per point value only shows from this many finished tickets (design rule). */
export const USAGE_MIN_SAMPLE = 3;
export const USAGE_RANGES = [7, 30, 90] as const;
export const DEFAULT_USAGE_DAYS = 30;

const count = z.number().int().nonnegative();
const TokenSplitSchema = z.object({ input: count, output: count, cache: count });
export type TokenSplit = z.infer<typeof TokenSplitSchema>;

export const UsageDaySchema = TokenSplitSchema.extend({ day: z.string() });
export const UsageTicketSchema = z.object({
  key: z.string(),
  title: z.string(),
  points: StoryPointsSchema.nullable(),
  /** input + output tokens */
  tokens: count,
  /** HIVE-182: cache tokens, kept apart from `tokens` (and from every budget) */
  cache: count.default(0),
  runs: count,
  /** developer runs after the first one = sent back from review */
  returns: count,
  done: z.boolean(),
});
export const UsagePointStatSchema = z.object({
  points: StoryPointsSchema,
  /** finished tickets with this point value */
  count: count,
  /** null below USAGE_MIN_SAMPLE */
  median: count.nullable(),
});
export const UsageSplitSchema = z.object({ name: z.string(), tokens: count, runs: count });
export const UsageReportSchema = z.object({
  days: z.number().int(),
  scope: z.enum(['project', 'all']),
  totals: TokenSplitSchema.extend({ runs: count }),
  perDay: z.array(UsageDaySchema),
  tickets: z.array(UsageTicketSchema),
  /** one dot per ticket with points */
  scatter: z.array(z.object({ key: z.string(), points: StoryPointsSchema, tokens: count })),
  pointStats: z.array(UsagePointStatSchema),
  roles: z.array(UsageSplitSchema.extend({ role: AgentRoleSchema })),
  models: z.array(UsageSplitSchema),
  /** budgets as tokens, derived from the percent budgets; null while not derivable */
  budget: z.object({ dailyTokens: count.nullable(), weeklyTokens: count.nullable() }),
});
export type UsageReport = z.infer<typeof UsageReportSchema>;
export type UsageTicket = z.infer<typeof UsageTicketSchema>;

export const UsagePreviewSchema = z.object({
  points: StoryPointsSchema.nullable(),
  /** median tokens of finished tickets with the same points; null = too little data */
  median: count.nullable(),
  sample: count,
  dailyTokens: count.nullable(),
  usedToday: count,
  /** estimate as percent of the daily budget; null when unknown */
  percent: z.number().nullable(),
  exceeds: z.boolean(),
});
export type UsagePreview = z.infer<typeof UsagePreviewSchema>;

/** One run joined with its ticket, the input of the aggregation. */
export interface UsageRow {
  ticketKey: string | null;
  title: string;
  points: z.infer<typeof StoryPointsSchema> | null;
  done: boolean;
  role: z.infer<typeof AgentRoleSchema>;
  model: string;
  day: string;
  input: number;
  output: number;
  cache: number;
}

export function median(xs: readonly number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
}

/** Median of the token totals of finished tickets per point value; null below the minimum sample. */
export function pointStats(tickets: readonly Pick<UsageTicket, 'points' | 'tokens' | 'done'>[]) {
  const by = new Map<number, number[]>();
  for (const t of tickets) if (t.points && t.done) by.set(t.points, [...(by.get(t.points) ?? []), t.tokens]);
  return [...by.entries()]
    .sort(([a], [b]) => a - b)
    .map(([points, xs]) => ({
      points: points as z.infer<typeof StoryPointsSchema>,
      count: xs.length,
      median: xs.length >= USAGE_MIN_SAMPLE ? median(xs) : null,
    }));
}

/** Pure aggregation of run rows (no new data capture, HIVE-127). `rows` must be oldest first. */
export function aggregateUsage(
  rows: readonly UsageRow[],
  meta: {
    days: number;
    scope: 'project' | 'all';
    budget?: { dailyTokens: number | null; weeklyTokens: number | null };
    /** length of the ticket table (default 20) */
    limit?: number;
  },
): UsageReport {
  const totals = { input: 0, output: 0, cache: 0, runs: 0 };
  const perDay = new Map<string, TokenSplit>();
  const tickets = new Map<string, UsageTicket>();
  const roles = new Map<string, { role: UsageRow['role']; tokens: number; runs: number }>();
  const models = new Map<string, { name: string; tokens: number; runs: number }>();
  for (const r of rows) {
    totals.input += r.input;
    totals.output += r.output;
    totals.cache += r.cache;
    totals.runs += 1;
    const d = perDay.get(r.day) ?? { input: 0, output: 0, cache: 0 };
    d.input += r.input;
    d.output += r.output;
    d.cache += r.cache;
    perDay.set(r.day, d);
    const tok = r.input + r.output;
    const ro = roles.get(r.role) ?? { role: r.role, tokens: 0, runs: 0 };
    ro.tokens += tok;
    ro.runs += 1;
    roles.set(r.role, ro);
    const mo = models.get(r.model) ?? { name: r.model, tokens: 0, runs: 0 };
    mo.tokens += tok;
    mo.runs += 1;
    models.set(r.model, mo);
    if (!r.ticketKey) continue;
    const t = tickets.get(r.ticketKey) ?? {
      key: r.ticketKey,
      title: r.title,
      points: r.points,
      tokens: 0,
      cache: 0,
      runs: 0,
      returns: 0,
      done: r.done,
    };
    t.tokens += tok;
    t.cache += r.cache;
    t.runs += 1;
    if (r.role === 'developer') t.returns += 1;
    tickets.set(r.ticketKey, t);
  }
  const list = [...tickets.values()].map((t) => ({ ...t, returns: Math.max(0, t.returns - 1) }));
  const top = [...list].sort((a, b) => b.tokens - a.tokens);
  return {
    days: meta.days,
    scope: meta.scope,
    totals,
    perDay: [...perDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, v]) => ({ day, ...v })),
    tickets: top.slice(0, meta.limit ?? 20),
    scatter: list.flatMap((t) => (t.points ? [{ key: t.key, points: t.points, tokens: t.tokens }] : [])),
    pointStats: pointStats(list),
    roles: [...roles.values()].sort((a, b) => b.tokens - a.tokens).map((r) => ({ name: r.role, ...r })),
    models: [...models.values()].sort((a, b) => b.tokens - a.tokens),
    budget: meta.budget ?? { dailyTokens: null, weeklyTokens: null },
  };
}

/** Preview before a start: median of the point value against the daily budget. */
export function previewUsage(
  points: UsagePreview['points'],
  finished: readonly Pick<UsageTicket, 'points' | 'tokens' | 'done'>[],
  dailyTokens: number | null,
  usedToday: number,
): UsagePreview {
  const same = points ? finished.filter((t) => t.done && t.points === points).map((t) => t.tokens) : [];
  const med = same.length >= USAGE_MIN_SAMPLE ? median(same) : null;
  const percent = med !== null && dailyTokens ? Math.round((med / dailyTokens) * 1000) / 10 : null;
  return {
    points,
    median: med,
    sample: same.length,
    dailyTokens,
    usedToday,
    percent,
    exceeds: med !== null && dailyTokens !== null && usedToday + med > dailyTokens,
  };
}
