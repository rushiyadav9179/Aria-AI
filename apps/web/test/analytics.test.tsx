import { afterEach, it, expect, vi } from 'vitest'
import { cleanup, render, screen, fireEvent } from '@testing-library/react'
import { Analytics } from '../src/Analytics'
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const data = {
  total: 0,
  ended: 0,
  known: 0,
  resolved: 0,
  escalated: 0,
  averageMs: null,
  resolutionRate: null,
  escalationRate: null,
  sentiments: {},
  languages: {},
  intents: {},
  followUp: {},
  daily: [],
  tools: { success: 0, failure: 0, successRate: null, failureRate: null },
}
it('loads, changes the date range, handles failure and refreshes with no eligible rates', async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ok: true, data }))
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce(
      Response.json({
        ok: true,
        data: {
          ...data,
          total: 1,
          daily: [{ day: '2026-01-05', calls: 1 }],
          intents: { Unknown: 1 },
        },
      }),
    )
  vi.stubGlobal('fetch', api)
  render(<Analytics api="http://localhost" />)
  expect(screen.getByRole('status')).toBeTruthy()
  await screen.findByText('No calls in this period')
  fireEvent.change(screen.getByLabelText('Date range'), { target: { value: 'all' } })
  await screen.findByRole('alert')
  fireEvent.click(screen.getByText('Refresh'))
  await screen.findByText('Daily call volume')
  expect(api.mock.calls[2]![0]).toContain('range=all')
  expect(screen.getByText('Unknown')).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/NaN|Infinity/)
})
