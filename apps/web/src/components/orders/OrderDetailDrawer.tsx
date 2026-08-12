import { useEffect, useState } from 'react'
import type { Order, OrderStatus } from '@bakeryops/shared'
import { useAuth } from '../../context/AuthContext'
import { apiClient } from '../../lib/api'
import { formatCurrency } from '../../utils/currency'
import { CHANNEL_META, STATUS_BADGES } from '../../utils/orderMeta'

interface OrderDetailDrawerProps {
  order: Order | null
  onClose: () => void
  onStatusChanged: (message: string) => void
  // Refresh the list behind the drawer without closing it — used after
  // delivered quantities are saved, since the user stays in the order.
  onOrderUpdated?: (message: string) => void
  // Open the order in the edit drawer. Owner/admin only, unfulfilled orders.
  onEditOrder?: (order: Order) => void
}

// One row of the delivered-quantity editor.
interface DeliveryEdit {
  orderItemId: string
  name: string
  ordered: number
  delivered: number
}

function loaves(n: number): string {
  return n === 1 ? 'loaf' : 'loaves'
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

function OrderDetailDrawer({ order, onClose, onStatusChanged, onOrderUpdated, onEditOrder }: OrderDetailDrawerProps) {
  // isAdmin gates money; isOwner gates reversal/delete.
  const { isAdmin, isOwner } = useAuth()
  const [displayedOrder, setDisplayedOrder] = useState<Order | null>(null)
  const [isUpdating, setIsUpdating] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [qbConnected, setQbConnected] = useState(false)
  const [isCreatingInvoice, setIsCreatingInvoice] = useState(false)
  const [qbMessage, setQbMessage] = useState<string | null>(null)
  const [showDeliveryEdit, setShowDeliveryEdit] = useState(false)
  const [deliveryEdits, setDeliveryEdits] = useState<DeliveryEdit[]>([])
  const [isSavingDelivered, setIsSavingDelivered] = useState(false)
  const [deliveryError, setDeliveryError] = useState<string | null>(null)
  const [showReversal, setShowReversal] = useState(false)
  const [reversalReason, setReversalReason] = useState('')
  const [isReversing, setIsReversing] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  // Separate from actionError, which renders higher up next to the status
  // buttons — a reversal/delete failure needs to appear in its own panel.
  const [dangerError, setDangerError] = useState<string | null>(null)

  // Seed the editor from the order: an item with nothing recorded yet defaults
  // to its ordered quantity, so the common "everything arrived as ordered" case
  // is a single Save.
  function editsFromOrder(source: Order): DeliveryEdit[] {
    return source.items.map((item) => ({
      orderItemId: item.id,
      name: item.name,
      ordered: item.quantity,
      delivered: item.deliveredQuantity ?? item.quantity,
    }))
  }

  useEffect(() => {
    if (order) {
      setDisplayedOrder(order)
      setActionError(null)
      setQbMessage(null)
      setShowDeliveryEdit(false)
      setDeliveryError(null)
      setDeliveryEdits(editsFromOrder(order))
      setShowReversal(false)
      setReversalReason('')
      setShowDeleteConfirm(false)
      setDangerError(null)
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

  function updateDeliveryEdit(orderItemId: string, delivered: number) {
    setDeliveryEdits((prev) =>
      prev.map((e) => (e.orderItemId === orderItemId ? { ...e, delivered } : e)),
    )
  }

  async function handleSaveDelivered() {
    if (!displayedOrder) return
    const invalid = deliveryEdits.find((e) => !Number.isInteger(e.delivered) || e.delivered < 0)
    if (invalid) {
      setDeliveryError(`Delivered quantity for ${invalid.name} must be a whole number of 0 or more.`)
      return
    }
    setIsSavingDelivered(true)
    setDeliveryError(null)
    try {
      // The response is the updated order, so the drawer reflects the new
      // quantities without a second round trip.
      const updated = await apiClient.patch<Order>(`/api/orders/${displayedOrder.id}/delivered`, {
        items: deliveryEdits.map((e) => ({ orderItemId: e.orderItemId, deliveredQuantity: e.delivered })),
      })
      setDisplayedOrder(updated)
      setDeliveryEdits(editsFromOrder(updated))
      setShowDeliveryEdit(false)
      // Refresh the list behind us so the variance flag shows there too, but
      // keep the drawer open on the order the user is looking at.
      onOrderUpdated?.('Delivered quantities updated')
    } catch (err) {
      setDeliveryError(err instanceof Error ? err.message : 'Could not save delivered quantities. Try again.')
    } finally {
      setIsSavingDelivered(false)
    }
  }

  // Reversal keeps the drawer open on the (now CONFIRMED) order so the owner can
  // immediately correct delivered quantities or re-fulfil.
  async function handleReversal() {
    if (!displayedOrder || !reversalReason.trim()) return
    setIsReversing(true)
    setDangerError(null)
    try {
      const updated = await apiClient.patch<Order>(`/api/orders/${displayedOrder.id}/status`, {
        status: 'CONFIRMED',
        reversalReason: reversalReason.trim(),
      })
      setDisplayedOrder(updated)
      setDeliveryEdits(editsFromOrder(updated))
      setShowReversal(false)
      setReversalReason('')
      onOrderUpdated?.('Order reversed to confirmed')
    } catch (err) {
      setDangerError(err instanceof Error ? err.message : 'Could not reverse the order. Try again.')
    } finally {
      setIsReversing(false)
    }
  }

  async function handleDelete() {
    if (!displayedOrder) return
    setIsDeleting(true)
    setDangerError(null)
    try {
      await apiClient.delete(`/api/orders/${displayedOrder.id}`)
      // Closes the drawer, refetches the list and toasts.
      onStatusChanged('Order deleted')
    } catch (err) {
      setDangerError(err instanceof Error ? err.message : 'Could not delete the order. Try again.')
    } finally {
      setIsDeleting(false)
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
              {displayedOrder.items.map((item) => {
                const delivered = item.deliveredQuantity
                const hasDelivered = delivered !== undefined && delivered !== null
                const variance = hasDelivered && delivered !== item.quantity
                const billedQty = hasDelivered ? delivered : item.quantity
                // Prices are absent entirely on STAFF responses (the API strips
                // them), so render money only when it's actually present rather
                // than duplicating the role check client-side.
                const hasPricing = isAdmin && typeof item.unitPrice === 'number'
                return (
                  <div
                    key={item.id}
                    className="flex items-start justify-between gap-3 border-b border-espresso/10 py-3 text-sm"
                  >
                    <div className="flex-1">
                      <p className="font-medium text-espresso">{item.name}</p>
                      <p className="mt-0.5 text-xs text-espresso/50">
                        Ordered: {item.quantity} {loaves(item.quantity)}
                      </p>
                      {hasDelivered && (
                        <p
                          className={`text-xs ${
                            variance ? 'font-medium text-golden-crust' : 'text-espresso/50'
                          }`}
                        >
                          Delivered: {delivered} {loaves(delivered)}
                          {variance && (
                            <span className="ml-1">
                              ({delivered > item.quantity ? '+' : ''}
                              {delivered - item.quantity})
                            </span>
                          )}
                        </p>
                      )}
                    </div>
                    {hasPricing && (
                      <div className="shrink-0 text-right">
                        <p className="font-medium text-espresso">
                          {formatCurrency(billedQty * item.unitPrice, displayedOrder.currency)}
                        </p>
                        {variance && (
                          <p className="text-xs text-espresso/40 line-through">
                            {formatCurrency(item.totalPrice, displayedOrder.currency)}
                          </p>
                        )}
                        <p className="text-xs text-espresso/40">
                          {formatCurrency(item.unitPrice, displayedOrder.currency)} each
                        </p>
                      </div>
                    )}
                  </div>
                )
              })}
              {isAdmin && typeof displayedOrder.totalAmount === 'number' && (
                <div className="flex items-start justify-between py-2 text-sm font-medium text-espresso">
                  <div className="flex-1">
                    {typeof displayedOrder.deliveredAmount === 'number' ? 'Total delivered' : 'Total'}
                  </div>
                  <div className="text-right">
                    <div>
                      {formatCurrency(
                        displayedOrder.deliveredAmount ?? displayedOrder.totalAmount,
                        displayedOrder.currency,
                      )}
                    </div>
                    {typeof displayedOrder.deliveredAmount === 'number' &&
                      displayedOrder.hasDeliveryVariance && (
                        <div className="text-xs font-normal text-espresso/40 line-through">
                          {formatCurrency(displayedOrder.totalAmount, displayedOrder.currency)}
                        </div>
                      )}
                  </div>
                </div>
              )}

              {/* Delivered quantities — open to every role: whoever ran the
                  delivery is usually the one who knows. Hidden once the order is
                  invoiced, since changing it then would silently diverge from
                  what the client was billed. The service accepts CONFIRMED and
                  FULFILLED (the brief's prose says "after confirmed" while its
                  button snippet said FULFILLED-only — the permissive reading
                  matches the service). */}
              {(displayedOrder.status === 'FULFILLED' || displayedOrder.status === 'CONFIRMED') &&
                !displayedOrder.qbInvoiceId &&
                !showDeliveryEdit && (
                  <button
                    type="button"
                    onClick={() => setShowDeliveryEdit(true)}
                    className="mt-4 min-h-12 w-full rounded-xl border border-espresso/20 px-4 text-sm font-medium text-espresso transition-colors hover:bg-warm-dough"
                  >
                    Update delivered quantities
                  </button>
                )}

              {displayedOrder.qbInvoiceId && displayedOrder.hasDeliveryVariance && (
                <p className="mt-2 text-center text-xs text-golden-crust">
                  ⚠ Delivered quantities differ from the invoice — verify with the client
                </p>
              )}

              {showDeliveryEdit && (
                <div className="mt-4 rounded-xl bg-warm-dough p-4">
                  <p className="mb-3 text-sm font-medium text-espresso">Update delivered quantities</p>
                  {deliveryEdits.map((edit) => (
                    <div key={edit.orderItemId} className="mb-3 flex items-center gap-3">
                      <span className="flex-1 text-sm text-espresso">{edit.name}</span>
                      <span className="shrink-0 text-xs text-espresso/40">ordered: {edit.ordered}</span>
                      <input
                        type="number"
                        inputMode="numeric"
                        value={edit.delivered}
                        onChange={(e) => updateDeliveryEdit(edit.orderItemId, Number(e.target.value))}
                        min={0}
                        step={1}
                        aria-label={`Delivered quantity for ${edit.name}`}
                        className="w-20 shrink-0 rounded-lg border border-espresso/10 bg-white px-3 py-2 text-center text-sm text-espresso outline-none focus:border-brick-oven/50"
                      />
                    </div>
                  ))}
                  {deliveryError && <p className="mb-2 text-xs text-brick-oven">{deliveryError}</p>}
                  <div className="mt-4 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={handleSaveDelivered}
                      disabled={isSavingDelivered}
                      className="min-h-12 flex-1 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white disabled:opacity-60"
                    >
                      {isSavingDelivered ? 'Saving...' : 'Save delivered quantities'}
                    </button>
                    <button
                      type="button"
                      disabled={isSavingDelivered}
                      onClick={() => {
                        setShowDeliveryEdit(false)
                        setDeliveryError(null)
                        setDeliveryEdits(editsFromOrder(displayedOrder))
                      }}
                      className="px-4 py-2 text-sm text-espresso/50 hover:text-espresso"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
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

            {/* Edit — owner/admin, and only while the order can still change.
                Hidden once invoiced, matching the service's own refusal. */}
            {isAdmin &&
              onEditOrder &&
              (displayedOrder.status === 'PENDING' || displayedOrder.status === 'CONFIRMED') &&
              !displayedOrder.qbInvoiceId && (
                <div className="mt-6">
                  <button
                    type="button"
                    onClick={() => onEditOrder(displayedOrder)}
                    className="min-h-12 w-full rounded-xl border border-espresso/20 px-4 text-sm font-medium text-espresso transition-colors hover:bg-warm-dough"
                  >
                    Edit order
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

            {/* QuickBooks invoice — fulfilled orders, owner only. The whole
                /api/quickbooks surface is requireOwner, and invoice number +
                payment status are financial, so staff must not see this block. */}
            {isOwner && displayedOrder.status === 'FULFILLED' && (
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

            {/* A prior reversal, once one has happened. */}
            {displayedOrder.reversalReason && (
              <div className="mt-4 rounded-xl border border-golden-crust/30 bg-golden-crust/5 p-3">
                <p className="text-xs font-medium text-golden-crust">
                  Reversed from fulfilled{displayedOrder.reversalAt ? ` on ${formatDate(displayedOrder.reversalAt)}` : ''}
                </p>
                <p className="mt-1 text-xs text-espresso/60">{displayedOrder.reversalReason}</p>
              </div>
            )}

            {/* Owner-only reversal of a fulfilled order. */}
            {isOwner && displayedOrder.status === 'FULFILLED' && (
              <div className="mt-4 border-t border-espresso/10 pt-4">
                {!showReversal ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowReversal(true)
                      setDangerError(null)
                    }}
                    className="text-xs text-espresso/40 transition-colors hover:text-espresso"
                  >
                    Reverse fulfillment
                  </button>
                ) : (
                  <div className="rounded-xl bg-warm-dough p-4">
                    <p className="mb-2 text-sm font-medium text-espresso">Reverse this order to Confirmed?</p>
                    <p className="mb-3 text-xs text-espresso/50">
                      This will allow the order to be re-fulfilled. Any existing QuickBooks invoice will need to be
                      regenerated — and voided in QuickBooks by hand, since unlinking it here doesn't remove it there.
                    </p>
                    <textarea
                      value={reversalReason}
                      onChange={(e) => setReversalReason(e.target.value)}
                      placeholder="Reason for reversal (e.g. delivery rejected, re-delivery needed)"
                      rows={2}
                      aria-label="Reason for reversal"
                      className="mb-3 w-full resize-none rounded-lg border border-espresso/10 bg-white px-3 py-2 text-sm text-espresso outline-none focus:border-brick-oven/50"
                    />
                    {dangerError && <p className="mb-2 text-xs text-brick-oven">{dangerError}</p>}
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={handleReversal}
                        disabled={!reversalReason.trim() || isReversing}
                        className="min-h-12 flex-1 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white disabled:opacity-50"
                      >
                        {isReversing ? 'Reversing...' : 'Yes, reverse order'}
                      </button>
                      <button
                        type="button"
                        disabled={isReversing}
                        onClick={() => {
                          setShowReversal(false)
                          setReversalReason('')
                        }}
                        className="px-4 py-2 text-sm text-espresso/50 hover:text-espresso"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Owner-only delete. Blocked while a QuickBooks invoice is linked —
                the client has been billed, so the order can't just vanish. The
                same rule is enforced in the service. */}
            {isOwner && !displayedOrder.qbInvoiceId && (
              <div className="mt-4 border-t border-espresso/10 pt-4">
                {!showDeleteConfirm ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeleteConfirm(true)
                      setDangerError(null)
                    }}
                    className="text-xs text-espresso/40 transition-colors hover:text-brick-oven"
                  >
                    Delete order
                  </button>
                ) : (
                  <div className="rounded-xl bg-warm-dough p-4">
                    <p className="mb-1 text-sm font-medium text-espresso">Delete this order?</p>
                    <p className="mb-3 text-xs text-espresso/50">
                      It will be removed from every list and report. This can't be undone from the app.
                    </p>
                    {dangerError && <p className="mb-2 text-xs text-brick-oven">{dangerError}</p>}
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={handleDelete}
                        disabled={isDeleting}
                        className="min-h-12 flex-1 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white disabled:opacity-50"
                      >
                        {isDeleting ? 'Deleting...' : 'Yes, delete order'}
                      </button>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => setShowDeleteConfirm(false)}
                        className="px-4 py-2 text-sm text-espresso/50 hover:text-espresso"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

          </>
        )}
      </div>
    </>
  )
}

export default OrderDetailDrawer
