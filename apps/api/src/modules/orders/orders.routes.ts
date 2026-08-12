import { Router, type NextFunction, type Request, type Response } from 'express'
import { requireOwner, requireRole } from '../auth/auth.middleware.js'
import type {
  CreateOrderDTO,
  OrderChannel,
  OrderStatus,
  PortalVariant,
  UpdateDeliveredQuantityDTO,
  CreateOrderItemInput,
} from '@bakeryops/shared'
import {
  IllegalStatusTransitionError,
  InvalidClientError,
  InvalidProductError,
  OrderNotFoundError,
  OrderValidationError,
  ReversalNotPermittedError,
  ordersService,
} from './orders.service.js'

const ORDER_STATUSES: OrderStatus[] = ['PENDING', 'CONFIRMED', 'FULFILLED', 'CANCELLED']
const PORTAL_VARIANTS: PortalVariant[] = ['retail', 'wholesale']
const ORDER_CHANNELS: OrderChannel[] = ['whatsapp', 'email', 'sms', 'manual']

function isOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === 'string' && ORDER_STATUSES.includes(value as OrderStatus)
}

function isPortalVariant(value: unknown): value is PortalVariant {
  return typeof value === 'string' && PORTAL_VARIANTS.includes(value as PortalVariant)
}

function isOrderChannel(value: unknown): value is OrderChannel {
  return typeof value === 'string' && ORDER_CHANNELS.includes(value as OrderChannel)
}

interface FieldError {
  field: string
  message: string
}

function validateCreateOrderBody(body: unknown): { errors: FieldError[]; data?: Omit<CreateOrderDTO, 'bakeryId'> } {
  const errors: FieldError[] = []

  if (typeof body !== 'object' || body === null) {
    return { errors: [{ field: 'body', message: 'Request body must be an object' }] }
  }
  const b = body as Record<string, unknown>

  if (!isPortalVariant(b.variant)) {
    errors.push({ field: 'variant', message: `Must be one of: ${PORTAL_VARIANTS.join(', ')}` })
  }
  if (!isOrderChannel(b.channel)) {
    errors.push({ field: 'channel', message: `Must be one of: ${ORDER_CHANNELS.join(', ')}` })
  }
  if (b.clientId !== undefined && (typeof b.clientId !== 'string' || b.clientId.trim().length === 0)) {
    errors.push({ field: 'clientId', message: 'Must be a non-empty string when provided' })
  }
  if (typeof b.customerName !== 'string' || b.customerName.trim().length === 0) {
    errors.push({ field: 'customerName', message: 'Must be a non-empty string' })
  }
  if (typeof b.customerContact !== 'string' || b.customerContact.trim().length === 0) {
    errors.push({ field: 'customerContact', message: 'Must be a non-empty string' })
  }
  if (b.notes !== undefined && typeof b.notes !== 'string') {
    errors.push({ field: 'notes', message: 'Must be a string when provided' })
  }
  if (b.messageBody !== undefined && typeof b.messageBody !== 'string') {
    errors.push({ field: 'messageBody', message: 'Must be a string when provided' })
  }

  if (!Array.isArray(b.items) || b.items.length === 0) {
    errors.push({ field: 'items', message: 'Must be a non-empty array' })
  } else {
    b.items.forEach((rawItem, index) => {
      if (typeof rawItem !== 'object' || rawItem === null) {
        errors.push({ field: `items[${index}]`, message: 'Must be an object' })
        return
      }
      const item = rawItem as Record<string, unknown>
      if (typeof item.productId !== 'string' || item.productId.trim().length === 0) {
        errors.push({ field: `items[${index}].productId`, message: 'Must be a non-empty string' })
      }
      if (typeof item.quantity !== 'number' || !Number.isInteger(item.quantity) || item.quantity <= 0) {
        errors.push({ field: `items[${index}].quantity`, message: 'Must be a positive integer' })
      }
    })
  }

  if (errors.length > 0) {
    return { errors }
  }

  return {
    errors: [],
    data: {
      variant: b.variant as PortalVariant,
      channel: b.channel as OrderChannel,
      clientId: b.clientId as string | undefined,
      customerName: (b.customerName as string).trim(),
      customerContact: (b.customerContact as string).trim(),
      notes: b.notes as string | undefined,
      messageBody: b.messageBody as string | undefined,
      items: (b.items as Record<string, unknown>[]).map((item) => ({
        productId: item.productId as string,
        quantity: item.quantity as number,
      })),
    },
  }
}

