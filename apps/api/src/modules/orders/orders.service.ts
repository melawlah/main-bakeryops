import type {
  CreateOrderDTO,
  OrderChannel,
  OrderStatus,
  PortalVariant,
  UpdateDeliveredQuantityDTO,
  CreateOrderItemInput,
  UpdateOrderDTO,
} from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'
import { getMostRecentMonday, getWeekEnd } from '../../lib/week.js'
import { productsService } from '../products/products.service.js'

export class OrderNotFoundError extends Error {
  constructor(id: string) {
    super(`Order ${id} not found`)
    this.name = 'OrderNotFoundError'
  }
}

export class IllegalStatusTransitionError extends Error {
  constructor(from: OrderStatus, to: OrderStatus) {
    super(`Cannot transition an order from ${from} to ${to}`)
    this.name = 'IllegalStatusTransitionError'
  }
}

export class InvalidClientError extends Error {
  constructor(clientId: string) {
    super(`Client ${clientId} does not belong to this bakery`)
    this.name = 'InvalidClientError'
  }
}

export class InvalidProductError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidProductError'
  }
}

// A bad request against an otherwise valid order — mapped to a 400 by the route.
export class OrderValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OrderValidationError'
  }
}

// Reversing a fulfilled order is owner-only — mapped to a 403 by the route.
export class ReversalNotPermittedError extends Error {
  constructor() {
    super('Only owners can reverse a fulfilled order')
    this.name = 'ReversalNotPermittedError'
  }
}

// Whitelist, not a free-for-all. CANCELLED is terminal. FULFILLED has exactly
// one way out — back to CONFIRMED — and that reversal is **owner-only** and
// requires a reason (see updateStatus).
const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['FULFILLED', 'CANCELLED'],
  FULFILLED: ['CONFIRMED'],
  CANCELLED: [],
}

// Is this particular status change the owner-only reversal?
function isReversal(from: OrderStatus, to: OrderStatus): boolean {
  return from === 'FULFILLED' && to === 'CONFIRMED'
}

const ORDER_INCLUDE = {
  items: { include: { product: true } },
  client: true,
} as const

export interface OrderFilters {
  status?: OrderStatus
  variant?: PortalVariant
  channel?: OrderChannel
  week?: 'current'
}

type OrderWithRelations = Awaited<ReturnType<typeof prisma.order.findFirst>> & {
  client?: { id: string; name: string } | null
  items?: Record<string, unknown>[]
}

// A driver needs to find the door and hand over the right number of loaves —
// nothing else. This is an allow-list, not a strip-list: only these fields are
// copied out, so a field added to Order later can never leak here by default
// (unlike the staff sanitizer, where a new money column must be remembered).
function sanitizeOrderForDriver(order: OrderWithRelations) {
  const client = order.client as
    | { name?: string; city?: string | null; address?: string | null; deliveryNotes?: string | null }
    | null
    | undefined
  return {
    id: order.id,
    status: order.status,
    client: client
      ? {
          name: client.name,
          city: client.city ?? undefined,
          address: client.address ?? undefined,
          deliveryNotes: client.deliveryNotes ?? undefined,
        }
      : // Walk-in with no client record — the name is all there is.
        { name: (order as unknown as { customerName?: string }).customerName },
    items: Array.isArray(order.items)
      ? order.items.map((item) => ({
          name: (item as { name?: string }).name,
          quantity: (item as { quantity?: number }).quantity,
          deliveredQuantity: (item as { deliveredQuantity?: number | null }).deliveredQuantity ?? undefined,
        }))
      : [],
  }
}

// Single entry point for role-based order shaping, so every read path
// (getAll/getById/getByClient) applies the same rules.
function sanitizeOrderForRole(order: OrderWithRelations, role?: string) {
  if (role === 'DRIVER') return sanitizeOrderForDriver(order)
  if (role === 'STAFF') return sanitizeOrderForStaff(order)
  return order // OWNER and ADMIN get the full order
}

