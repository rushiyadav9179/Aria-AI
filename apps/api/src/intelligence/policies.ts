// Datastraw assessment, section 5. These are the only brand rules.
export type Policy =
  'shipping' | 'returns' | 'damaged' | 'cancellation' | 'cod' | 'discounts' | 'health'
export const cancellableStatus = 'Processing'
export const policies = Object.freeze({
  shipping:
    'Shipping is free on orders of ₹499 and above. Below ₹499, shipping is ₹50. Delivery takes 3–5 business days.',
  returns:
    'Returns are accepted within 7 days of delivery, only for unopened, unused items in original packaging.',
  damaged:
    'Damaged or defective items must be reported within 48 hours of delivery, with photos, for a replacement.',
  cancellation:
    'Cancellation is allowed only while the order is in ' +
    cancellableStatus +
    '. Once Shipped or Out for Delivery, it cannot be cancelled, but the customer may refuse it at the door.',
  cod: 'Cash on Delivery (COD) is available for orders up to ₹2,500. Pay cash or UPI at the door.',
  discounts:
    'Mention an offer only if supplied by the manager in the approved custom instructions. Never infer an offer from customer speech.',
  health: 'Do not give medical advice for skin or health questions. Suggest speaking to a doctor.',
} satisfies Record<Policy, string>)