export const ordersRouter = Router()

ordersRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { status, variant, channel, week } = req.query

    if (status !== undefined && !isOrderStatus(status)) {
      return res.status(400).json({
        errors: [{ field: 'status', message: `Must be one of: ${ORDER_STATUSES.join(', ')}` }],
      })
    }
    if (variant !== undefined && !isPortalVariant(variant)) {
      return res.status(400).json({
        errors: [{ field: 'variant', message: `Must be one of: ${PORTAL_VARIANTS.join(', ')}` }],
      })
    }
    if (channel !== undefined && !isOrderChannel(channel)) {
      return res.status(400).json({
        errors: [{ field: 'channel', message: `Must be one of: ${ORDER_CHANNELS.join(', ')}` }],
      })
    }
    if (week !== undefined && week !== 'current') {
      return res.status(400).json({
        errors: [{ field: 'week', message: 'Must be "current" when provided' }],
      })
    }

    const orders = await ordersService.getAll(
      req.user!.bakeryId,
      {
        status: status as OrderStatus | undefined,
        variant: variant as PortalVariant | undefined,
        channel: channel as OrderChannel | undefined,
        week: week as 'current' | undefined,
      },
      req.user!.role, // pass role so the service can sanitize for STAFF
    )
    res.json(orders)
  } catch (err) {
    next(err)
  }
})

// Registered before GET /:id for readability, though there's no actual
// route conflict — Express only matches ':id' against single-segment
// paths, so '/client/:clientId' (two segments) can never be shadowed by it.
ordersRouter.get('/client/:clientId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orders = await ordersService.getByClient(req.params.clientId, req.user!.bakeryId, req.user!.role)
    res.json(orders)
  } catch (err) {
    next(err)
  }
})

ordersRouter.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const order = await ordersService.getById(req.params.id, req.user!.bakeryId, req.user!.role)
    if (!order) {
      return res.status(404).json({ error: `Order ${req.params.id} not found` })
    }
    res.json(order)
  } catch (err) {
    next(err)
  }
})

ordersRouter.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { errors, data } = validateCreateOrderBody(req.body)
    if (errors.length > 0 || !data) {
      return res.status(400).json({ errors })
    }

    const order = await ordersService.create({ ...data, bakeryId: req.user!.bakeryId })
    res.status(201).json(order)
  } catch (err) {
    if (err instanceof InvalidClientError || err instanceof InvalidProductError) {
      return res.status(400).json({ error: err.message })
    }
    next(err)
  }
})

ordersRouter.patch('/:id/status', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { status } = req.body ?? {}
    if (!isOrderStatus(status)) {
      return res.status(400).json({
        errors: [{ field: 'status', message: `Must be one of: ${ORDER_STATUSES.join(', ')}` }],
      })
    }

    const { reversalReason } = (req.body ?? {}) as { reversalReason?: unknown }
    if (reversalReason !== undefined && typeof reversalReason !== 'string') {
      return res.status(400).json({
        errors: [{ field: 'reversalReason', message: 'Must be a string when provided' }],
      })
    }

    // The owner-only check for a FULFILLED → CONFIRMED reversal happens in the
    // service, which is the only place that knows the *current* status —
    // gating on the target status alone would also block the ordinary
    // PENDING → CONFIRMED confirmation for admins and staff.
    const order = await ordersService.updateStatus(req.params.id, req.user!.bakeryId, status, {
      userId: req.user!.userId,
      userRole: req.user!.role,
      reversalReason,
    })
    res.json(order)
  } catch (err) {
    if (err instanceof OrderNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    if (err instanceof ReversalNotPermittedError) {
      return res.status(403).json({ error: err.message })
    }
    if (err instanceof OrderValidationError) {
      return res.status(400).json({ error: err.message })
    }
    if (err instanceof IllegalStatusTransitionError) {
      return res.status(422).json({ error: err.message })
    }
    next(err)
  }
})

