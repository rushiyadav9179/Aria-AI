import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { it, vi, afterEach, expect } from 'vitest'
import { CallHistory } from '../src/CallHistory'
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const show = () => render(<CallHistory api="http://localhost" />)
const reply = (data: unknown) => Response.json({ ok: true, data })
const id = '11ae6629-2252-4eeb-a33b-40a1358e2689'
const stamp = new Date().toISOString()
const row = {
  id,
  session: id,
  start: stamp,
  end: null,
  duration: 1234,
  state: 'Active',
  reason: null,
  language: 'English',
  intent: 'Shipping',
  sentiment: 'Neutral',
  outcome: 'Unknown',
  analysis: 'pending',
  count: 1,
  truncated: false,
}
it('loads empty history then handles a refresh error', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(reply({ rows: [], more: false }))
      .mockRejectedValueOnce(Error('secret')),
  )
  show()
  expect(screen.getByRole('status')).toBeTruthy()
  await screen.findByText(/No calls recorded/)
  fireEvent.click(screen.getByText('Refresh'))
  expect((await screen.findByRole('alert')).textContent).not.toContain('secret')
})
it('filters, paginates, opens an accessible pending summary and shows timestamped evidence', async () => {
  const list = () => reply({ rows: [row], more: true })
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(list())
    .mockResolvedValueOnce(list())
    .mockResolvedValueOnce(list())
    .mockResolvedValueOnce(
      reply({
        ...row,
        summary: null,
        verified: false,
        order: null,
        simulated: false,
        snapshot: {
          voice: 'Kore',
          tone: 'Formal',
          language: 'auto',
          speed: 1,
          responseLength: 'short',
          customized: false,
        },
        lines: [
          { seq: 1, text: 'Delivery time?', at: stamp, interrupted: false, speaker: 'customer' },
        ],
        tools: [
          {
            name: 'get_order_details',
            at: stamp,
            duration: 50,
            status: 'failure',
            outcome: 'verification_failed',
            correlation: id,
            error: 'verification_failed',
            reason: null,
            order: null,
            orderStatus: null,
            verified: false,
            args: { hasOrderId: true, hasPhoneDigits: true },
          },
        ],
      }),
    )
  vi.stubGlobal('fetch', fetch)
  show()
  await screen.findByText('Active')
  fireEvent.change(screen.getByLabelText('Sentiment'), { target: { value: 'Neutral' } })
  fireEvent.click(screen.getByText('Apply filters'))
  await screen.findByText('Active')
  expect(fetch.mock.calls[1]![0]).toContain('sentiment=Neutral')
  fireEvent.click(screen.getByText('Next'))
  await screen.findByText('Page 2')
  fireEvent.click(screen.getByText(id))
  await screen.findByText(/Summary pending/)
  expect(screen.getByText('Delivery time?')).toBeTruthy()
  expect(screen.getByText('00:00')).toBeTruthy()
  expect(screen.getByText('get_order_details')).toBeTruthy()
})
