import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Mail, MapPin, MessageCircle, Phone } from 'lucide-react'
import type { Client, Order, OrderFrequency } from '@bakeryops/shared'
import { apiClient } from '../../lib/api'
import { formatCurrency } from '../../utils/currency'
import { initialsOf } from '../../utils/initials'
import { STATUS_BADGES } from '../../utils/orderMeta'

interface ClientDetailDrawerProps {
  client: Client | null
  onClose: () => void
  onEdit: (client: Client) => void
  onChanged: (message: string) => void
}

const FREQUENCY_BADGES: Record<OrderFrequency, { label: string; className: string }> = {
  weekly: { label: 'Weekly', className: 'bg-brick-oven/10 text-brick-oven' },
  biweekly: { label: 'Biweekly', className: 'bg-espresso/10 text-espresso/70' },
  adhoc: { label: 'Ad hoc', className: 'bg-warm-dough text-espresso/50' },
}

function formatOrderDate(date: Date): string {
  const weekday = date.toLocaleDateString('en-US', { weekday: 'short' })
  const month = date.toLocaleDateString('en-US', { month: 'short' })
  return `${weekday} ${date.getDate()} ${month}`
}

function ClientDetailDrawer({ client, onClose, onEdit, onChanged }: ClientDetailDrawerProps) {
  const navigate = useNavigate()

  const [displayedClient, setDisplayedClient] = useState<Client | null>(null)
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [showDeactivateConfirm, setShowDeactivateConfirm] = useState(false)
  const [isDeactivating, setIsDeactivating] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const open = client !== null

  useEffect(() => {
    if (!client) return
    setDisplayedClient(client)
    setShowDeactivateConfirm(false)
    setActionError(null)
    setOrders(null)
    apiClient
      .get<Order[]>(`/api/orders/client/${client.id}`)
      .then(setOrders)
      .catch(() => setOrders([]))
  }, [client])

  async function handleDeactivate() {
    if (!displayedClient) return
    setIsDeactivating(true)
    setActionError(null)
    try {
      await apiClient.delete(`/api/clients/${displayedClient.id}`)
      onChanged('Client deactivated')
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setIsDeactivating(false)
    }
  }

  const frequency = displayedClient ? FREQUENCY_BADGES[displayedClient.orderFrequency] : null
  const hasContactDetails =
    displayedClient && (displayedClient.whatsappNumber || displayedClient.phone || displayedClient.email)
  const hasDeliveryDetails =
    displayedClient && (displayedClient.address || displayedClient.city || displayedClient.deliveryNotes)
  const recentOrders = orders?.slice(0, 5) ?? []

  return (
    <>
      <div
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-espresso/20 transition-opacity duration-300 ${
          open ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      />
      <div
        className={`fixed inset-x-0 bottom-0 z-50 max-h-[90vh] overflow-y-auto rounded-t-2xl bg-flour-white p-6 transition-transform duration-300 md:inset-y-0 md:right-0 md:left-auto md:h-full md:max-h-none md:w-full md:max-w-md md:rounded-t-none md:rounded-l-2xl md:p-8 ${
          open ? 'translate-x-0 translate-y-0' : 'translate-y-full md:translate-y-0 md:translate-x-full'
        }`}
      >
        {displayedClient && frequency && (
          <>
            <div className="flex items-start justify-between">
              <div>
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-warm-dough text-xl font-medium text-espresso">
                  {initialsOf(displayedClient.name)}
                </div>
                <h2 className="mt-3 font-display text-2xl text-espresso">{displayedClient.name}</h2>
                <span className={`mt-2 inline-block rounded-full px-2 py-0.5 text-xs ${frequency.className}`}>
                  {frequency.label}
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="flex h-8 w-8 shrink-0 items-center justify-center text-espresso/40 hover:text-espresso"
              >
                ×
              </button>
            </div>

            <div className="mt-6">
              <div className="text-xs font-medium uppercase tracking-wider text-espresso/50">Contact details</div>
              {hasContactDetails ? (
                <div className="mt-2 flex flex-col gap-2 text-sm text-espresso">
                  {displayedClient.whatsappNumber && (
                    <div className="flex items-center gap-2">
                      <MessageCircle className="h-4 w-4 text-espresso/40" />
                      {displayedClient.whatsappNumber}
                    </div>
                  )}
                  {displayedClient.phone && (
                    <div className="flex items-center gap-2">
                      <Phone className="h-4 w-4 text-espresso/40" />
                      {displayedClient.phone}
                    </div>
                  )}
                  {displayedClient.email && (
                    <div className="flex items-center gap-2">
                      <Mail className="h-4 w-4 text-espresso/40" />
                      {displayedClient.email}
                    </div>
                  )}
                </div>
              ) : (
                <p className="mt-2 text-sm text-espresso/50">
                  No contact details yet —{' '}
                  <button type="button" onClick={() => onEdit(displayedClient)} className="text-brick-oven hover:text-brick-oven/80">
                    Edit client
                  </button>
                </p>
              )}
            </div>

            {hasDeliveryDetails && (
              <div className="mt-6">
                <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-espresso/50">
                  <MapPin className="h-3.5 w-3.5" />
                  Delivery details
                </div>
                <div className="mt-2 flex flex-col gap-1 text-sm text-espresso">
                  {(displayedClient.address || displayedClient.city) && (
                    <div>
                      {displayedClient.address}
                      {displayedClient.address && displayedClient.city ? ', ' : ''}
                      {displayedClient.city}
                    </div>
                  )}
                  {displayedClient.deliveryNotes && (
                    <div className="text-espresso/60">{displayedClient.deliveryNotes}</div>
                  )}
                </div>
              </div>
            )}

            <div className="mt-6">
              <div className="text-xs font-medium uppercase tracking-wider text-espresso/50">QuickBooks customer</div>
              <div className="mt-2 text-sm text-espresso">
                {displayedClient.qbCustomerId ? (
                  <div className="flex flex-col gap-1">
                    <div>
                      Linked to QB customer ID: <span className="text-espresso/60">{displayedClient.qbCustomerId}</span>
                    </div>
                    {displayedClient.qbCustomerSyncedAt && (
                      <div className="text-xs text-espresso/40">
                        Synced{' '}
                        {new Date(displayedClient.qbCustomerSyncedAt).toLocaleDateString('en-US', {
                          weekday: 'short',
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-1 text-espresso/60">
                    <div>Not linked to QuickBooks yet</div>
                    <div className="text-xs text-espresso/40">
                      A customer record will be created automatically when the first invoice is generated for this
                      client.
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-6">
              <div className="text-xs font-medium uppercase tracking-wider text-espresso/50">Order history</div>
              {orders === null ? (
                <div className="mt-2 flex flex-col gap-2">
                  <div className="h-10 animate-pulse rounded bg-warm-dough" />
                  <div className="h-10 animate-pulse rounded bg-warm-dough" />
                </div>
              ) : recentOrders.length === 0 ? (
                <p className="mt-2 text-sm text-espresso/50">No orders yet</p>
              ) : (
                <div className="mt-2 flex flex-col">
                  {recentOrders.map((order) => {
                    const badge = STATUS_BADGES[order.status]
                    const productsSummary = order.items.map((item) => `${item.quantity} ${item.name}`).join(', ')
                    return (
                      <div key={order.id} className="border-b border-espresso/10 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs text-espresso/40">{formatOrderDate(new Date(order.createdAt))}</span>
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${badge.className}`}>
                            {badge.label}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2">
                          <span className="min-w-0 flex-1 truncate text-xs text-espresso/60">{productsSummary}</span>
                          <span className="shrink-0 text-sm font-medium text-espresso">
                            {formatCurrency(order.totalAmount, order.currency)}
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
              <button
                type="button"
                onClick={() => navigate(`/wholesale/orders?clientId=${displayedClient.id}`)}
                className="mt-3 text-sm font-medium text-brick-oven hover:text-brick-oven/80"
              >
                View all orders →
              </button>
            </div>

            {actionError && <p className="mt-4 text-xs text-brick-oven">{actionError}</p>}

            <div className="mt-8">
              {showDeactivateConfirm ? (
                <div className="rounded-xl border border-brick-oven/20 bg-brick-oven/5 p-4">
                  <p className="text-sm text-espresso">
                    Are you sure you want to deactivate {displayedClient.name}? They won't appear in new orders.
                  </p>
                  <div className="mt-3 flex items-center gap-3">
                    <button
                      type="button"
                      disabled={isDeactivating}
                      onClick={handleDeactivate}
                      className="rounded-lg bg-brick-oven px-4 py-2 text-sm text-white disabled:opacity-60"
                    >
                      {isDeactivating ? 'Deactivating...' : 'Yes, deactivate'}
                    </button>
                    <button
                      type="button"
                      disabled={isDeactivating}
                      onClick={() => setShowDeactivateConfirm(false)}
                      className="text-sm text-espresso/50 hover:text-espresso"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => onEdit(displayedClient)}
                    className="min-h-12 rounded-lg border border-espresso/20 text-espresso"
                  >
                    Edit client
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowDeactivateConfirm(true)}
                    className="text-sm text-espresso/40 hover:text-espresso/60"
                  >
                    Deactivate client
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </>
  )
}

export default ClientDetailDrawer
