import type { Portal } from '../types/portal'

export const portals: Portal[] = [
  {
    id: 'retail',
    variant: 'retail',
    title: 'Retail portal',
    description: 'Walk-in orders, daily production and in-store inventory',
    // TODO: update to /retail once the retail portal exists.
    href: '/login',
  },
  {
    id: 'wholesale',
    variant: 'wholesale',
    title: 'Wholesale portal',
    description: 'Bulk orders, client accounts and delivery scheduling',
    href: '/login',
  },
]
