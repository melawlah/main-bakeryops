import { Router, type NextFunction, type Request, type Response } from 'express'
import type {
  CreateOperatingCostDTO,
  CreateRecurringCostDTO,
  OperatingCostCategory,
  UpdateRecurringCostDTO,
} from '@bakeryops/shared'
import { requireOwner } from '../auth/auth.middleware.js'
import { OperatingCostNotFoundError, costsService } from './costs.service.js'
import { DuplicateRecurringCostError, RecurringCostNotFoundError, recurringService } from './recurring.service.js'

const OPERATING_COST_CATEGORIES: OperatingCostCategory[] = [
  'labour',
  'delivery',
  'rent',
  'utilities',
  'insurance',
  'software',
  'bank_charges',
  'other',
]

function isOperatingCostCategory(value: unknown): value is OperatingCostCategory {
  return typeof value === 'string' && OPERATING_COST_CATEGORIES.includes(value as OperatingCostCategory)
}

interface FieldError {
  field: string
  message: string
}

function validateCreateBody(body: unknown): { errors: FieldError[]; data?: CreateOperatingCostDTO } {
  const errors: FieldError[] = []

  if (typeof body !== 'object' || body === null) {
    return { errors: [{ field: 'body', message: 'Request body must be an object' }] }
  }
  const b = body as Record<string, unknown>

  if (!isOperatingCostCategory(b.category)) {
    errors.push({ field: 'category', message: `Must be one of: ${OPERATING_COST_CATEGORIES.join(', ')}` })
  }
  if (typeof b.description !== 'string' || b.description.trim().length === 0) {
    errors.push({ field: 'description', message: 'Must be a non-empty string' })
  }
  if (typeof b.amount !== 'number' || b.amount <= 0) {
    errors.push({ field: 'amount', message: 'Must be a number > 0' })
  }
  if (b.currency !== undefined && (typeof b.currency !== 'string' || b.currency.trim().length === 0)) {
    errors.push({ field: 'currency', message: 'Must be a non-empty string when provided' })
  }
  if (typeof b.weekOf !== 'string' || Number.isNaN(Date.parse(b.weekOf))) {
    errors.push({ field: 'weekOf', message: 'Must be a valid ISO date string' })
  }
  if (b.isRecurring !== undefined && typeof b.isRecurring !== 'boolean') {
    errors.push({ field: 'isRecurring', message: 'Must be a boolean when provided' })
  }

  if (errors.length > 0) {
    return { errors }
  }

  return {
    errors: [],
    data: {
      category: b.category as OperatingCostCategory,
      description: (b.description as string).trim(),
      amount: b.amount as number,
      currency: (b.currency as string | undefined)?.trim() ?? 'CAD',
      weekOf: new Date(b.weekOf as string),
      isRecurring: b.isRecurring as boolean | undefined,
      recurringCostId: typeof b.recurringCostId === 'string' ? b.recurringCostId : undefined,
    },
  }
}

export const costsRouter = Router()

// --- Recurring costs (declared before '/:id' so paths aren't captured) ---
// These are owner-only per the brief; the operating-cost CRUD below is
// OWNER/ADMIN (gated at the mount point) so admins can edit the weekly P&L.

costsRouter.get('/recurring', requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await recurringService.getAll(req.user!.bakeryId))
  } catch (err) {
    next(err)
  }
})

costsRouter.post('/recurring', requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const errors: FieldError[] = []
    if (!isOperatingCostCategory(b.category)) {
      errors.push({ field: 'category', message: `Must be one of: ${OPERATING_COST_CATEGORIES.join(', ')}` })
    }
    if (typeof b.description !== 'string' || b.description.trim().length === 0) {
      errors.push({ field: 'description', message: 'Must be a non-empty string' })
    }
    if (typeof b.defaultAmount !== 'number' || b.defaultAmount <= 0) {
      errors.push({ field: 'defaultAmount', message: 'Must be a number > 0' })
    }
    if (errors.length > 0) return res.status(400).json({ errors })

    const created = await recurringService.create(req.user!.bakeryId, {
      category: b.category as OperatingCostCategory,
      description: (b.description as string).trim(),
      defaultAmount: b.defaultAmount as number,
      currency: typeof b.currency === 'string' ? b.currency : undefined,
    } as CreateRecurringCostDTO)
    res.status(201).json(created)
  } catch (err) {
    if (err instanceof DuplicateRecurringCostError) {
      return res.status(400).json({ errors: [{ field: 'description', message: err.message }] })
    }
    next(err)
  }
})

