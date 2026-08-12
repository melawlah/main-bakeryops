import { useEffect, useState } from 'react'
import type { Client, CreateOrderDTO, Order, OrderChannel, Product } from '@bakeryops/shared'
import { apiClient } from '../../lib/api'
import { formatCurrency, getDefaultCurrency } from '../../utils/currency'

const WALK_IN_VALUE = '__walk_in__'

interface ItemRow {
  productId: string
  quantity: number
}

interface NewOrderDrawerProps {
  open: boolean
  onClose: () => void
  // Receives the created order (so callers can link it, e.g. a WhatsApp
  // message becoming an order). Existing callers that ignore it still work.
  onCreated: (order?: Order) => void
  // Optional pre-fill (e.g. opened from a WhatsApp message needing review).
  prefillClientId?: string
  prefillMessageBody?: string
  // When provided the drawer is in EDIT mode: fields are pre-filled from this
  // order and submitting PATCHes it instead of creating a new one.
  order?: Order
}

function emptyItemRow(): ItemRow {
  return { productId: '', quantity: 1 }
}

function wholesalePrice(product: Product | undefined): { unitPrice: number; currency: string } {
  // `prices` is typed as required but is genuinely absent on STAFF responses
  // (products.routes strips it), so this must not assume the array exists.
  // Staff can't open this drawer at all — the trigger is owner/admin-only — but
  // a missing array should degrade, not throw.
  const price = product?.prices?.find((p) => p.variant === 'wholesale')
  return { unitPrice: price?.unitPrice ?? 0, currency: price?.currency ?? getDefaultCurrency('wholesale') }
}

