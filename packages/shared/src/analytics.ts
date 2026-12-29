import { z } from 'zod'
import { intents, languages, sentiments, outcomes } from './history.js'
export const periods = {
  today: 'Today',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  all: 'All time',
} as const
export const analyticsQuery = z.strictObject({
  range: z.enum(['today', '7d', '30d', 'all']).default('7d'),
})
export type RangeKey = z.output<typeof analyticsQuery>['range']
const count = z.int().nonnegative()
const rate = z.number().min(0).max(100).nullable()
export const analyticsSchema = z.object({
  total: count,
  ended: count,
  known: count,
  resolved: count,
  escalated: count,
  averageMs: z.number().nonnegative().nullable(),
  resolutionRate: rate,
  escalationRate: rate,
  sentiments: z.partialRecord(sentiments, count),
  intents: z.partialRecord(intents, count),
  languages: z.partialRecord(languages, count),
  followUp: z.partialRecord(outcomes, count),
  daily: z.array(z.object({ day: z.iso.date(), calls: count })),
  tools: z.object({ success: count, failure: count, successRate: rate, failureRate: rate }),
})
export type AnalyticsData = z.infer<typeof analyticsSchema>