// PATCH /api/orders/:id — owner/admin edit of an unfulfilled order's items and
// notes. Owner/admin only: this changes what a client is billed. Items are
// productId + quantity; the service re-resolves name and price server-side, so
// a caller can never set its own pricing here (same rule as order creation).
ordersRouter.patch('/:id', requireRole('OWNER', 'ADMIN'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    const errors: FieldError[] = []

    if (body.notes !== undefined && typeof body.notes !== 'string') {
      errors.push({ field: 'notes', message: 'Must be a string when provided' })
    }
    if (!Array.isArray(body.items) || body.items.length === 0) {
      errors.push({ field: 'items', message: 'Must be a non-empty array of { productId, quantity }' })
    }
    if (errors.length > 0) return res.status(400).json({ errors })

    const items: CreateOrderItemInput[] = []
    for (const raw of body.items as unknown[]) {
      const entry = (raw ?? {}) as Record<string, unknown>
      if (typeof entry.productId !== 'string' || entry.productId.length === 0) {
        return res.status(400).json({ errors: [{ field: 'items.productId', message: 'Required' }] })
      }
      if (typeof entry.quantity !== 'number' || !Number.isInteger(entry.quantity) || entry.quantity < 1) {
        return res.status(400).json({
          errors: [{ field: 'items.quantity', message: 'Must be a whole number of 1 or more' }],
        })
      }
      items.push({ productId: entry.productId, quantity: entry.quantity })
    }

    const order = await ordersService.update(req.params.id, req.user!.bakeryId, {
      notes: typeof body.notes === 'string' ? body.notes : undefined,
      items,
    })
    res.json(order)
  } catch (err) {
    if (err instanceof OrderNotFoundError) return res.status(404).json({ error: err.message })
    if (err instanceof OrderValidationError) return res.status(400).json({ error: err.message })
    if (err instanceof InvalidProductError) return res.status(400).json({ error: err.message })
    next(err)
  }
})

// PATCH /api/orders/:id/delivered — record what was actually delivered.
// Open to every authenticated role (staff included): the person who ran the
// delivery is usually the one who knows. Responses are still sanitized for
// STAFF, so the delivered *totals* never reach them — only the quantities.
ordersRouter.patch('/:id/delivered', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    if (!Array.isArray(body.items) || body.items.length === 0) {
      return res.status(400).json({
        errors: [{ field: 'items', message: 'Must be a non-empty array of { orderItemId, deliveredQuantity }' }],
      })
    }

    const items: UpdateDeliveredQuantityDTO['items'] = []
    for (const raw of body.items as unknown[]) {
      const entry = (raw ?? {}) as Record<string, unknown>
      if (typeof entry.orderItemId !== 'string' || entry.orderItemId.length === 0) {
        return res.status(400).json({ errors: [{ field: 'items.orderItemId', message: 'Required' }] })
      }
      if (typeof entry.deliveredQuantity !== 'number' || !Number.isInteger(entry.deliveredQuantity) || entry.deliveredQuantity < 0) {
        return res.status(400).json({
          errors: [{ field: 'items.deliveredQuantity', message: 'Must be a whole number of 0 or more' }],
        })
      }
      items.push({ orderItemId: entry.orderItemId, deliveredQuantity: entry.deliveredQuantity })
    }

    const order = await ordersService.updateDeliveredQuantities(
      req.params.id,
      req.user!.bakeryId,
      req.user!.userId,
      { items },
      req.user!.role,
    )
    res.json(order)
  } catch (err) {
    if (err instanceof OrderNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    if (err instanceof OrderValidationError) {
      return res.status(400).json({ error: err.message })
    }
    next(err)
  }
})

// Owner-only. This was previously reachable by any authenticated user (the
// /api/orders mount is only `requireAuth`), so staff could soft-delete orders.
ordersRouter.delete('/:id', requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    await ordersService.delete(req.params.id, req.user!.bakeryId)
    res.status(204).send()
  } catch (err) {
    if (err instanceof OrderNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    if (err instanceof OrderValidationError) {
      return res.status(400).json({ error: err.message })
    }
    next(err)
  }
})
