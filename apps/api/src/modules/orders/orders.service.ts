import type { CreateOrderDTO, OrderChannel, OrderStatus, PortalVariant } from '@bakeryops/shared'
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

// Whitelist, not a free-for-all: FULFILLED and CANCELLED are terminal —
// neither has a legal next status, including transitioning to itself.
const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['FULFILLED', 'CANCELLED'],
  FULFILLED: [],
  CANCELLED: [],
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

// Strip financial + contact data so a STAFF user only sees what's needed to
// pack an order: client name, products, quantities, status. Fields set to
// `undefined` are dropped from the JSON response entirely. Item pricing
// (unitPrice/totalPrice/currency) is stripped too — "no financial information".
function sanitizeOrderForStaff(order: OrderWithRelations) {
  return {
    ...order,
    totalAmount: undefined,
    customerContact: undefined,
    client: order.client ? { id: order.client.id, name: order.client.name } : undefined,
    items: Array.isArray(order.items)
      ? order.items.map((item) => ({ ...item, unitPrice: undefined, totalPrice: undefined, currency: undefined }))
      : order.items,
  }
}

async function getAll(bakeryId: string, filters: OrderFilters = {}, userRole?: string) {
  // Same Monday-Sunday boundary as dashboard.service.ts (see lib/week.ts)
  // — "this week" needs to mean the same thing everywhere it's used, on
  // the orders list and on the dashboard that links into it.
  const weekStart = getMostRecentMonday()
  const weekEnd = getWeekEnd(weekStart)

  const orders = await prisma.order.findMany({
    where: {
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

  if (userRole === 'STAFF') {
    return orders.map((o) => sanitizeOrderForStaff(o as unknown as OrderWithRelations))
  }
  return orders
}

async function getById(id: string, bakeryId: string, userRole?: string) {
  const order = await prisma.order.findFirst({
    where: { id, bakeryId, deletedAt: null },
    include: ORDER_INCLUDE,
  })
  if (order && userRole === 'STAFF') {
    return sanitizeOrderForStaff(order as unknown as OrderWithRelations)
  }
  return order
}

async function getByClient(clientId: string, bakeryId: string, userRole?: string) {
  const orders = await prisma.order.findMany({
    where: { clientId, bakeryId, deletedAt: null },
    include: ORDER_INCLUDE,
    orderBy: { createdAt: 'desc' },
  })
  if (userRole === 'STAFF') {
    return orders.map((o) => sanitizeOrderForStaff(o as unknown as OrderWithRelations))
  }
  return orders
}

async function create(data: CreateOrderDTO) {
  if (data.clientId) {
    const client = await prisma.client.findFirst({ where: { id: data.clientId, bakeryId: data.bakeryId } })
    if (!client) {
      throw new InvalidClientError(data.clientId)
    }
  }

  // Resolve name + price from the product/variant server-side — never
  // trust either from the client. Item names are denormalized onto the
  // OrderItem at creation time so a later product rename doesn't rewrite
  // history on past orders.
  const items = await Promise.all(
    data.items.map(async (item) => {
      const product = await prisma.product.findFirst({ where: { id: item.productId, bakeryId: data.bakeryId } })
      if (!product) {
        throw new InvalidProductError(`Product ${item.productId} does not belong to this bakery`)
      }
      const price = await productsService.getPriceForVariant(item.productId, data.variant)
      if (!price) {
        throw new InvalidProductError(`No ${data.variant} price set for product ${product.name}`)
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

  const totalAmount = items.reduce((sum, item) => sum + item.totalPrice, 0)
  // All items are priced in the same catalog currency for this bakery —
  // take it from the resolved prices rather than hardcoding it.
  const currency = items[0]?.currency ?? 'CAD'

  return prisma.$transaction(async (tx) => {
    const order = await tx.order.create({
      data: {
        bakeryId: data.bakeryId,
        variant: data.variant,
        channel: data.channel,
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

async function updateStatus(id: string, bakeryId: string, status: OrderStatus) {
  const existing = await prisma.order.findFirst({ where: { id, bakeryId, deletedAt: null } })
  if (!existing) {
    throw new OrderNotFoundError(id)
  }

  const currentStatus = existing.status as OrderStatus
  if (!ALLOWED_TRANSITIONS[currentStatus].includes(status)) {
    throw new IllegalStatusTransitionError(currentStatus, status)
  }

  const updated = await prisma.order.update({
    where: { id },
    data: { status },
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

async function deleteOrder(id: string, bakeryId: string) {
  const existing = await prisma.order.findFirst({ where: { id, bakeryId, deletedAt: null } })
  if (!existing) {
    throw new OrderNotFoundError(id)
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
  updateStatus,
  delete: deleteOrder,
}
