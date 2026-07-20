import { useEffect, useState } from 'react'
import type { Order, OrderStatus } from '@bakeryops/shared'
import { apiClient } from '../../lib/api'
import { formatCurrency } from '../../utils/currency'
import { CHANNEL_META, STATUS_BADGES } from '../../utils/orderMeta'

interface OrderDetailDrawerProps {
  order: Order | null
  onClose: () => void
  onStatusChanged: (message: string) => void
}

function formatReceivedAt(date: Date): string {
  const datePart = date.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'short' })
  const timePart = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()
  return `${datePart}, ${timePart}`
}

function formatDate(value?: Date): string {
  if (!value) return ''
  return new Date(value).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
}

function OrderDetailDrawer({ order, onClose, onStatusChanged }: OrderDetailDrawerProps) {
  const [displayedOrder, setDisplayedOrder] = useState<Order | null>(null)
  const [isUpdating, setIsUpdating] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [qbConnected, setQbConnected] = useState(false)
  const [isCreatingInvoice, setIsCreatingInvoice] = useState(false)
  const [qbMessage, setQbMessage] = useState<string | null>(null)

  useEffect(() => {
    if (order) {
      setDisplayedOrder(order)
      setActionError(null)
      setQbMessage(null)
      // Connection status drives the invoice section's copy/enablement.
      apiClient
        .get<{ isConnected: boolean }>('/api/quickbooks/status')
        .then((s) => setQbConnected(s.isConnected))
        .catch(() => setQbConnected(false))
    }
  }, [order])

  const open = order !== null

  // Re-fetch the single order so the invoice section updates in place (the
  // drawer stays open — QB actions don't change order status).
  async function refetchOrder(id: string) {
    try {
      const fresh = await apiClient.get<Order>(`/api/orders/${id}`)
      setDisplayedOrder(fresh)
    } catch {
      /* non-fatal — keep the current view */
    }
  }

  async function handleCreateInvoice() {
    if (!displayedOrder) return
    setIsCreatingInvoice(true)
    setQbMessage(null)
    try {
      await apiClient.post(`/api/quickbooks/invoices/${displayedOrder.id}`, {})
      await refetchOrder(displayedOrder.id)
      setQbMessage('Invoice created and sent to client')
    } catch (err) {
      setQbMessage(err instanceof Error ? err.message : 'Failed to create invoice — check QuickBooks connection')
    } finally {
      setIsCreatingInvoice(false)
    }
  }

  async function handleSyncPayment() {
    if (!displayedOrder) return
    setQbMessage(null)
    try {
      const result = await apiClient.post<{ paymentStatus: string }>(
        `/api/quickbooks/invoices/${displayedOrder.id}/sync`,
        {},
      )
      await refetchOrder(displayedOrder.id)
      setQbMessage(`Payment status updated: ${result.paymentStatus}`)
    } catch (err) {
      setQbMessage(err instanceof Error ? err.message : 'Failed to sync payment status')
    }
  }

  async function updateStatus(status: OrderStatus, successMessage: string) {
    if (!displayedOrder) return
    setIsUpdating(true)
    setActionError(null)
    try {
      await apiClient.patch(`/api/orders/${displayedOrder.id}/status`, { status })
      onStatusChanged(successMessage)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setIsUpdating(false)
    }
  }

  const badge = displayedOrder ? STATUS_BADGES[displayedOrder.status] : null
  const channelMeta = displayedOrder ? CHANNEL_META[displayedOrder.channel] : null
  const ChannelIcon = channelMeta?.icon
  const displayName = displayedOrder ? (displayedOrder.client?.name ?? displayedOrder.customerName) : ''
  const clientContact = displayedOrder?.client
    ? (displayedOrder.client.phone ?? displayedOrder.client.whatsappNumber ?? displayedOrder.client.email)
    : undefined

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
        {displayedOrder && badge && (
          <>
            <div className="flex items-start justify-between">
              <div>
                <h2 className="font-display text-xl text-espresso">{displayName}</h2>
                <span className={`mt-2 inline-block rounded-full px-2 py-1 text-xs font-medium ${badge.className}`}>
                  {badge.label}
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

            <div className="mt-6 flex flex-col gap-2 text-sm">
              <div className="text-espresso/70">
                <span className="text-espresso/40">Received: </span>
                {formatReceivedAt(new Date(displayedOrder.createdAt))}
              </div>
              <div className="flex items-center gap-2 text-espresso/70">
                <span className="text-espresso/40">Channel:</span>
                {ChannelIcon && <ChannelIcon className="h-4 w-4 text-espresso/40" />}
                {channelMeta?.label}
              </div>
              {clientContact && (
                <div className="text-espresso/70">
                  <span className="text-espresso/40">Contact: </span>
                  {clientContact}
                </div>
              )}
            </div>

            <div className="mt-6">
              {displayedOrder.items.map((item) => (
                <div key={item.id} className="flex items-center justify-between border-b border-espresso/10 py-2 text-sm">
                  <div className="flex-1 text-espresso">{item.name}</div>
                  <div className="w-12 text-center text-espresso/60">{item.quantity}</div>
                  <div className="w-20 text-right text-espresso/60">
                    {formatCurrency(item.unitPrice, displayedOrder.currency)}
                  </div>
                  <div className="w-20 text-right text-espresso">
                    {formatCurrency(item.totalPrice, displayedOrder.currency)}
                  </div>
                </div>
              ))}
              <div className="flex items-center justify-between py-2 text-sm font-medium text-espresso">
                <div className="flex-1">Total</div>
                <div>{formatCurrency(displayedOrder.totalAmount, displayedOrder.currency)}</div>
              </div>
            </div>

            {displayedOrder.messageBody && (
              <div className="mt-6">
                <div className="text-xs font-medium uppercase tracking-wider text-espresso/50">Original message</div>
                <p className="mt-2 rounded-lg bg-warm-dough p-3 text-sm text-espresso">{displayedOrder.messageBody}</p>
              </div>
            )}

            {displayedOrder.notes && (
              <div className="mt-6">
                <div className="text-xs font-medium uppercase tracking-wider text-espresso/50">Notes</div>
                <p className="mt-2 rounded-lg bg-warm-dough p-3 text-sm text-espresso">{displayedOrder.notes}</p>
              </div>
            )}

            {actionError && <p className="mt-4 text-xs text-brick-oven">{actionError}</p>}

            {displayedOrder.status === 'PENDING' && (
              <div className="mt-6 flex flex-col gap-2">
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => updateStatus('CONFIRMED', 'Order confirmed')}
                  className="min-h-12 rounded-lg bg-brick-oven text-white disabled:opacity-60"
                >
                  Confirm order
                </button>
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => updateStatus('CANCELLED', 'Order cancelled')}
                  className="min-h-12 rounded-lg border border-espresso/20 text-espresso/50 disabled:opacity-60"
                >
                  Cancel order
                </button>
              </div>
            )}

            {displayedOrder.status === 'CONFIRMED' && (
              <div className="mt-6">
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => updateStatus('FULFILLED', 'Order fulfilled')}
                  className="min-h-12 w-full rounded-lg bg-espresso text-white disabled:opacity-60"
                >
                  Mark as fulfilled
                </button>
              </div>
            )}

            {/* QuickBooks invoice — only for fulfilled orders. */}
            {displayedOrder.status === 'FULFILLED' && (
              <div className="mt-4 border-t border-espresso/10 pt-4">
                <p className="mb-3 text-xs font-medium uppercase tracking-wider text-espresso/50">Invoice</p>

                {displayedOrder.qbInvoiceId ? (
                  <div className="rounded-xl bg-warm-dough p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-sm font-medium text-espresso">
                        Invoice #{displayedOrder.qbInvoiceNumber}
                      </span>
                      <span
                        className={`rounded-full px-2 py-1 text-xs font-medium ${
                          displayedOrder.qbPaymentStatus === 'paid'
                            ? 'bg-espresso/10 text-espresso'
                            : displayedOrder.qbPaymentStatus === 'partial'
                              ? 'bg-golden-crust/15 text-golden-crust'
                              : 'bg-brick-oven/10 text-brick-oven'
                        }`}
                      >
                        {displayedOrder.qbPaymentStatus === 'paid'
                          ? 'Paid ✓'
                          : displayedOrder.qbPaymentStatus === 'partial'
                            ? 'Partially paid'
                            : 'Unpaid'}
                      </span>
                    </div>
                    <p className="text-xs text-espresso/40">Invoiced {formatDate(displayedOrder.qbInvoiceSyncedAt)}</p>
                    <button
                      type="button"
                      onClick={handleSyncPayment}
                      className="mt-2 text-xs text-espresso/50 hover:text-espresso"
                    >
                      ↻ Sync payment status
                    </button>
                  </div>
                ) : (
                  <div className="rounded-xl bg-warm-dough p-3">
                    <p className="mb-2 text-sm text-espresso/60">No invoice yet</p>
                    <button
                      type="button"
                      onClick={handleCreateInvoice}
                      disabled={isCreatingInvoice || !qbConnected}
                      className="w-full rounded-lg bg-brick-oven px-4 py-2 text-sm text-white disabled:opacity-60"
                    >
                      {isCreatingInvoice ? 'Creating invoice...' : 'Create QuickBooks invoice'}
                    </button>
                    <p className="mt-1 text-center text-xs text-espresso/40">
                      {qbConnected
                        ? 'Invoice will be emailed to client automatically'
                        : 'Connect QuickBooks in Settings to enable invoicing'}
                    </p>
                  </div>
                )}
                {qbMessage && <p className="mt-2 text-xs text-espresso/60">{qbMessage}</p>}
              </div>
            )}
          </>
        )}
      </div>
    </>
  )
}

export default OrderDetailDrawer