// Strip financial + contact data so a STAFF user only sees what's needed to
// pack an order: client name, products, quantities, status. Fields set to
// `undefined` are dropped from the JSON response entirely. Item pricing
// (unitPrice/totalPrice/currency) is stripped too — "no financial information".
//
// `deliveredAmount` and each item's `deliveredTotal` are money and are stripped
// as well. `deliveredQuantity` and `hasDeliveryVariance` are NOT — they're
// counts/flags, and staff are the ones who record delivered quantities.
function sanitizeOrderForStaff(order: OrderWithRelations) {
  return {
    ...order,
    totalAmount: undefined,
    customerContact: undefined,
    deliveredAmount: undefined,
    client: order.client ? { id: order.client.id, name: order.client.name } : undefined,
    items: Array.isArray(order.items)
      ? order.items.map((item) => ({
          ...item,
          unitPrice: undefined,
          totalPrice: undefined,
          currency: undefined,
          deliveredTotal: undefined,
        }))
      : order.items,
  }
}

async function getAll(bakeryId: string, filters: OrderFilters = {}, userRole?: string) {
  // Same Monday-Sunday boundary as dashboard.service.ts (see lib/week.ts)
  // — "this week" needs to mean the same thing everywhere it's used, on
  // the orders list and on the dashboard that links into it.
  const weekStart = getMostRecentMonday()
  const weekEnd = getWeekEnd(weekStart)

  // A driver's view is a delivery run, not a browsable list: today's confirmed
  // orders only, regardless of what filters the request asked for. Enforced
  // server-side so it holds no matter what the client sends.
  // TODO: key this off a real delivery date once orders carry one — createdAt is
  // a stand-in, so an order taken yesterday for today's run won't show up.
  const isDriver = userRole === 'DRIVER'
  const todayStart = new Date()
  todayStart.setHours(0, 0, 0, 0)
  const todayEnd = new Date(todayStart)
  todayEnd.setDate(todayEnd.getDate() + 1)

  const orders = await prisma.order.findMany({
    where: isDriver
      ? { bakeryId, deletedAt: null, status: 'CONFIRMED', createdAt: { gte: todayStart, lt: todayEnd } }
      : {
          bakeryId,
          deletedAt: null,
          ...(filters.status ? { status: filters.status } : {}),
          ...(filters.variant ? { variant: filters.variant } : {}),
          ...(filters.channel ? { channel: filters.channel } : {}),
          ...(filters.week === 'current' ? { createdAt: { gte: weekStart, lt: weekEnd } } : {}),
        },
    include: ORDER_INCLUDE,
    orderBy: { createdAt: 'desc' },
  })

  return orders.map((o) => sanitizeOrderForRole(o as unknown as OrderWithRelations, userRole))
}

async function getById(id: string, bakeryId: string, userRole?: string) {
  const order = await prisma.order.findFirst({
    where: { id, bakeryId, deletedAt: null },
    include: ORDER_INCLUDE,
  })
  if (!order) return order
  return sanitizeOrderForRole(order as unknown as OrderWithRelations, userRole)
}

async function getByClient(clientId: string, bakeryId: string, userRole?: string) {
  const orders = await prisma.order.findMany({
    where: { clientId, bakeryId, deletedAt: null },
    include: ORDER_INCLUDE,
    orderBy: { createdAt: 'desc' },
  })
  return orders.map((o) => sanitizeOrderForRole(o as unknown as OrderWithRelations, userRole))
}

// Resolve name + price from the product/variant server-side — never trust
// either from the caller, on create OR on edit. Item names are denormalized
// onto the OrderItem so a later product rename doesn't rewrite history on past
// orders. Shared by create() and update() so an edit can never become a way to
// set your own prices.
async function resolveOrderItems(
  bakeryId: string,
  variant: PortalVariant,
  items: CreateOrderItemInput[],
) {
  return Promise.all(
    items.map(async (item) => {
      const product = await prisma.product.findFirst({ where: { id: item.productId, bakeryId } })
      if (!product) {
        throw new InvalidProductError(`Product ${item.productId} does not belong to this bakery`)
      }
      const price = await productsService.getPriceForVariant(item.productId, variant)
      if (!price) {
        throw new InvalidProductError(`No ${variant} price set for product ${product.name}`)
      }
      return {
        productId: item.productId,
        name: product.name,
        quantity: item.quantity,
        unitPrice: price.unitPrice,
        totalPrice: item.quantity * price.unitPrice,
        currency: price.currency,
      }
    }),
  )
}

