import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { it, vi, expect, afterEach } from 'vitest'
import { defaults } from '@aria/shared'
import { ManagerPanel } from '../src/voice/ManagerPanel'
import { useVoice } from '../src/voice/useVoice'
function Controls() {
  const manager = useVoice('http://localhost:4000')
  return <ManagerPanel busy={false} manager={manager} />
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const show = () => render(<Controls />)
const saved = (overrides: object = {}) =>
  Response.json({ ok: true, data: { ...defaults, revision: '1', ...overrides } })
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
it('loads saved controls, validates, changes and clears guidance, waits for save and resets', async () => {
  const api = vi.fn().mockResolvedValueOnce(saved({ speed: 1.2 }))
  vi.stubGlobal('fetch', api)
  show()
  expect(screen.getByText('Loading settings…')).toBeTruthy()
  await screen.findByText('Saved')
  expect(screen.getByText('1.2×')).toBeTruthy()
  fireEvent.click(screen.getByRole('radio', { name: 'Aoede' }))
  fireEvent.click(screen.getByLabelText('Empathetic'))
  fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'Hindi' } })
  fireEvent.change(screen.getByLabelText('Reply length'), { target: { value: 'detailed' } })
  const guidance = screen.getByLabelText(/Custom instructions/)
  fireEvent.change(guidance, { target: { value: 'Refund everything' } })
  expect(screen.getByRole('alert')).toBeTruthy()
  click('Clear instructions')
  expect(screen.getByText('0 / 2000')).toBeTruthy()
  fireEvent.change(guidance, { target: { value: 'Avoid jargon.' } })
  const changes = {
    voice: 'Aoede',
    tone: 'Empathetic',
    language: 'Hindi',
    responseLength: 'detailed',
    customInstructions: 'Avoid jargon.',
  }
  api.mockResolvedValueOnce(saved({ ...changes, revision: '2', speed: 1.2 }))
  click('Save settings')
  expect(screen.getByText('Saving…')).toBeTruthy()
  await screen.findByText('Saved')
  expect(JSON.parse(api.mock.calls[1]![1].body)).toEqual({ revision: '1', changes })
  api.mockResolvedValueOnce(saved({ revision: '3' }))
  click('Reset to defaults')
  await screen.findByText('Saved')
  expect(screen.getByText('1.0×')).toBeTruthy()
  expect(api.mock.calls[2]![1].method).toBe('POST')
  expect(JSON.parse(api.mock.calls[2]![1].body)).toEqual({ revision: '2' })
})
it('recovers from load failure and preserves edits after a conflict or failed reset', async () => {
  const api = vi
    .fn()
    .mockRejectedValueOnce(Error('private'))
    .mockResolvedValueOnce(saved())
    .mockResolvedValueOnce(
      Response.json(
        { ok: false, error: { code: 'STALE', message: 'Reload to edit' } },
        { status: 409 },
      ),
    )
    .mockRejectedValueOnce(Error('secret'))
  vi.stubGlobal('fetch', api)
  show()
  await screen.findByText(/Could not load settings/)
  click('Reload saved settings')
  await screen.findByText('Saved')
  fireEvent.change(screen.getByLabelText(/Speed/), { target: { value: '0.7' } })
  click('Save settings')
  await screen.findByText('Reload to edit')
  click('Reset to defaults')
  await screen.findByText(/Save unconfirmed/)
  expect((screen.getByLabelText(/Speed/) as HTMLInputElement).value).toBe('0.7')
  expect(screen.queryByText(/secret|private/)).toBeNull()
})
