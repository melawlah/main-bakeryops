import { Router, type NextFunction, type Request, type Response } from 'express'
import type { CreateClientDTO, OrderChannel, OrderFrequency } from '@bakeryops/shared'
import { requireOwner } from '../auth/auth.middleware.js'
import { ClientNotFoundError, clientsService } from './clients.service.js'

const ORDER_CHANNELS: OrderChannel[] = ['whatsapp', 'email', 'sms', 'manual']
const ORDER_FREQUENCIES: OrderFrequency[] = ['weekly', 'biweekly', 'adhoc']

function isOrderChannel(value: unknown): value is OrderChannel {
  return typeof value === 'string' && ORDER_CHANNELS.includes(value as OrderChannel)
}

function isOrderFrequency(value: unknown): value is OrderFrequency {
  return typeof value === 'string' && ORDER_FREQUENCIES.includes(value as OrderFrequency)
}

interface FieldError {
  field: string
  message: string
}

function validateCreateClientBody(body: unknown): { errors: FieldError[]; data?: Omit<CreateClientDTO, 'bakeryId'> } {
  const errors: FieldError[] = []

  if (typeof body !== 'object' || body === null) {
    return { errors: [{ field: 'body', message: 'Request body must be an object' }] }
  }
  const b = body as Record<string, unknown>

  if (typeof b.name !== 'string' || b.name.trim().length === 0) {
    errors.push({ field: 'name', message: 'Must be a non-empty string' })
  }
  if (!isOrderChannel(b.channel)) {
    errors.push({ field: 'channel', message: `Must be one of: ${ORDER_CHANNELS.join(', ')}` })
  }
  if (b.orderFrequency !== undefined && !isOrderFrequency(b.orderFrequency)) {
    errors.push({ field: 'orderFrequency', message: `Must be one of: ${ORDER_FREQUENCIES.join(', ')}` })
  }
  for (const field of ['phone', 'email', 'whatsappNumber', 'notes', 'address', 'city', 'deliveryNotes'] as const) {
    if (b[field] !== undefined && b[field] !== null && typeof b[field] !== 'string') {
      errors.push({ field, message: 'Must be a string when provided' })
    }
  }
  if (b.isActive !== undefined && typeof b.isActive !== 'boolean') {
    errors.push({ field: 'isActive', message: 'Must be a boolean when provided' })
  }

  if (errors.length > 0) {
    return { errors }
  }

  return {
    errors: [],
    data: {
      name: (b.name as string).trim(),
      channel: b.channel as OrderChannel,
      orderFrequency: (b.orderFrequency as OrderFrequency) ?? 'weekly',
      phone: b.phone as string | undefined,
      email: b.email as string | undefined,
      whatsappNumber: b.whatsappNumber as string | undefined,
      notes: b.notes as string | undefined,
      address: b.address as string | undefined,
      city: b.city as string | undefined,
      deliveryNotes: b.deliveryNotes as string | undefined,
      isActive: typeof b.isActive === 'boolean' ? b.isActive : true,
    },
  }
}

export const clientsRouter = Router()

clientsRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const includeInactive = req.query.includeInactive === 'true'
    const clients = await clientsService.getAll(req.user!.bakeryId, includeInactive)
    res.json(clients)
  } catch (err) {
    next(err)
  }
})

clientsRouter.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const client = await clientsService.getById(req.params.id, req.user!.bakeryId)
    if (!client) {
      return res.status(404).json({ error: `Client ${req.params.id} not found` })
    }
    res.json(client)
  } catch (err) {
    next(err)
  }
})

clientsRouter.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { errors, data } = validateCreateClientBody(req.body)
    if (errors.length > 0 || !data) {
      return res.status(400).json({ errors })
    }

    const client = await clientsService.create({ ...data, bakeryId: req.user!.bakeryId })
    res.status(201).json(client)
  } catch (err) {
    next(err)
  }
})

clientsRouter.patch('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const errors: FieldError[] = []
    const b = (req.body ?? {}) as Record<string, unknown>

    if (b.name !== undefined && (typeof b.name !== 'string' || b.name.trim().length === 0)) {
      errors.push({ field: 'name', message: 'Must be a non-empty string when provided' })
    }
    if (b.channel !== undefined && !isOrderChannel(b.channel)) {
      errors.push({ field: 'channel', message: `Must be one of: ${ORDER_CHANNELS.join(', ')}` })
    }
    if (b.orderFrequency !== undefined && !isOrderFrequency(b.orderFrequency)) {
      errors.push({ field: 'orderFrequency', message: `Must be one of: ${ORDER_FREQUENCIES.join(', ')}` })
    }
    for (const field of ['phone', 'email', 'whatsappNumber', 'notes', 'address', 'city', 'deliveryNotes'] as const) {
      if (b[field] !== undefined && b[field] !== null && typeof b[field] !== 'string') {
        errors.push({ field, message: 'Must be a string when provided' })
      }
    }
    if (b.isActive !== undefined && typeof b.isActive !== 'boolean') {
      errors.push({ field: 'isActive', message: 'Must be a boolean when provided' })
    }
    if (errors.length > 0) {
      return res.status(400).json({ errors })
    }

    const client = await clientsService.update(req.params.id, req.user!.bakeryId, {
      name: b.name as string | undefined,
      channel: b.channel as OrderChannel | undefined,
      orderFrequency: b.orderFrequency as OrderFrequency | undefined,
      phone: b.phone as string | undefined,
      email: b.email as string | undefined,
      whatsappNumber: b.whatsappNumber as string | undefined,
      notes: b.notes as string | undefined,
      address: b.address as string | undefined,
      city: b.city as string | undefined,
      deliveryNotes: b.deliveryNotes as string | undefined,
      isActive: b.isActive as boolean | undefined,
    })
    res.json(client)
  } catch (err) {
    if (err instanceof ClientNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    next(err)
  }
})

clientsRouter.delete('/:id', requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    await clientsService.deactivate(req.params.id, req.user!.bakeryId)
    res.status(204).send()
  } catch (err) {
    if (err instanceof ClientNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    next(err)
  }
})
