import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from '../src/App'
afterEach(() => {
  cleanup()
  history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
})
const healthy = () => Response.json({ ok: true, data: { service: 'aria-api', status: 'healthy' } })
it('shows navigation and connection progress without fake calls', () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => {})),
  )
  render(<App />)
  expect(screen.getByRole('status').textContent).toContain('Checking')
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Talk to Aria')
  expect(screen.queryByLabelText(/Speed/)).toBeNull()
  fireEvent.click(screen.getByRole('link', { name: 'Manager portal' }))
  expect(location.pathname).toBe('/manager')
  expect(screen.getByLabelText(/Speed/)).toBeTruthy()
  expect(
    (screen.getByRole('button', { name: 'Reset demo data' }) as HTMLButtonElement).disabled,
  ).toBe(true)
  for (const name of ['Call History', 'Analytics']) {
    fireEvent.click(screen.getByRole('link', { name }))
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(name)
  }
  expect(screen.queryByRole('button', { name: /start call/i })).toBeNull()
})
it('renders a successful health check', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(healthy()))
  render(<App />)
  expect(await screen.findByText('API connected')).toBeTruthy()
})
it('recovers from a network error on retry', async () => {
  const health = vi.fn().mockRejectedValueOnce(Error()).mockResolvedValueOnce(healthy())
  vi.stubGlobal('fetch', (url: string) =>
    url.endsWith('/health') ? health() : Promise.reject(Error()),
  )
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: 'Retry connection' }))
  expect(await screen.findByText('API connected')).toBeTruthy()
})
it('rejects a mismatched response even with HTTP 200', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ok: true })))
  render(<App />)
  expect(await screen.findByText('API unavailable')).toBeTruthy()
})

it.each([
  ['/', 'Talk to Aria'],
  ['/manager', 'Voice settings'],
  ['/manager/history', 'Call History'],
  ['/manager/analytics', 'Analytics'],
])('supports a direct load of %s', (path, title) => {
  vi.stubGlobal('fetch', () => new Promise(() => {}))
  history.replaceState(null, '', path!)
  render(<App />)
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(title)
})
it('lists the public test orders with diagnostics closed and no manager controls', () => {
  vi.stubGlobal('fetch', () => new Promise(() => {}))
  render(<App />)
  fireEvent.click(screen.getByText('Sample orders'))
  expect(screen.getAllByText(/^ORD-10[1-6]$/)).toHaveLength(6)
  expect(screen.getByText('1177')).toBeTruthy()
  expect(screen.getByText('Technical diagnostics').closest('details')?.open).toBe(false)
  expect(screen.queryByText('Save settings')).toBeNull()
})
