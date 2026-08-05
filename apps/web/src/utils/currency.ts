import type { PortalVariant } from '@bakeryops/shared'

// Money the caller doesn't have renders as an em dash, never "$NaN".
//
// This is a backstop, not the mechanism: STAFF responses have their money
// fields stripped server-side (orders.service.sanitizeOrderForStaff), so the
// correct fix is for callers not to render money they shouldn't have. But
// `Intl.NumberFormat().format(undefined)` yields "$NaN", which leaked into the
// staff Orders list, so the formatter refuses to produce that no matter who
// calls it. The parameter is deliberately widened to accept undefined/null:
// sanitized payloads genuinely have these fields absent.
export const formatCurrency = (amount: number | undefined | null, currency: string): string => {
  if (amount === undefined || amount === null || Number.isNaN(amount)) return '—'
  return new Intl.NumberFormat('en-CA', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount)
}

// Every current product price is CAD regardless of variant (see
// prisma/seed.ts) — variant is accepted, not yet used, so the signature is
// ready the day a second-currency bakery needs a different default.
export const getDefaultCurrency = (_variant: PortalVariant): string => {
  return 'CAD'
}