async function create(data: CreateOrderDTO) {
  if (data.clientId) {
    const client = await prisma.client.findFirst({ where: { id: data.clientId, bakeryId: data.bakeryId } })
    if (!client) {
      throw new InvalidClientError(data.clientId)
    }
  }

  const items = await resolveOrderItems(data.bakeryId, data.variant, data.items)

  const totalAmount = items.reduce((sum, item) => sum + item.totalPrice, 0)
  // All items are priced in the same catalog currency for this bakery —
  // take it from the resolved prices rather than hardcoding it.
  const currency = items[0]?.currency ?? 'CAD'

  // A manually-entered order was typed in by an owner or admin who already knows
  // what the customer wants — there is nothing for a human to review, so it goes
  // straight to CONFIRMED. Orders arriving over WhatsApp/SMS/email are parsed or
  // transcribed from someone else's words and stay PENDING for review, which is
  // what the dashboard "needs review" queue and the Orders page tab are for.
  const initialStatus: OrderStatus = data.channel === 'manual' ? 'CONFIRMED' : 'PENDING'

  return prisma.$transaction(async (tx) => {
    const order = await tx.order.create({
      data: {
        bakeryId: data.bakeryId,
        variant: data.variant,
        channel: data.channel,
        status: initialStatus,
        clientId: data.clientId,
        customerName: data.customerName,
        customerContact: data.customerContact,
        notes: data.notes,
        messageBody: data.messageBody,
        totalAmount,
        currency,
        items: {
          create: items.map(({ currency: _currency, ...item }) => item),
        },
      },
      include: ORDER_INCLUDE,
    })
    return order
  })
}

// `userRole`/`userId`/`reversalReason` are only consulted for the FULFILLED →
// CONFIRMED reversal; every other transition ignores them.
//
// Authorization for the reversal lives HERE rather than in the route because
// only this function knows the order's current status. A route-level
// `if (status === 'CONFIRMED' && role !== 'OWNER') 403` would also reject the
// ordinary PENDING → CONFIRMED confirmation for admins and staff, breaking the
// main order workflow — the target status alone can't tell the two apart.
async function updateStatus(
  id: string,
  bakeryId: string,
  status: OrderStatus,
  options: { userId?: string; userRole?: string; reversalReason?: string } = {},
) {
  const existing = await prisma.order.findFirst({ where: { id, bakeryId, deletedAt: null } })
  if (!existing) {
    throw new OrderNotFoundError(id)
  }

  const currentStatus = existing.status as OrderStatus
  if (!ALLOWED_TRANSITIONS[currentStatus].includes(status)) {
    throw new IllegalStatusTransitionError(currentStatus, status)
  }

  const reversing = isReversal(currentStatus, status)
  if (reversing) {
    if (options.userRole !== 'OWNER') {
      throw new ReversalNotPermittedError()
    }
    // Required server-side, not just in the UI: the reason is the only record
    // of why a fulfilled order was reopened.
    if (!options.reversalReason || options.reversalReason.trim().length === 0) {
      throw new OrderValidationError('A reason is required to reverse a fulfilled order')
    }
  }

  const updated = await prisma.order.update({
    where: { id },
    data: reversing
      ? {
          status,
          reversalReason: options.reversalReason!.trim(),
          reversalAt: new Date(),
          reversalById: options.userId,
          // Drop the QuickBooks link so a corrected invoice can be raised after
          // re-fulfilment. NOTE: this only unlinks locally — any invoice already
          // created in QuickBooks still exists there and must be voided or
          // credited by hand. Delivered quantities are deliberately left intact
          // (they're still editable while CONFIRMED) rather than discarded.
          qbInvoiceId: null,
          qbInvoiceNumber: null,
          qbInvoiceSyncedAt: null,
          qbPaymentStatus: null,
          qbPaymentSyncedAt: null,
        }
      : { status },
    include: ORDER_INCLUDE,
  })

  // Auto-invoice on fulfilment: if QuickBooks is connected, create the
  // invoice in the background. Fire-and-forget — a QB failure is logged
  // (and recorded in the QuickBooksLog) but never blocks the status update;
  // the owner can retry manually from the order detail drawer.
  if (status === 'FULFILLED' && !existing.qbInvoiceId) {
    const bakery = await prisma.bakery.findUnique({ where: { id: bakeryId } })
    if (bakery?.qbIsConnected) {
      const { quickbooksService } = await import('../quickbooks/index.js')
      quickbooksService.createInvoice(bakeryId, id).catch((error) => {
        console.error('[orders] auto-invoice failed', error)
      })
    }
  }

  return updated
}