function NewOrderDrawer({
  open,
  onClose,
  onCreated,
  prefillClientId,
  prefillMessageBody,
  order,
}: NewOrderDrawerProps) {
  const isEdit = order !== undefined
  const [clients, setClients] = useState<Client[] | null>(null)
  const [products, setProducts] = useState<Product[] | null>(null)

  const [selectedClientId, setSelectedClientId] = useState<string>('')
  const [customerName, setCustomerName] = useState('')
  const [items, setItems] = useState<ItemRow[]>([emptyItemRow()])
  const [notes, setNotes] = useState('')
  const [messageBody, setMessageBody] = useState('')

  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    if (!open) return
    // Reset to a clean form every time the drawer opens, not just on
    // first mount — otherwise a second order in the same session would
    // start pre-filled with the last one's data.
    if (order) {
      // Edit mode — mirror the order exactly. The client is shown but locked
      // (see the selector below), so it is seeded from the order and never
      // changed by the form.
      setSelectedClientId(order.clientId ?? WALK_IN_VALUE)
      setCustomerName(order.customerName ?? '')
      setItems(
        order.items.length > 0
          ? order.items.map((item) => ({ productId: item.productId, quantity: item.quantity }))
          : [emptyItemRow()],
      )
      setNotes(order.notes ?? '')
      setMessageBody(order.messageBody ?? '')
    } else {
      setSelectedClientId(prefillClientId ?? '')
      setCustomerName('')
      setItems([emptyItemRow()])
      setNotes('')
      setMessageBody(prefillMessageBody ?? '')
    }
    setErrors({})
    setSubmitError(null)

    apiClient.get<Client[]>('/api/clients').then(setClients).catch(() => setClients([]))
    apiClient.get<Product[]>('/api/products').then(setProducts).catch(() => setProducts([]))
  }, [open, prefillClientId, prefillMessageBody, order])

  const isWalkIn = selectedClientId === WALK_IN_VALUE || selectedClientId === ''
  const selectedClient = clients?.find((c) => c.id === selectedClientId)
  // `channel` records how the order ARRIVED, and an order typed into this form
  // arrived manually — whatever channel that client usually messages on. It used
  // to be copied from the client, which mislabelled every typed order as
  // whatsapp/sms and (now that manual orders auto-confirm) would have left them
  // sitting in the review queue: not one seeded client is on the 'manual'
  // channel, so auto-confirm would effectively never have fired.
  // Orders genuinely parsed from an inbound message are created by
  // whatsapp.service with channel 'whatsapp', and still land in PENDING.
  const channel: OrderChannel = 'manual'

  const orderCurrency = getDefaultCurrency('wholesale')
  const orderTotal = items.reduce((sum, item) => {
    const product = products?.find((p) => p.id === item.productId)
    return sum + item.quantity * wholesalePrice(product).unitPrice
  }, 0)

  function updateItem(index: number, patch: Partial<ItemRow>) {
    setItems((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  }

  function addItemRow() {
    setItems((rows) => [...rows, emptyItemRow()])
  }

  function removeItemRow(index: number) {
    setItems((rows) => (rows.length > 1 ? rows.filter((_, i) => i !== index) : rows))
  }

  function validate(): Record<string, string> {
    const nextErrors: Record<string, string> = {}

    if (isWalkIn && customerName.trim().length === 0) {
      nextErrors.customerName = 'Enter a customer name'
    }
    if (!isWalkIn && !selectedClientId) {
      nextErrors.client = 'Select a client'
    }

    if (items.length === 0) {
      nextErrors.items = 'Add at least one product'
    }
    items.forEach((item, index) => {
      if (!item.productId) {
        nextErrors[`items.${index}.productId`] = 'Select a product'
      }
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        nextErrors[`items.${index}.quantity`] = 'Must be greater than 0'
      }
    })

    return nextErrors
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    const nextErrors = validate()
    setErrors(nextErrors)
    setSubmitError(null)
    if (Object.keys(nextErrors).length > 0) {
      return
    }

    const client = clients?.find((c) => c.id === selectedClientId)
    // No "customer contact" field exists on this form (not specified by
    // the brief) — derived automatically rather than blocking submission
    // on a field that was never asked for. Mirrors the fallback already
    // used for seeded client orders (see prisma/seed.ts).
    const customerContact = client
      ? (client.phone ?? client.whatsappNumber ?? client.email ?? 'See client record')
      : 'Walk-in — no contact captured'

    const dto: Omit<CreateOrderDTO, 'bakeryId'> = {
      variant: 'wholesale',
      channel,
      clientId: client ? client.id : undefined,
      customerName: client ? client.name : customerName.trim(),
      customerContact,
      notes: notes.trim() ? notes.trim() : undefined,
      messageBody: messageBody.trim() ? messageBody.trim() : undefined,
      items: items.map((item) => ({ productId: item.productId, quantity: item.quantity })),
    }

    setIsSubmitting(true)
    try {
      if (isEdit) {
        // Only items + notes are editable. Client, channel and variant are
        // deliberately not sent: the server ignores them anyway, and moving an
        // order between clients would rewrite whose revenue it is.
        const updated = await apiClient.patch<Order>(`/api/orders/${order.id}`, {
          notes: dto.notes ?? '',
          items: dto.items,
        })
        onCreated(updated)
      } else {
        const created = await apiClient.post<Order>('/api/orders', dto)
        onCreated(created)
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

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
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl text-espresso">{isEdit ? 'Edit order' : 'New order'}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center text-espresso/40 hover:text-espresso"
          >
            ×
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-5">
          <div>
            <label htmlFor="client" className="block text-sm font-medium text-espresso">
              Client
            </label>
            <select
              id="client"
              value={selectedClientId}
              onChange={(e) => setSelectedClientId(e.target.value)}
              // Locked while editing: reassigning an existing order to another
              // client would move revenue between accounts and rewrite the
              // per-client reporting. The server ignores it on PATCH too.
              disabled={isEdit}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50 disabled:cursor-not-allowed disabled:bg-warm-dough disabled:text-espresso/60"
            >
              <option value="">Select a client</option>
              <option value={WALK_IN_VALUE}>Walk-in / individual</option>
              {clients?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            {errors.client && <p className="mt-1 text-xs text-brick-oven">{errors.client}</p>}
            {isEdit && (
              <p className="mt-1 text-xs text-espresso/40">
                The client can't be changed on an existing order — cancel it and create a new one instead.
              </p>
            )}

            {selectedClient && (
              <span className="mt-2 inline-block rounded-full bg-warm-dough px-2 py-1 text-xs text-espresso/60">
                Usually orders via {selectedClient.channel}
              </span>
            )}
          </div>

          {isWalkIn && (
            <div>
              <label htmlFor="customerName" className="block text-sm font-medium text-espresso">
                Customer name
              </label>
              <input
                id="customerName"
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
              />
              {errors.customerName && <p className="mt-1 text-xs text-brick-oven">{errors.customerName}</p>}
            </div>
          )}

          <div>
            <span className="block text-sm font-medium text-espresso">Order items</span>
            {errors.items && <p className="mt-1 text-xs text-brick-oven">{errors.items}</p>}

            <div className="mt-2 flex flex-col gap-3">
              {items.map((item, index) => {
                const product = products?.find((p) => p.id === item.productId)
                const { unitPrice, currency: priceCurrency } = wholesalePrice(product)
                const lineTotal = unitPrice * item.quantity
                return (
                  <div key={index} className="rounded-xl border border-espresso/10 p-3">
                    <div className="flex items-start gap-2">
                      <div className="flex-1">
                        <select
                          value={item.productId}
                          onChange={(e) => updateItem(index, { productId: e.target.value })}
                          className="min-h-12 w-full rounded-lg border border-espresso/15 bg-flour-white px-3 text-sm text-espresso outline-none focus:border-brick-oven/50"
                        >
                          <option value="">Select a product</option>
                          {products?.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                        {errors[`items.${index}.productId`] && (
                          <p className="mt-1 text-xs text-brick-oven">{errors[`items.${index}.productId`]}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => removeItemRow(index)}
                        aria-label="Remove item"
                        className="flex h-12 w-8 shrink-0 items-center justify-center text-espresso/40 hover:text-brick-oven"
                      >
                        ×
                      </button>
                    </div>

                    <div className="mt-2 grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-xs text-espresso/50">Quantity</label>
                        <input
                          type="number"
                          min={1}
                          value={item.quantity}
                          onChange={(e) => updateItem(index, { quantity: Number(e.target.value) })}
                          className="mt-1 min-h-11 w-full rounded-lg border border-espresso/15 bg-flour-white px-2 text-sm text-espresso outline-none focus:border-brick-oven/50"
                        />
                        {errors[`items.${index}.quantity`] && (
                          <p className="mt-1 text-xs text-brick-oven">{errors[`items.${index}.quantity`]}</p>
                        )}
                      </div>
                      <div>
                        <label className="block text-xs text-espresso/50">Unit price</label>
                        <div className="mt-1 flex min-h-11 items-center rounded-lg bg-warm-dough px-2 text-sm text-espresso/70">
                          {formatCurrency(unitPrice, priceCurrency)}
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs text-espresso/50">Line total</label>
                        <div className="mt-1 flex min-h-11 items-center rounded-lg bg-warm-dough px-2 text-sm text-espresso">
                          {formatCurrency(lineTotal, priceCurrency)}
                        </div>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>

            <button
              type="button"
              onClick={addItemRow}
              className="mt-3 text-sm font-medium text-brick-oven hover:text-brick-oven/80"
            >
              + Add product
            </button>
          </div>

          <div>
            <label htmlFor="notes" className="block text-sm font-medium text-espresso">
              Notes
            </label>
            <textarea
              id="notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Any special instructions or delivery notes"
              className="mt-1.5 w-full rounded-xl border border-espresso/15 bg-flour-white p-3 text-sm text-espresso outline-none focus:border-brick-oven/50"
            />
          </div>

          <div>
            <label htmlFor="messageBody" className="block text-sm font-medium text-espresso">
              Original message
            </label>
            <textarea
              id="messageBody"
              rows={4}
              value={messageBody}
              onChange={(e) => setMessageBody(e.target.value)}
              placeholder="Paste the original WhatsApp or SMS message here"
              className="mt-1.5 w-full rounded-xl border border-espresso/15 bg-flour-white p-3 text-sm text-espresso outline-none focus:border-brick-oven/50"
            />
            <p className="mt-1 text-xs text-espresso/40">Used for reference and AI parsing later</p>
          </div>

          <div className="text-base font-medium text-espresso">
            Order total: {formatCurrency(orderTotal, orderCurrency)}
          </div>

          {submitError && <p className="text-xs text-brick-oven">{submitError}</p>}

          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-12 w-full rounded-lg bg-brick-oven text-white disabled:opacity-60"
          >
            {isSubmitting ? (isEdit ? 'Saving...' : 'Creating...') : isEdit ? 'Save changes' : 'Create order'}
          </button>
        </form>
      </div>
    </>
  )
}

export default NewOrderDrawer
