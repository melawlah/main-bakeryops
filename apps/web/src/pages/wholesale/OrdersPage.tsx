import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ChevronLeft, ChevronRight, List, MapPin, MessageCircle, Wheat } from 'lucide-react'
import type { Order, OrderStatus, WhatsAppMessage } from '@bakeryops/shared'
import AppLayout from '../../components/layout/AppLayout'
import NewOrderDrawer from '../../components/orders/NewOrderDrawer'
import OrderDetailDrawer from '../../components/orders/OrderDetailDrawer'
import MessageDetailDrawer from '../../components/orders/MessageDetailDrawer'
import Toast from '../../components/ui/Toast'
import { useAuth } from '../../context/AuthContext'
import { apiClient } from '../../lib/api'
import { formatCurrency } from '../../utils/currency'
import { CHANNEL_META, STATUS_BADGES } from '../../utils/orderMeta'
import { addWeeks, formatWeekRange, getMostRecentMonday, getWeekEnd } from '../../utils/week'

type TabKey = 'all' | 'needs_review' | 'confirmed' | 'fulfilled' | 'cancelled'

const TABS: { key: TabKey; label: string; status?: OrderStatus }[] = [
  { key: 'all', label: 'All' },
  { key: 'needs_review', label: 'Needs review' },
  { key: 'confirmed', label: 'Confirmed', status: 'CONFIRMED' },
  { key: 'fulfilled', label: 'Fulfilled', status: 'FULFILLED' },
  { key: 'cancelled', label: 'Cancelled', status: 'CANCELLED' },
]

const VIEW_PREF_KEY = 'orders_view_preference'
type OrdersView = 'list' | 'location'

// Group confirmed orders by the client's city for a delivery-planning view.
// Orders with no city fall into a "No location" bucket, kept last so the real
// routes read first. Cities are sorted alphabetically; grouping is
// case-insensitive so "saint john" and "Saint John" don't split.
function groupByCity(orders: Order[]): Array<{ city: string; orders: Order[] }> {
  const buckets = new Map<string, { city: string; orders: Order[] }>()
  for (const order of orders) {
    const raw = order.client?.city?.trim()
    const key = raw ? raw.toLowerCase() : '\u0000no-location'
    const existing = buckets.get(key)
    if (existing) {
      existing.orders.push(order)
    } else {
      buckets.set(key, { city: raw || 'No location', orders: [order] })
    }
  }
  return [...buckets.values()].sort((a, b) => {
    const aNone = a.city === 'No location'
    const bNone = b.city === 'No location'
    if (aNone !== bNone) return aNone ? 1 : -1
    return a.city.localeCompare(b.city)
  })
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value
}

function formatReceivedAt(date: Date): string {
  const weekday = date.toLocaleDateString('en-US', { weekday: 'short' })
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()
  return `${weekday} ${time}`
}

function OrderRow({
  order,
  onClick,
  showAmounts,
}: {
  order: Order
  onClick: () => void
  showAmounts: boolean
}) {
  const ChannelIcon = CHANNEL_META[order.channel].icon
  const displayName = order.client?.name ?? order.customerName
  const productsSummary = order.items.map((item) => `${item.quantity} ${item.name}`).join(', ')
  const badge = STATUS_BADGES[order.status]
  const receivedAt = formatReceivedAt(new Date(order.createdAt))
  // Staff get no money at all: the amount is not formatted, not rendered, and
  // its column isn't reserved. (The API also strips it — this is the UI half.)
  const amount = showAmounts ? formatCurrency(order.deliveredAmount ?? order.totalAmount, order.currency) : null

  return (
    <button type="button" onClick={onClick} className="block w-full border-b border-espresso/10 py-4 text-left">
      {/* Desktop: single row */}
      <div className="hidden md:flex md:items-center md:gap-4">
        <ChannelIcon className="h-4 w-4 shrink-0 text-espresso/30" />
        <div className="w-44 shrink-0">
          <div className="truncate text-sm font-medium text-espresso">{displayName}</div>
          <div className="text-xs text-espresso/40">{receivedAt}</div>
        </div>
        <div className="min-w-0 flex-1 truncate text-xs text-espresso/60">{productsSummary}</div>
        {amount !== null && (
          <div className="w-24 shrink-0 text-right text-sm font-medium text-espresso">{amount}</div>
        )}
        <span className={`shrink-0 rounded-full px-2 py-1 text-xs font-medium ${badge.className}`}>{badge.label}</span>
        {order.hasDeliveryVariance && (
          <span className="shrink-0 text-[10px] text-golden-crust" title="Delivered quantities differ from ordered">
            ⚠ variance
          </span>
        )}
        <ChevronRight className="h-4 w-4 shrink-0 text-espresso/20" />
      </div>

      {/* Mobile: two lines */}
      <div className="flex flex-col gap-1 md:hidden">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <ChannelIcon className="h-4 w-4 shrink-0 text-espresso/30" />
            <div className="min-w-0">
              <div className="truncate text-sm font-medium text-espresso">{displayName}</div>
              <div className="text-xs text-espresso/40">{receivedAt}</div>
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-0.5">
            <span className={`rounded-full px-2 py-1 text-xs font-medium ${badge.className}`}>{badge.label}</span>
            {order.hasDeliveryVariance && (
              <span className="text-[10px] text-golden-crust">⚠ variance</span>
            )}
          </div>
        </div>
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1 truncate text-xs text-espresso/60">{truncate(productsSummary, 60)}</div>
          {amount !== null && <div className="shrink-0 text-sm font-medium text-espresso">{amount}</div>}
        </div>
      </div>
    </button>
  )
}

