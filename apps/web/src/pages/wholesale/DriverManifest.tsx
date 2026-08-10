import { useEffect, useState } from 'react'
import { MapPin, Truck } from 'lucide-react'
import type { DriverOrder } from '@bakeryops/shared'
import AppLayout from '../../components/layout/AppLayout'
import { apiClient } from '../../lib/api'

// The driver's only screen: today's delivery run. No tabs, no filters, no
// actions — a list to work down.
//
// The today-and-confirmed-only scoping is applied by the API
// (orders.service.getAll), not here, so it holds regardless of what this page
// asks for. The payload is already the allow-listed DriverOrder shape, which is
// why no amounts appear anywhere below — there are none to render.
function DriverManifest() {
  const [orders, setOrders] = useState<DriverOrder[] | null>(null)
  const [hasError, setHasError] = useState(false)

  useEffect(() => {
    apiClient
      .get<DriverOrder[]>('/api/orders')
      .then(setOrders)
      .catch(() => setHasError(true))
  }, [])

  const today = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  })

  return (
    <AppLayout>
      <div className="p-6 md:p-8">
        <h1 className="text-2xl font-medium text-espresso">Today's deliveries</h1>
        <p className="mt-1 text-sm text-espresso/50">{today}</p>

        {hasError && (
          <div className="mt-6 rounded-lg border border-brick-oven/20 bg-brick-oven/10 p-3 text-sm text-espresso">
            Couldn't load today's deliveries. Pull down to refresh.
          </div>
        )}

        {orders === null && !hasError ? (
          <div className="mt-6 flex flex-col gap-3">
            <div className="h-24 animate-pulse rounded-xl bg-warm-dough" />
            <div className="h-24 animate-pulse rounded-xl bg-warm-dough" />
          </div>
        ) : orders && orders.length === 0 ? (
          <div className="mt-6 flex flex-col items-center gap-3 py-16 text-center">
            <Truck className="h-8 w-8 text-espresso/20" />
            <p className="text-sm text-espresso/50">No deliveries scheduled for today</p>
          </div>
        ) : (
          <div className="mt-6 flex flex-col gap-3">
            {(orders ?? []).map((order) => {
              // City and delivery notes on one line — what you need approaching
              // the door.
              const where = [order.client.city, order.client.deliveryNotes].filter(Boolean).join(' · ')
              return (
                <div key={order.id} className="rounded-xl border border-espresso/10 bg-white p-4">
                  <div className="font-medium text-espresso">{order.client.name ?? 'Customer'}</div>

                  {(where || order.client.address) && (
                    <div className="mt-1 flex items-start gap-1.5 text-xs text-espresso/50">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <div>
                        {order.client.address && <div>{order.client.address}</div>}
                        {where && <div>{where}</div>}
                      </div>
                    </div>
                  )}

                  <div className="mt-3 flex flex-col gap-1">
                    {order.items.map((item, i) => (
                      <div key={i} className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="text-espresso">{item.name}</span>
                        <span className="shrink-0 font-medium text-espresso">
                          {item.quantity} {item.quantity === 1 ? 'loaf' : 'loaves'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </AppLayout>
  )
}

export default DriverManifest
