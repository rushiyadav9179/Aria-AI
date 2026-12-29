import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from '../src/App'
afterEach(() => {
  cleanup()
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
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Voice Agent')
  for (const name of ['Call History', 'Analytics']) {
    fireEvent.click(screen.getByRole('button', { name }))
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