costsRouter.patch('/recurring/:id', requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const errors: FieldError[] = []
    if (b.category !== undefined && !isOperatingCostCategory(b.category)) {
      errors.push({ field: 'category', message: `Must be one of: ${OPERATING_COST_CATEGORIES.join(', ')}` })
    }
    if (b.description !== undefined && (typeof b.description !== 'string' || b.description.trim().length === 0)) {
      errors.push({ field: 'description', message: 'Must be a non-empty string when provided' })
    }
    if (b.defaultAmount !== undefined && (typeof b.defaultAmount !== 'number' || b.defaultAmount <= 0)) {
      errors.push({ field: 'defaultAmount', message: 'Must be a number > 0 when provided' })
    }
    if (b.isActive !== undefined && typeof b.isActive !== 'boolean') {
      errors.push({ field: 'isActive', message: 'Must be a boolean when provided' })
    }
    if (errors.length > 0) return res.status(400).json({ errors })

    const updated = await recurringService.update(req.params.id, req.user!.bakeryId, {
      category: b.category as OperatingCostCategory | undefined,
      description: typeof b.description === 'string' ? b.description.trim() : undefined,
      defaultAmount: b.defaultAmount as number | undefined,
      isActive: b.isActive as boolean | undefined,
    } as UpdateRecurringCostDTO)
    res.json(updated)
  } catch (err) {
    if (err instanceof RecurringCostNotFoundError) return res.status(404).json({ error: err.message })
    next(err)
  }
})

costsRouter.delete('/recurring/:id', requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    await recurringService.deactivate(req.params.id, req.user!.bakeryId)
    res.status(204).send()
  } catch (err) {
    if (err instanceof RecurringCostNotFoundError) return res.status(404).json({ error: err.message })
    next(err)
  }
})

// POST /api/costs/populate?weekOf= — manually trigger autopopulation.
costsRouter.post('/populate', requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { weekOf } = req.query
    if (typeof weekOf !== 'string' || Number.isNaN(Date.parse(weekOf))) {
      return res.status(400).json({ errors: [{ field: 'weekOf', message: 'Must be a valid ISO date string' }] })
    }
    res.json(await recurringService.autopopulateWeek(req.user!.bakeryId, new Date(weekOf)))
  } catch (err) {
    next(err)
  }
})

costsRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { weekOf } = req.query

    if (typeof weekOf !== 'string' || Number.isNaN(Date.parse(weekOf))) {
      return res.status(400).json({ errors: [{ field: 'weekOf', message: 'Must be a valid ISO date string' }] })
    }

    const costs = await costsService.getWeekCosts(req.user!.bakeryId, new Date(weekOf))
    res.json(costs)
  } catch (err) {
    next(err)
  }
})

costsRouter.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { errors, data } = validateCreateBody(req.body)
    if (errors.length > 0 || !data) {
      return res.status(400).json({ errors })
    }

    const cost = await costsService.create(req.user!.bakeryId, data)
    res.status(201).json(cost)
  } catch (err) {
    next(err)
  }
})

costsRouter.patch('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const errors: FieldError[] = []
    const b = (req.body ?? {}) as Record<string, unknown>

    if (b.category !== undefined && !isOperatingCostCategory(b.category)) {
      errors.push({ field: 'category', message: `Must be one of: ${OPERATING_COST_CATEGORIES.join(', ')}` })
    }
    if (b.description !== undefined && (typeof b.description !== 'string' || b.description.trim().length === 0)) {
      errors.push({ field: 'description', message: 'Must be a non-empty string when provided' })
    }
    if (b.amount !== undefined && (typeof b.amount !== 'number' || b.amount <= 0)) {
      errors.push({ field: 'amount', message: 'Must be a number > 0 when provided' })
    }
    if (b.currency !== undefined && (typeof b.currency !== 'string' || b.currency.trim().length === 0)) {
      errors.push({ field: 'currency', message: 'Must be a non-empty string when provided' })
    }
    if (b.weekOf !== undefined && (typeof b.weekOf !== 'string' || Number.isNaN(Date.parse(b.weekOf)))) {
      errors.push({ field: 'weekOf', message: 'Must be a valid ISO date string when provided' })
    }
    if (errors.length > 0) {
      return res.status(400).json({ errors })
    }

    const cost = await costsService.update(req.params.id, req.user!.bakeryId, {
      category: b.category as OperatingCostCategory | undefined,
      description: b.description as string | undefined,
      amount: b.amount as number | undefined,
      currency: b.currency as string | undefined,
      weekOf: b.weekOf !== undefined ? new Date(b.weekOf as string) : undefined,
    })
    res.json(cost)
  } catch (err) {
    if (err instanceof OperatingCostNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    next(err)
  }
})

costsRouter.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await costsService.delete(req.params.id, req.user!.bakeryId)
    res.status(204).send()
  } catch (err) {
    if (err instanceof OperatingCostNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    next(err)
  }
})
