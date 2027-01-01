import { setManagerCode } from '../src/access'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from '../src/App'
afterEach(() => {
  setManagerCode()
  vi.restoreAllMocks()
  cleanup()
  history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
})
const healthy = () => Response.json({ ok: true, data: { service: 'aria-api', status: 'healthy' } })
it('shows unlocked navigation and connection progress without fake calls', () => {
  setManagerCode('test-only-access')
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
  ).toBe(false)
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
  ['/manager', 'Manager access'],
  ['/manager/history', 'Manager access'],
  ['/manager/analytics', 'Manager access'],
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

it('checks manager access before loading settings and requires confirmation before reset', async () => {
  history.replaceState(null, '', '/manager')
  const api = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('health')) return healthy()
    if (new Headers(init?.headers).get('Authorization') !== 'Bearer test-only-access')
      return Response.json({ ok: false }, { status: 401 })
    return Response.json({ ok: true })
  })
  vi.stubGlobal('fetch', api)
  render(<App />)
  expect(api.mock.calls.some(([url]) => url.includes('/settings'))).toBe(false)
  const submit = (value: string) => {
    fireEvent.change(screen.getByLabelText('Manager access code'), { target: { value } })
    fireEvent.click(screen.getByText('Unlock'))
  }
  submit('wrong-code')
  await screen.findByText('Check your manager access code.')
  expect(screen.queryByText('Reset demo data')).toBeNull()
  submit('test-only-access')
  const reset = await screen.findByText('Reset demo data')
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  fireEvent.click(reset)
  expect(api.mock.calls.some(([url]) => url.endsWith('/reset'))).toBe(false)
  confirm.mockReturnValue(true)
  fireEvent.click(reset)
  await screen.findByText('Six demo orders restored.')
  expect(api.mock.calls.filter(([url]) => url.endsWith('/reset'))).toHaveLength(1)
})

it('requires a manager code and confirmation at the public sample orders reset', async () => {
  const api = vi.fn(async (url: string, init?: RequestInit) =>
    url.endsWith('/reset')
      ? Response.json(
          new Headers(init?.headers).get('Authorization') === 'Bearer test-only-access'
            ? { ok: true }
            : { ok: false, error: { message: 'Manager access code required.' } },
          {
            status:
              new Headers(init?.headers).get('Authorization') === 'Bearer test-only-access'
                ? 200
                : 401,
          },
        )
      : healthy(),
  )
  vi.stubGlobal('fetch', api)
  render(<App />)
  fireEvent.click(screen.getByText('Sample orders'))
  const reset = screen.getByRole('button', { name: 'Reset demo data' }) as HTMLButtonElement
  expect(reset.closest('details')?.querySelector('table')).toBeTruthy()
  expect(reset.disabled).toBe(true)
  const code = screen.getByLabelText('Manager access code for reset')
  fireEvent.change(code, { target: { value: 'wrong-code' } })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  fireEvent.click(reset)
  expect(api.mock.calls.filter(([url]) => url.endsWith('/reset'))).toHaveLength(0)
  confirm.mockReturnValue(true)
  fireEvent.click(reset)
  await screen.findByText('Manager access code required.')
  fireEvent.change(code, { target: { value: 'test-only-access' } })
  fireEvent.click(reset)
  await screen.findByText('Six demo orders restored.')
  expect(location.pathname).toBe('/')
  expect(reset.disabled).toBe(true)
})