// Owner/admin edit of an order's items and notes, before it is fulfilled.
//
// The client is intentionally NOT editable: reassigning an order to a different
// client would silently move revenue between accounts and invalidate the
// per-client reporting. Prices are re-resolved server-side (see
// resolveOrderItems), so an edit can't set its own pricing.
async function update(id: string, bakeryId: string, data: UpdateOrderDTO) {
  const existing = await prisma.order.findFirst({
    where: { id, bakeryId, deletedAt: null },
    include: { items: true },
  })
  if (!existing) {
    throw new OrderNotFoundError(id)
  }

  const status = existing.status as OrderStatus
  if (status !== 'PENDING' && status !== 'CONFIRMED') {
    throw new OrderValidationError(`A ${status.toLowerCase()} order can no longer be edited`)
  }
  // An invoiced order has been billed at its current contents; editing it would
  // put the order and the client's invoice permanently out of step. Same rule
  // as deleteOrder.
  if (existing.qbInvoiceId) {
    throw new OrderValidationError(
      'This order has a QuickBooks invoice and cannot be edited — void the invoice in QuickBooks first',
    )
  }
  if (!Array.isArray(data.items) || data.items.length === 0) {
    throw new OrderValidationError('An order must have at least one item')
  }

  const resolved = await resolveOrderItems(bakeryId, existing.variant as PortalVariant, data.items)
  const totalAmount = resolved.reduce((sum, item) => sum + item.totalPrice, 0)

  // Delivered quantities can already exist on a CONFIRMED order (they're
  // recordable from CONFIRMED onwards), and the items are being replaced
  // wholesale. Carry each product's recorded delivery across the edit, keyed by
  // product, rather than letting it vanish — and recompute the order-level
  // rollups from what survives. Leaving a stale `deliveredAmount` behind would
  // be a real money bug: it is what QuickBooks invoices against and what the
  // weekly COGS calculation now reads.
  const previouslyDelivered = new Map(
    existing.items
      .filter((item) => item.deliveredQuantity !== null)
      .map((item) => [
        item.productId,
        {
          deliveredQuantity: item.deliveredQuantity as number,
          deliveredAt: item.deliveredAt,
          deliveredById: item.deliveredById,
        },
      ]),
  )

  const itemsToCreate = resolved.map(({ currency: _currency, ...item }) => {
    const carried = previouslyDelivered.get(item.productId)
    return {
      ...item,
      deliveredQuantity: carried?.deliveredQuantity ?? null,
      deliveredTotal: carried ? carried.deliveredQuantity * item.unitPrice : null,
      deliveredAt: carried?.deliveredAt ?? null,
      deliveredById: carried?.deliveredById ?? null,
    }
  })

  const anyDelivered = itemsToCreate.some((item) => item.deliveredQuantity !== null)
  const deliveredAmount = anyDelivered
    ? Math.round(
        itemsToCreate.reduce(
          (sum, item) => sum + (item.deliveredQuantity ?? item.quantity) * item.unitPrice,
          0,
        ) * 100,
      ) / 100
    : null
  const hasDeliveryVariance = anyDelivered
    ? itemsToCreate.some((item) => (item.deliveredQuantity ?? item.quantity) !== item.quantity)
    : false

  await prisma.$transaction([
    prisma.orderItem.deleteMany({ where: { orderId: id } }),
    prisma.orderItem.createMany({ data: itemsToCreate.map((item) => ({ ...item, orderId: id })) }),
    prisma.order.update({
      where: { id },
      data: {
        // `notes` is only touched when supplied, so an edit that doesn't
        // mention notes can't silently erase them.
        ...(data.notes !== undefined ? { notes: data.notes.trim() || null } : {}),
        totalAmount: Math.round(totalAmount * 100) / 100,
        currency: resolved[0]?.currency ?? existing.currency,
        deliveredAmount,
        hasDeliveryVariance,
      },
    }),
  ])

  return prisma.order.findUnique({ where: { id }, include: ORDER_INCLUDE })
}