// A WhatsApp message that couldn't be auto-parsed — visually distinct from
// order rows (golden-crust tint + message icon) so the two kinds read
// differently in the merged Needs review list.
function MessageRow({ message, onClick }: { message: WhatsAppMessage; onClick: () => void }) {
  const displayName = message.client?.name ?? message.from
  const receivedAt = formatReceivedAt(new Date(message.timestamp))
  return (
    <button
      type="button"
      onClick={onClick}
      className="block w-full border-b border-espresso/10 bg-golden-crust/5 py-4 text-left"
    >
      {/* Desktop */}
      <div className="hidden md:flex md:items-center md:gap-4">
        <MessageCircle className="h-4 w-4 shrink-0 text-golden-crust" />
        <div className="w-44 shrink-0">
          <div className="truncate text-sm font-medium text-espresso">{displayName}</div>
          <div className="text-xs text-espresso/40">{receivedAt}</div>
        </div>
        <div className="min-w-0 flex-1 truncate text-xs text-espresso/60">{truncate(message.body, 60)}</div>
        <span className="shrink-0 rounded-full bg-golden-crust/15 px-2 py-1 text-xs font-medium text-golden-crust">
          Needs review
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-espresso/20" />
      </div>

      {/* Mobile */}
      <div className="flex flex-col gap-1 md:hidden">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <MessageCircle className="h-4 w-4 shrink-0 text-golden-crust" />
            <div className="min-w-0">
              <div className="truncate text-sm font-medium text-espresso">{displayName}</div>
              <div className="text-xs text-espresso/40">{receivedAt}</div>
            </div>
          </div>
          <span className="shrink-0 rounded-full bg-golden-crust/15 px-2 py-1 text-xs font-medium text-golden-crust">
            Needs review
          </span>
        </div>
        <div className="min-w-0 flex-1 truncate text-xs text-espresso/60">{truncate(message.body, 60)}</div>
      </div>
    </button>
  )
}

function SkeletonRow() {
  return (
    <div className="border-b border-espresso/10 py-4">
      <div className="h-4 w-40 animate-pulse rounded bg-warm-dough" />
      <div className="mt-2 h-3 w-64 animate-pulse rounded bg-warm-dough" />
    </div>
  )
}

function OrdersPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  // Gates every money surface on this page. Staff see quantities, never amounts.
  const { isAdmin } = useAuth()

  const [orders, setOrders] = useState<Order[] | null>(null)
  // Unreviewed WhatsApp messages (status REVIEW_REQUIRED) — shown only in the
  // Needs review tab, not week-scoped (the review queue is an inbox, and this
  // matches the dashboard/sidebar combined count).
  const [reviewMessages, setReviewMessages] = useState<WhatsAppMessage[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [hasError, setHasError] = useState(false)

  const [weekStart, setWeekStart] = useState<Date>(() => getMostRecentMonday())
  const [activeTab, setActiveTab] = useState<TabKey>(() => {
    if (searchParams.get('tab') === 'review') return 'needs_review'
    return searchParams.get('status') === 'PENDING' ? 'needs_review' : 'all'
  })

  // Persisted so a manager who plans deliveries by city keeps that view.
  const [ordersView, setOrdersView] = useState<OrdersView>(() =>
    localStorage.getItem(VIEW_PREF_KEY) === 'location' ? 'location' : 'list',
  )
  const [newOrderOpen, setNewOrderOpen] = useState(false)
  // Non-null while editing an existing order — reuses NewOrderDrawer in edit mode.
  const [editingOrder, setEditingOrder] = useState<Order | null>(null)
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null)
  const [selectedMessage, setSelectedMessage] = useState<WhatsAppMessage | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  async function loadData() {
    setIsLoading(true)
    setHasError(false)
    try {
      // Orders are fetched once and bucketed by week client-side (see
      // orders.service.ts). Unreviewed messages are fetched in parallel.
      const [orderData, messageData] = await Promise.all([
        apiClient.get<Order[]>('/api/orders'),
        // Only genuinely-unreviewed messages: flagged AND not already an order.
        apiClient.get<WhatsAppMessage[]>('/api/whatsapp/messages?status=REVIEW_REQUIRED&hasOrder=false'),
      ])
      setOrders(orderData)
      setReviewMessages(messageData)
    } catch {
      setHasError(true)
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  const clientIdFilter = searchParams.get('clientId')
  const filteredClientName = orders?.find((o) => o.clientId === clientIdFilter)?.client?.name

  const weekEnd = useMemo(() => getWeekEnd(weekStart), [weekStart])
  const isCurrentWeek = weekStart.getTime() === getMostRecentMonday().getTime()

  const ordersInWeek = useMemo(() => {
    if (!orders) return []
    return orders.filter((order) => {
      const createdAt = new Date(order.createdAt)
      const inWeek = createdAt >= weekStart && createdAt < weekEnd
      const matchesClient = !clientIdFilter || order.clientId === clientIdFilter
      return inWeek && matchesClient
    })
  }, [orders, weekStart, weekEnd, clientIdFilter])

  // Messages respect the client filter (when set) but not the week window.
  const visibleMessages = useMemo(
    () => (clientIdFilter ? reviewMessages.filter((m) => m.clientId === clientIdFilter) : reviewMessages),
    [reviewMessages, clientIdFilter],
  )

  // Pending orders are week-scoped (derived from ordersInWeek) so they can
  // never appear in Needs review without also being in All — the tab counts
  // must be a consistent partition. (Previously pendingOrders was all-week,
  // which — together with counting WhatsApp messages that All ignored — let
  // "Needs review" exceed "All".)
  const pendingOrders = useMemo(() => ordersInWeek.filter((o) => o.status === 'PENDING'), [ordersInWeek])

  // WhatsApp review messages are items in the queue too, so they're counted in
  // BOTH All and Needs review (and rendered in both tabs). That makes the math
  // add up: All = Needs review + Confirmed + Fulfilled + Cancelled, and
  // All ≥ Needs review always.
  const counts = useMemo(
    () => ({
      all: ordersInWeek.length + visibleMessages.length,
      needs_review: pendingOrders.length + visibleMessages.length,
      confirmed: ordersInWeek.filter((o) => o.status === 'CONFIRMED').length,
      fulfilled: ordersInWeek.filter((o) => o.status === 'FULFILLED').length,
      cancelled: ordersInWeek.filter((o) => o.status === 'CANCELLED').length,
    }),
    [ordersInWeek, pendingOrders, visibleMessages],
  )

  // Both the All and Needs review tabs render a merged, date-sorted list of
  // order rows + WhatsApp message rows. All uses every week order; Needs
  // review uses just the pending ones. Confirmed/Fulfilled/Cancelled stay
  // order-only.
  type ReviewItem =
    | { kind: 'order'; date: number; order: Order }
    | { kind: 'message'; date: number; message: WhatsAppMessage }
  function mergeItems(ordersList: Order[], messages: WhatsAppMessage[]): ReviewItem[] {
    return [
      ...ordersList.map((o) => ({ kind: 'order' as const, date: new Date(o.createdAt).getTime(), order: o })),
      ...messages.map((m) => ({ kind: 'message' as const, date: new Date(m.timestamp).getTime(), message: m })),
    ].sort((a, b) => b.date - a.date)
  }
  const reviewItems = useMemo(() => mergeItems(pendingOrders, visibleMessages), [pendingOrders, visibleMessages])
  const allItems = useMemo(() => mergeItems(ordersInWeek, visibleMessages), [ordersInWeek, visibleMessages])

  const activeTabDef = TABS.find((t) => t.key === activeTab)!
  // 'all' and 'needs_review' render merged items; the status tabs render orders.
  const mergedItems = activeTab === 'all' ? allItems : activeTab === 'needs_review' ? reviewItems : null
  const visibleOrders = activeTabDef.status
    ? ordersInWeek.filter((o) => o.status === activeTabDef.status)
    : ordersInWeek

  function selectView(view: OrdersView) {
    setOrdersView(view)
    localStorage.setItem(VIEW_PREF_KEY, view)
  }

  function selectTab(tab: TabKey) {
    setActiveTab(tab)
    if (searchParams.has('status') || searchParams.has('tab')) {
      const next = new URLSearchParams(searchParams)
      next.delete('status')
      next.delete('tab')
      setSearchParams(next, { replace: true })
    }
  }

  function clearClientFilter() {
    const next = new URLSearchParams(searchParams)
    next.delete('clientId')
    setSearchParams(next, { replace: true })
  }

  function handleOrderCreated(order?: Order) {
    setNewOrderOpen(false)
    loadData()
    // A manually-entered order is auto-confirmed by the server, so say so rather
    // than the vaguer "created" — but read it off the response instead of
    // assuming, since an order for a WhatsApp client is created on that channel
    // and still lands in PENDING.
    setToastMessage(order?.status === 'CONFIRMED' ? 'Order confirmed' : 'Order created')
  }

  function handleStatusChanged(message: string) {
    setSelectedOrder(null)
    loadData()
    setToastMessage(message)
  }

  function handleEditOrder(order: Order) {
    // Close the detail drawer first so the two don't stack.
    setSelectedOrder(null)
    setEditingOrder(order)
  }

  function handleOrderEdited() {
    setEditingOrder(null)
    loadData()
    setToastMessage('Order updated')
  }

  // Refresh the list but leave the drawer open — used when delivered quantities
  // are saved and the user is still looking at that order.
  function handleOrderUpdated(message: string) {
    loadData()
    setToastMessage(message)
  }

  function handleMessageChanged(message: string) {
    setSelectedMessage(null)
    loadData()
    setToastMessage(message)
  }

  const showEmpty = mergedItems ? mergedItems.length === 0 : visibleOrders.length === 0

  return (
    <AppLayout>
      <div className="p-6 md:p-8">
        {hasError && (
          <div className="mb-6 rounded-lg border border-brick-oven/20 bg-brick-oven/10 p-3 text-sm text-espresso">
            Couldn't load orders. Pull down to refresh.
          </div>
        )}

        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-medium text-espresso">Orders</h1>
            <div className="mt-1 flex items-center gap-2 text-sm text-espresso/50">
              <button
                type="button"
                aria-label="Previous week"
                onClick={() => setWeekStart((w) => addWeeks(w, -1))}
                className="flex h-6 w-6 items-center justify-center rounded hover:bg-espresso/5"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span>{formatWeekRange(weekStart)}</span>
              <button
                type="button"
                aria-label="Next week"
                onClick={() => setWeekStart((w) => addWeeks(w, 1))}
                className="flex h-6 w-6 items-center justify-center rounded hover:bg-espresso/5"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              {!isCurrentWeek && (
                <button
                  type="button"
                  onClick={() => setWeekStart(getMostRecentMonday())}
                  className="text-xs text-brick-oven hover:text-brick-oven/80"
                >
                  Current week
                </button>
              )}
            </div>
          </div>

          {/* Owner/admin only. Beyond hiding money, the drawer computes prices
              client-side from /api/products (which is not role-sanitized) and
              needs /api/clients, which 403s for staff — so for a staff user it
              both leaked pricing and could not actually submit. */}
          {isAdmin && (
            <button
              type="button"
              onClick={() => setNewOrderOpen(true)}
              className="min-h-12 shrink-0 rounded-lg bg-brick-oven px-4 py-2 text-sm font-medium text-white"
            >
              + New order
            </button>
          )}
        </div>

        {clientIdFilter && (
          <div className="mt-3 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => navigate('/wholesale/clients')}
              className="flex items-center gap-1.5 text-sm text-brick-oven hover:text-brick-oven/80"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to clients
            </button>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-warm-dough px-3 py-1 text-xs text-espresso/70">
                Filtered to {filteredClientName ?? 'client'}
              </span>
              <button type="button" onClick={clearClientFilter} className="text-xs text-brick-oven hover:text-brick-oven/80">
                Clear
              </button>
            </div>
          </div>
        )}

        <div className="mt-6 flex gap-6 overflow-x-auto border-b border-espresso/10 md:overflow-visible">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => selectTab(tab.key)}
              className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 pb-3 text-sm ${
                activeTab === tab.key
                  ? 'border-brick-oven font-medium text-espresso'
                  : 'border-transparent text-espresso/40 hover:text-espresso/70'
              }`}
            >
              {/* Needs review shows its count once, as the badge only (no
                  parenthetical) — the other tabs use the parenthetical form. */}
              {tab.key === 'needs_review' ? (
                <>
                  {tab.label}
                  {counts.needs_review > 0 && (
                    <span className="ml-1 rounded-full bg-brick-oven px-1.5 py-0.5 text-[10px] font-medium text-white">
                      {counts.needs_review}
                    </span>
                  )}
                </>
              ) : (
                `${tab.label} (${counts[tab.key]})`
              )}
            </button>
          ))}
        </div>

        <div>
          {/* List / By location — owner+admin, Confirmed tab only. The other
              tabs (Needs review, Fulfilled, Cancelled) stay flat lists. */}
          {isAdmin && activeTab === 'confirmed' && !isLoading && !showEmpty && (
            <div className="flex justify-end gap-1 pb-3 pt-1">
              <button
                type="button"
                onClick={() => selectView('list')}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs ${
                  ordersView === 'list' ? 'bg-espresso text-white' : 'bg-warm-dough text-espresso/60'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                List
              </button>
              <button
                type="button"
                onClick={() => selectView('location')}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs ${
                  ordersView === 'location' ? 'bg-espresso text-white' : 'bg-warm-dough text-espresso/60'
                }`}
              >
                <MapPin className="h-3.5 w-3.5" />
                By location
              </button>
            </div>
          )}

          {isLoading ? (
            <>
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
            </>
          ) : showEmpty ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <Wheat className="h-8 w-8 text-espresso/20" />
              <p className="text-sm text-espresso/50">
                {activeTab === 'needs_review'
                  ? 'Nothing needs review right now'
                  : `No ${activeTab === 'all' ? '' : `${activeTabDef.label.toLowerCase()} `}orders this week`}
              </p>
            </div>
          ) : mergedItems ? (
            mergedItems.map((item) =>
              item.kind === 'order' ? (
                <OrderRow
                  key={`o-${item.order.id}`}
                  order={item.order}
                  onClick={() => setSelectedOrder(item.order)}
                  showAmounts={isAdmin}
                />
              ) : (
                <MessageRow
                  key={`m-${item.message.id}`}
                  message={item.message}
                  onClick={() => setSelectedMessage(item.message)}
                />
              ),
            )
          ) : isAdmin && activeTab === 'confirmed' && ordersView === 'location' ? (
            groupByCity(visibleOrders).map((group) => (
              <div key={group.city} className="mb-4">
                <div className="flex items-baseline gap-2 border-b-2 border-espresso/15 pb-1 pt-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-espresso">{group.city}</h2>
                  <span className="text-xs text-espresso/40">
                    {group.orders.length} order{group.orders.length === 1 ? '' : 's'}
                  </span>
                </div>
                {group.orders.map((order) => (
                  <OrderRow
                    key={order.id}
                    order={order}
                    onClick={() => setSelectedOrder(order)}
                    showAmounts={isAdmin}
                  />
                ))}
              </div>
            ))
          ) : (
            visibleOrders.map((order) => (
              <OrderRow key={order.id} order={order} onClick={() => setSelectedOrder(order)} showAmounts={isAdmin} />
            ))
          )}
        </div>
      </div>

      <NewOrderDrawer open={newOrderOpen} onClose={() => setNewOrderOpen(false)} onCreated={handleOrderCreated} />
      {/* Same drawer in edit mode. Keyed by order id so switching between
          orders remounts it with fresh state rather than reusing the last one's. */}
      {editingOrder && (
        <NewOrderDrawer
          key={editingOrder.id}
          open
          order={editingOrder}
          onClose={() => setEditingOrder(null)}
          onCreated={handleOrderEdited}
        />
      )}
      <OrderDetailDrawer
        order={selectedOrder}
        onClose={() => setSelectedOrder(null)}
        onStatusChanged={handleStatusChanged}
        onOrderUpdated={handleOrderUpdated}
        onEditOrder={handleEditOrder}
      />
      <MessageDetailDrawer
        message={selectedMessage}
        onClose={() => setSelectedMessage(null)}
        onChanged={handleMessageChanged}
      />
      <Toast message={toastMessage} onDismiss={() => setToastMessage(null)} />
    </AppLayout>
  )
}

export default OrdersPage
