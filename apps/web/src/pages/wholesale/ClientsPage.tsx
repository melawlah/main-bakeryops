import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Search, Users, X } from 'lucide-react'
import type { Client, Order, OrderFrequency } from '@bakeryops/shared'
import AppLayout from '../../components/layout/AppLayout'
import ClientDrawer from '../../components/clients/ClientDrawer'
import ClientDetailDrawer from '../../components/clients/ClientDetailDrawer'
import Toast from '../../components/ui/Toast'
import { apiClient } from '../../lib/api'
import { initialsOf } from '../../utils/initials'
import { CHANNEL_META } from '../../utils/orderMeta'

const FREQUENCY_BADGES: Record<OrderFrequency, { label: string; className: string }> = {
  weekly: { label: 'Weekly', className: 'bg-brick-oven/10 text-brick-oven' },
  biweekly: { label: 'Biweekly', className: 'bg-espresso/10 text-espresso/70' },
  adhoc: { label: 'Ad hoc', className: 'bg-warm-dough text-espresso/50' },
}

function formatLastOrderDate(date: Date): string {
  const weekday = date.toLocaleDateString('en-US', { weekday: 'short' })
  const month = date.toLocaleDateString('en-US', { month: 'short' })
  return `${weekday} ${date.getDate()} ${month}`
}