// Record what was actually delivered. Open to every authenticated role — staff
// are usually the ones who know — but only once the order is CONFIRMED or
// FULFILLED (there is nothing to deliver against a PENDING or CANCELLED order).
//
// Only the items named in the payload are written, but `deliveredAmount` and
// `hasDeliveryVariance` are recomputed across **every** item on the order. That
// matters: summing only the submitted items would understate the invoice total
// whenever a caller PATCHes a subset. An item that has never had a delivered
// quantity recorded counts as delivered-as-ordered, so the amount stays a
// usable invoice figure rather than dropping to zero for untouched lines.
async function updateDeliveredQuantities(
  orderId: string,
  bakeryId: string,
  userId: string,
  data: UpdateDeliveredQuantityDTO,
  userRole?: string,
) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, bakeryId, deletedAt: null },
    include: { items: true },
  })
  if (!order) {
    throw new OrderNotFoundError(orderId)
  }

  const status = order.status as OrderStatus
  if (status !== 'CONFIRMED' && status !== 'FULFILLED') {
    throw new OrderValidationError(
      `Delivered quantities can only be recorded on a confirmed or fulfilled order (this one is ${status})`,
    )
  }

  // Reject unknown item ids rather than skipping them — silently ignoring a
  // bad id would report success while changing nothing.
  const updates = new Map<string, number>()
  for (const update of data.items) {
    const item = order.items.find((i) => i.id === update.orderItemId)
    if (!item) {
      throw new OrderValidationError(`Order item ${update.orderItemId} is not part of this order`)
    }
    if (!Number.isInteger(update.deliveredQuantity) || update.deliveredQuantity < 0) {
      throw new OrderValidationError(`Delivered quantity for ${item.name} must be a whole number of 0 or more`)
    }
    updates.set(update.orderItemId, update.deliveredQuantity)
  }

  const now = new Date()
  let deliveredAmount = 0
  let hasDeliveryVariance = false
  const itemWrites = []

  for (const item of order.items) {
    const submitted = updates.get(item.id)
    // Effective delivered quantity: what was just submitted, else what was
    // recorded before, else assume the ordered quantity was delivered in full.
    const effective = submitted ?? item.deliveredQuantity ?? item.quantity
    deliveredAmount += effective * item.unitPrice
    if (effective !== item.quantity) hasDeliveryVariance = true

    if (submitted !== undefined) {
      itemWrites.push(
        prisma.orderItem.update({
          where: { id: item.id },
          data: {
            deliveredQuantity: submitted,
            deliveredTotal: submitted * item.unitPrice,
            deliveredAt: now,
            deliveredById: userId,
          },
        }),
      )
    }
  }

  // One transaction so the items and the order's rolled-up totals can never
  // disagree — a half-applied update would feed a wrong invoice to QuickBooks.
  await prisma.$transaction([
    ...itemWrites,
    prisma.order.update({
      where: { id: orderId },
      data: {
        deliveredAmount: Math.round(deliveredAmount * 100) / 100,
        hasDeliveryVariance,
      },
    }),
  ])

  const updated = await prisma.order.findUnique({ where: { id: orderId }, include: ORDER_INCLUDE })
  if (userRole === 'STAFF') {
    return sanitizeOrderForStaff(updated as unknown as OrderWithRelations)
  }
  return updated
}

async function deleteOrder(id: string, bakeryId: string) {
  const existing = await prisma.order.findFirst({ where: { id, bakeryId, deletedAt: null } })
  if (!existing) {
    throw new OrderNotFoundError(id)
  }

  // An invoiced order has been billed to the client — deleting it would leave a
  // live QuickBooks invoice with no order behind it. Enforced here as well as in
  // the UI. (Reversing the order first clears the local invoice link, which does
  // then permit deletion — the QuickBooks invoice itself still needs voiding by
  // hand either way.)
  if (existing.qbInvoiceId) {
    throw new OrderValidationError(
      'This order has a QuickBooks invoice and cannot be deleted — void the invoice in QuickBooks first',
    )
  }

  return prisma.order.update({
    where: { id },
    data: { deletedAt: new Date() },
  })
}

export const ordersService = {
  getAll,
  getById,
  getByClient,
  create,
  update,
  updateStatus,
  updateDeliveredQuantities,
  delete: deleteOrder,
}
