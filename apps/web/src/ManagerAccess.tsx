import { useState } from 'react'
import { managerFetch, setManagerCode } from './access'

export function Access({ api, unlock }: { api: string; unlock: () => void }) {
  const [error, warn] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="mt-6 max-w-md space-y-4"
      onSubmit={async (e) => {
        e.preventDefault()
        if (busy) return
        const code = String(new FormData(e.currentTarget).get('code'))
        setBusy(true)
        warn('')
        try {
          const response = await managerFetch(
            api + '/api/manager/access',
            { signal: AbortSignal.timeout(10000) },
            code,
          )
          if (response.ok && (await response.json()).ok === true) {
            setManagerCode(code)
            unlock()
          } else
            warn(
              response.status === 429
                ? 'Too many attempts. Wait one minute.'
                : response.status === 503
                  ? 'Manager access is not configured on the server.'
                  : 'Check your manager access code.',
            )
        } catch {
          warn('Cannot reach the API. Check the connection and try again.')
        } finally {
          setBusy(false)
        }
      }}
    >
      <h1>Manager access</h1>
      <label className="block text-sm">
        Manager access code
        <input
          type="password"
          name="code"
          autoComplete="current-password"
          required
          maxLength={128}
          className="mt-2 block w-full rounded-lg border border-stone-300 bg-white p-3"
        />
      </label>
      <button className="dial" disabled={busy}>
        {busy ? 'Checking…' : 'Unlock'}
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  )
}

export function DemoReset({
  api,
  busy,
  needsCode = false,
}: {
  api: string
  busy: boolean
  needsCode?: boolean
}) {
  const [code, setCode] = useState('')
  const [pending, wait] = useState(false)
  const [message, show] = useState('')
  return (
    <section className="demo-reset">
      <div>
        <h2 className="font-semibold">Demo orders</h2>
        <p>Restore all six sample orders. Call history and voice settings stay unchanged.</p>
        {needsCode && (
          <label>
            Manager access code for reset{' '}
            <input
              type="password"
              autoComplete="off"
              maxLength={128}
              value={code}
              disabled={busy || pending}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
        )}
        {message && <p role="status">{message}</p>}
      </div>
      <button
        disabled={busy || pending || (needsCode && !code)}
        onClick={async () => {
          if (
            !window.confirm('Restore all six original orders? This will undo demo cancellations.')
          )
            return
          wait(true)
          show('')
          try {
            const res = await managerFetch(
              api + '/api/manager/reset',
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ confirm: true }),
                signal: AbortSignal.timeout(20000),
              },
              needsCode ? code : undefined,
            )
            const data = await res.json()
            show(
              res.ok && data.ok === true
                ? 'Six demo orders restored.'
                : (data.error?.message ?? 'Reset unconfirmed. Check order status.'),
            )
          } catch {
            show('Reset unconfirmed. Check the API and order status before retrying.')
          } finally {
            setCode('')
            wait(false)
          }
        }}
      >
        {pending ? 'Restoring…' : 'Reset demo data'}
      </button>
    </section>
  )
}
