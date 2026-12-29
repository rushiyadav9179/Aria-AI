import { Verification, lookupName, fields } from '../src/intelligence/tools.js'
const denied = { verified: false, error: 'Verification failed' } as const
export function lookup(input: unknown) {
  const result = fields.safeParse(input)
  return result.success && result.data.order_id === 'ORD-103' && result.data.phone_digits === '1177'
    ? ({ verified: true, status: 'Processing' } as const)
    : denied
}

export class MockTools extends Verification {
  invoke(name: unknown, args: unknown) {
    const pair = this.authorize(name, args)
    if (name !== lookupName) return { verified: false, error: 'Unsupported tool' }
    if (!pair) return denied
    const result = lookup(pair)
    this.complete(result.verified)
    return result
  }
}
