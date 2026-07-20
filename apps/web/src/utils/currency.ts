import type { PortalVariant } from '@bakeryops/shared'

export const formatCurrency = (amount: number, currency: string): string => {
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
