import { useEffect, useState } from 'react'
import { PackageCheck, CheckCircle2 } from 'lucide-react'
import type { Order } from '@bakeryops/shared'
import AppLayout from '../../components/layout/AppLayout'
import { apiClient } from '../../lib/api'

/**
 * Staff-facing packing list. Shows this week's CONFIRMED orders with only what
 * a packer needs: client name, products, and quantities. The API sanitizes the
 * response for the STAFF role (no financials, no contact details) — see
 * orders.service.ts sanitizeOrderForStaff.
 */
function PackingPage() {
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    apiClient
      .get<Order[]>('/api/orders?status=CONFIRMED&week=current')
      .then((list) => {
        if (!cancelled) setOrders(list)
      })
      .catch(() => {
        if (!cancelled) setError(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <AppLayout>
      <div className="max-w-2xl p-6 md:p-8">
        <div className="flex items-center gap-3">
          <PackageCheck className="h-6 w-6 text-brick-oven" />
          <h1 className="font-display text-2xl text-espresso">Today's packing list</h1>
        </div>
        <p className="mt-1 text-sm text-espresso/50">Confirmed orders ready to pack this week.</p>

        <div className="mt-6 flex flex-col gap-3">
          {orders === null && !error && (
            <>
              <div className="h-28 animate-pulse rounded-xl bg-warm-dough" />
              <div className="h-28 animate-pulse rounded-xl bg-warm-dough" />
            </>
          )}

          {error && (
            <div className="rounded-xl border border-espresso/10 bg-white p-6 text-center text-sm text-espresso/50">
              Couldn't load the packing list. Please try again.
            </div>
          )}

          {orders !== null && !error && orders.length === 0 && (
            <div className="rounded-xl border border-espresso/10 bg-white p-8 text-center">
              <PackageCheck className="mx-auto mb-3 h-10 w-10 text-espresso/15" />
              <p className="text-sm text-espresso/50">No confirmed orders to pack this week.</p>
            </div>
          )}

          {orders?.map((order) => {
            const name = order.client?.name ?? order.customerName
            return (
              <div key={order.id} className="rounded-xl border border-espresso/10 bg-white p-4">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-base font-medium text-espresso">{name}</h2>
                  <span className="flex shrink-0 items-center gap-1 rounded-full bg-espresso/5 px-2.5 py-1 text-xs font-medium text-espresso/70">
                    <CheckCircle2 className="h-3.5 w-3.5 text-brick-oven" />
                    Confirmed
                  </span>
                </div>
                <ul className="mt-3 flex flex-col gap-1.5">
                  {order.items.map((item) => (
                    <li key={item.id} className="flex items-center justify-between text-sm">
                      <span className="text-espresso/80">{item.product?.name ?? item.name}</span>
                      <span className="font-medium text-espresso">× {item.quantity}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </div>
      </div>
    </AppLayout>
  )
}

export default PackingPage