function ClientRow({
  client,
  lastOrderAt,
  onClick,
}: {
  client: Client
  lastOrderAt: Date | undefined
  onClick: () => void
}) {
  const frequency = FREQUENCY_BADGES[client.orderFrequency]
  const channel = CHANNEL_META[client.channel]
  const ChannelIcon = channel.icon
  const lastOrderLabel = lastOrderAt ? `Last order: ${formatLastOrderDate(lastOrderAt)}` : 'No orders yet'

  return (
    <button
      type="button"
      onClick={onClick}
      className="mb-3 block w-full rounded-xl border border-espresso/10 bg-white p-4 text-left"
    >
      {/* Desktop */}
      <div className="hidden md:flex md:items-center md:gap-4">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-warm-dough text-sm font-medium text-espresso">
          {initialsOf(client.name)}
        </div>
        <div className="flex w-56 shrink-0 items-center gap-2">
          <span className="truncate text-sm font-medium text-espresso">{client.name}</span>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${frequency.className}`}>{frequency.label}</span>
        </div>
        <div className="flex flex-1 items-center gap-1.5 text-xs text-espresso/50">
          <ChannelIcon className="h-3.5 w-3.5" />
          {channel.label}
        </div>
        <div className="w-40 shrink-0 text-right text-xs text-espresso/40">{lastOrderLabel}</div>
      </div>

      {/* Mobile */}
      <div className="flex flex-col gap-1 md:hidden">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-warm-dough text-sm font-medium text-espresso">
              {initialsOf(client.name)}
            </div>
            <span className="truncate text-sm font-medium text-espresso">{client.name}</span>
          </div>
          <span className="flex shrink-0 items-center gap-1 rounded-full bg-warm-dough px-2 py-0.5 text-xs text-espresso/50">
            <ChannelIcon className="h-3 w-3" />
            {channel.label}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 pl-12">
          <span className={`rounded-full px-2 py-0.5 text-xs ${frequency.className}`}>{frequency.label}</span>
          <span className="text-xs text-espresso/40">{lastOrderLabel}</span>
        </div>
      </div>
    </button>
  )
}

function SkeletonRow() {
  return <div className="mb-3 h-16 animate-pulse rounded-xl bg-warm-dough" />
}

const CLIENTS_PER_PAGE = 10

function ClientsPage() {
  const [clients, setClients] = useState<Client[] | null>(null)
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [hasError, setHasError] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [currentPage, setCurrentPage] = useState(1)

  // One ClientDrawer instance handles both add and edit — clientDrawerTarget
  // being null means "add mode", a Client means "edit mode for that client".
  const [clientDrawerOpen, setClientDrawerOpen] = useState(false)
  const [clientDrawerTarget, setClientDrawerTarget] = useState<Client | null>(null)
  const [selectedClient, setSelectedClient] = useState<Client | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  async function load() {
    setIsLoading(true)
    setHasError(false)
    try {
      const [clientsData, ordersData] = await Promise.all([
        apiClient.get<Client[]>('/api/clients'),
        apiClient.get<Order[]>('/api/orders'),
      ])
      setClients(clientsData)
      setOrders(ordersData)
    } catch {
      setHasError(true)
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const lastOrderByClientId = useMemo(() => {
    const map = new Map<string, Date>()
    for (const order of orders ?? []) {
      if (!order.clientId) continue
      const createdAt = new Date(order.createdAt)
      const existing = map.get(order.clientId)
      if (!existing || createdAt > existing) {
        map.set(order.clientId, createdAt)
      }
    }
    return map
  }, [orders])

  function handleSaved(message: string) {
    setClientDrawerOpen(false)
    setSelectedClient(null)
    load()
    setToastMessage(message)
  }

  function handleEdit(client: Client) {
    setSelectedClient(null)
    setClientDrawerTarget(client)
    setClientDrawerOpen(true)
  }

  const filteredClients = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    if (query.length === 0) return clients ?? []
    return (clients ?? []).filter((c) => c.name.toLowerCase().includes(query))
  }, [clients, searchQuery])

  const totalPages = Math.max(1, Math.ceil(filteredClients.length / CLIENTS_PER_PAGE))
  const pagedClients = useMemo(
    () => filteredClients.slice((currentPage - 1) * CLIENTS_PER_PAGE, currentPage * CLIENTS_PER_PAGE),
    [filteredClients, currentPage],
  )

  // Real-time search is frontend-only against the already-loaded client
  // list — at current volumes a server-side search endpoint would be
  // premature. Any query change (or the underlying list changing) can
  // leave currentPage pointing past the new last page, so clamp it back.
  useEffect(() => {
    setCurrentPage((page) => Math.min(page, totalPages))
  }, [totalPages])

  return (
    <AppLayout>
      <div className="p-6 md:p-8">
        {hasError && (
          <div className="mb-6 rounded-lg border border-brick-oven/20 bg-brick-oven/10 p-3 text-sm text-espresso">
            Couldn't load clients. Pull down to refresh.
          </div>
        )}

        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-medium text-espresso">Clients</h1>
            <p className="mt-1 text-sm text-espresso/50">{clients?.length ?? 0} active wholesale clients</p>
          </div>
          <button
            type="button"
            onClick={() => {
              setClientDrawerTarget(null)
              setClientDrawerOpen(true)
            }}
            className="min-h-12 shrink-0 rounded-lg bg-brick-oven px-4 py-2 text-sm font-medium text-white"
          >
            + Add client
          </button>
        </div>

        {!isLoading && clients && clients.length > 0 && (
          <div className="mt-6 relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-espresso/30" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value)
                setCurrentPage(1)
              }}
              placeholder="Search clients by name..."
              className="min-h-12 w-full rounded-xl border border-espresso/15 bg-white pl-10 pr-10 text-sm text-espresso outline-none focus:border-brick-oven/50"
            />
            {searchQuery.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('')
                  setCurrentPage(1)
                }}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center text-espresso/40 hover:text-espresso"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        )}

        <div className="mt-6">
          {isLoading ? (
            <>
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
            </>
          ) : clients && clients.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <Users className="h-8 w-8 text-espresso/20" />
              <p className="text-sm text-espresso/50">No active clients</p>
            </div>
          ) : filteredClients.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <Search className="h-8 w-8 text-espresso/20" />
              <p className="text-sm text-espresso/50">No clients match "{searchQuery}"</p>
            </div>
          ) : (
            <>
              {pagedClients.map((client) => (
                <ClientRow
                  key={client.id}
                  client={client}
                  lastOrderAt={lastOrderByClientId.get(client.id)}
                  onClick={() => setSelectedClient(client)}
                />
              ))}

              {filteredClients.length > CLIENTS_PER_PAGE && (
                <div className="mt-4 flex items-center justify-between gap-4">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="flex items-center gap-1 text-sm text-brick-oven disabled:text-espresso/25 disabled:cursor-not-allowed"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Previous
                  </button>
                  <span className="text-xs text-espresso/40">
                    Page {currentPage} of {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="flex items-center gap-1 text-sm text-brick-oven disabled:text-espresso/25 disabled:cursor-not-allowed"
                  >
                    Next
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <ClientDrawer
        open={clientDrawerOpen}
        client={clientDrawerTarget}
        onClose={() => setClientDrawerOpen(false)}
        onSaved={handleSaved}
      />
      <ClientDetailDrawer
        client={selectedClient}
        onClose={() => setSelectedClient(null)}
        onEdit={handleEdit}
        onChanged={handleSaved}
      />
      <Toast message={toastMessage} onDismiss={() => setToastMessage(null)} />
    </AppLayout>
  )
}

export default ClientsPage
