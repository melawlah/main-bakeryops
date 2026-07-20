import { Mail, MessageCircle, MessageSquare, PenLine, type LucideIcon } from 'lucide-react'
import type { OrderChannel, OrderStatus } from '@bakeryops/shared'

// Single source of truth for channel/status presentation — previously
// duplicated separately in OrdersPage.tsx and OrderDetailDrawer.tsx (and
// would have been a third and fourth copy in the clients pages/drawers).
export const CHANNEL_META: Record<OrderChannel, { label: string; icon: LucideIcon }> = {
  whatsapp: { label: 'WhatsApp', icon: MessageCircle },
  sms: { label: 'SMS', icon: MessageSquare },
  manual: { label: 'Manual', icon: PenLine },
  email: { label: 'Email', icon: Mail },
}

export const STATUS_BADGES: Record<OrderStatus, { label: string; className: string }> = {
  PENDING: { label: 'Needs review', className: 'bg-golden-crust/15 text-golden-crust' },
  CONFIRMED: { label: 'Confirmed', className: 'bg-brick-oven/10 text-brick-oven' },
  FULFILLED: { label: 'Fulfilled', className: 'bg-espresso/10 text-espresso/70' },
  CANCELLED: { label: 'Cancelled', className: 'bg-espresso/5 text-espresso/40' },
}
