import { Router, type NextFunction, type Request, type Response } from 'express'
import { requireRole } from '../auth/auth.middleware.js'
import {
  InsufficientPremixError,
  ProductionNotFoundError,
  ProductionValidationError,
  productionService,
} from './production.service.js'

interface FieldError {
  field: string
  message: string
}

function parseWeekOf(value: unknown): Date | null {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return null
  return new Date(value)
}

export const productionRouter = Router()

// GET /api/production/week?weekOf=... — current week's plan, or null.
productionRouter.get('/week', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const weekOf = parseWeekOf(req.query.weekOf)
    if (!weekOf) {
      return res.status(400).json({ errors: [{ field: 'weekOf', message: 'Must be a valid ISO date string' }] })
    }
    const plan = await productionService.getWeekPlan(req.user!.bakeryId, weekOf)
    res.json(plan)
  } catch (err) {
    next(err)
  }
})

// GET /api/production/calculate?weekOf=... — preview without saving.
productionRouter.get('/calculate', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const weekOf = parseWeekOf(req.query.weekOf)
    if (!weekOf) {
      return res.status(400).json({ errors: [{ field: 'weekOf', message: 'Must be a valid ISO date string' }] })
    }
    const preview = await productionService.calculateWeekPlan(req.user!.bakeryId, weekOf)
    res.json(preview)
  } catch (err) {
    next(err)
  }
})

// POST /api/production/week — create (or return existing) week plan.
productionRouter.post('/week', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const weekOf = parseWeekOf((req.body ?? {}).weekOf)
    if (!weekOf) {
      return res.status(400).json({ errors: [{ field: 'weekOf', message: 'Must be a valid ISO date string' }] })
    }
    const week = await productionService.createWeekPlan(req.user!.bakeryId, weekOf)
    res.status(201).json(week)
  } catch (err) {
    next(err)
  }
})

// POST /api/production/days/:id/premix — record premix count.
productionRouter.post('/days/:id/premix', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { premixCount } = (req.body ?? {}) as Record<string, unknown>
    if (typeof premixCount !== 'number' || premixCount < 0 || !Number.isFinite(premixCount)) {
      return res.status(400).json({ errors: [{ field: 'premixCount', message: 'Must be a number >= 0' }] })
    }
    const day = await productionService.recordPremix(req.params.id, req.user!.bakeryId, req.user!.userId, {
      premixCount,
    })
    res.json(day)
  } catch (err) {
    if (err instanceof ProductionNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    next(err)
  }
})

// POST /api/production/runs — start a production run.
productionRouter.post('/runs', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const errors: FieldError[] = []
    const b = (req.body ?? {}) as Record<string, unknown>

    if (typeof b.productionDayId !== 'string' || b.productionDayId.length === 0) {
      errors.push({ field: 'productionDayId', message: 'Required' })
    }
    if (b.notes !== undefined && typeof b.notes !== 'string') {
      errors.push({ field: 'notes', message: 'Must be a string when provided' })
    }
    if (b.startAnyway !== undefined && typeof b.startAnyway !== 'boolean') {
      errors.push({ field: 'startAnyway', message: 'Must be a boolean when provided' })
    }
    if (errors.length > 0) {
      return res.status(400).json({ errors })
    }

    const run = await productionService.startProductionRun(req.user!.bakeryId, req.user!.userId, {
      productionDayId: b.productionDayId as string,
      notes: b.notes as string | undefined,
      startAnyway: b.startAnyway as boolean | undefined,
    })
    res.status(201).json(run)
  } catch (err) {
    if (err instanceof ProductionNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    if (err instanceof InsufficientPremixError) {
      return res.status(409).json({ error: err.message })
    }
    next(err)
  }
})

// PATCH /api/production/runs/:id/mixes — update mixes completed.
productionRouter.patch('/runs/:id/mixes', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { mixesCompleted } = (req.body ?? {}) as Record<string, unknown>
    if (typeof mixesCompleted !== 'number' || !Number.isInteger(mixesCompleted) || mixesCompleted < 0) {
      return res.status(400).json({ errors: [{ field: 'mixesCompleted', message: 'Must be an integer >= 0' }] })
    }
    const run = await productionService.updateMixesCompleted(req.params.id, req.user!.bakeryId, { mixesCompleted })
    res.json(run)
  } catch (err) {
    if (err instanceof ProductionNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    if (err instanceof ProductionValidationError) {
      return res.status(400).json({ error: err.message })
    }
    next(err)
  }
})

// POST /api/production/runs/:id/complete — complete run + deduct inventory.
// Owner/Admin only (deducting stock is a privileged, consequential action).
productionRouter.post(
  '/runs/:id/complete',
  requireRole('OWNER', 'ADMIN'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const summary = await productionService.completeProductionRun(req.params.id, req.user!.bakeryId)
      res.json(summary)
    } catch (err) {
      if (err instanceof ProductionNotFoundError) {
        return res.status(404).json({ error: err.message })
      }
      next(err)
    }
  },
)

// GET /api/production/mix-ingredients — the mix recipe (used by Settings).
productionRouter.get('/mix-ingredients', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const mixIngredients = await productionService.getMixIngredients(req.user!.bakeryId)
    res.json(mixIngredients)
  } catch (err) {
    next(err)
  }
})

// POST /api/production/mix-ingredients/add — add a single ingredient to the recipe.
productionRouter.post('/mix-ingredients/add', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const errors: FieldError[] = []
    if (typeof b.ingredientId !== 'string' || b.ingredientId.length === 0)
      errors.push({ field: 'ingredientId', message: 'Required' })
    if (typeof b.quantityPerMix !== 'number' || b.quantityPerMix < 0 || !Number.isFinite(b.quantityPerMix))
      errors.push({ field: 'quantityPerMix', message: 'Must be a number >= 0' })
    if (typeof b.unit !== 'string' || b.unit.trim().length === 0)
      errors.push({ field: 'unit', message: 'Must be a non-empty string' })
    if (errors.length > 0) return res.status(400).json({ errors })

    const mixIngredients = await productionService.addMixIngredient(req.user!.bakeryId, {
      ingredientId: b.ingredientId as string,
      quantityPerMix: b.quantityPerMix as number,
      unit: (b.unit as string).trim(),
    })
    res.status(201).json(mixIngredients)
  } catch (err) {
    if (err instanceof ProductionValidationError) return res.status(400).json({ error: err.message })
    next(err)
  }
})

// PATCH /api/production/mix-ingredients — bulk-update the recipe quantities.
productionRouter.patch('/mix-ingredients', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    const updates = body.updates
    if (!Array.isArray(updates)) {
      return res.status(400).json({ errors: [{ field: 'updates', message: 'Must be an array' }] })
    }
    const errors: FieldError[] = []
    updates.forEach((u, i) => {
      if (typeof u !== 'object' || u === null) {
        errors.push({ field: `updates[${i}]`, message: 'Must be an object' })
        return
      }
      const row = u as Record<string, unknown>
      if (typeof row.ingredientId !== 'string' || row.ingredientId.length === 0) {
        errors.push({ field: `updates[${i}].ingredientId`, message: 'Required' })
      }
      if (typeof row.quantityPerMix !== 'number' || row.quantityPerMix < 0 || !Number.isFinite(row.quantityPerMix)) {
        errors.push({ field: `updates[${i}].quantityPerMix`, message: 'Must be a number >= 0' })
      }
      if (typeof row.unit !== 'string' || row.unit.trim().length === 0) {
        errors.push({ field: `updates[${i}].unit`, message: 'Must be a non-empty string' })
      }
    })
    if (errors.length > 0) {
      return res.status(400).json({ errors })
    }

    const mixIngredients = await productionService.updateMixIngredients(
      req.user!.bakeryId,
      updates.map((u) => {
        const row = u as Record<string, unknown>
        return {
          ingredientId: row.ingredientId as string,
          quantityPerMix: row.quantityPerMix as number,
          unit: row.unit as string,
        }
      }),
    )
    res.json(mixIngredients)
  } catch (err) {
    next(err)
  }
})

// POST /api/production/weeks/:id/days — add a production day to a week.
productionRouter.post('/weeks/:id/days', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const errors: FieldError[] = []
    if (typeof b.date !== 'string' || Number.isNaN(Date.parse(b.date))) {
      errors.push({ field: 'date', message: 'Must be a valid ISO date' })
    }
    if (typeof b.mixesAssigned !== 'number' || !Number.isInteger(b.mixesAssigned)) {
      errors.push({ field: 'mixesAssigned', message: 'Must be an integer' })
    }
    if (errors.length > 0) return res.status(400).json({ errors })

    const day = await productionService.addProductionDay(
      req.params.id,
      req.user!.bakeryId,
      new Date(b.date as string),
      b.mixesAssigned as number,
    )
    res.status(201).json(day)
  } catch (err) {
    if (err instanceof ProductionNotFoundError) return res.status(404).json({ error: err.message })
    if (err instanceof ProductionValidationError) return res.status(400).json({ error: err.message })
    next(err)
  }
})

// PATCH /api/production/days/:id/mixes — edit a day's assigned mixes (1–12).
productionRouter.patch('/days/:id/mixes', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { mixesAssigned } = (req.body ?? {}) as Record<string, unknown>
    if (typeof mixesAssigned !== 'number' || !Number.isInteger(mixesAssigned)) {
      return res.status(400).json({ errors: [{ field: 'mixesAssigned', message: 'Must be an integer' }] })
    }
    const day = await productionService.updateDayMixes(req.params.id, req.user!.bakeryId, mixesAssigned)
    res.json(day)
  } catch (err) {
    if (err instanceof ProductionNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    if (err instanceof ProductionValidationError) {
      return res.status(400).json({ error: err.message })
    }
    next(err)
  }
})

// GET /api/production/premix — current bakery premix count + recent log.
productionRouter.get('/premix', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const status = await productionService.getPremixStatus(req.user!.bakeryId)
    res.json(status)
  } catch (err) {
    next(err)
  }
})

// GET /api/production/premix/log — full (last 10) premix history.
productionRouter.get('/premix/log', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const log = await productionService.getPremixLog(req.user!.bakeryId)
    res.json(log)
  } catch (err) {
    next(err)
  }
})

// POST /api/production/premix — add to or set the bakery premix count.
productionRouter.post('/premix', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const errors: FieldError[] = []
    if (b.action !== 'add' && b.action !== 'set') {
      errors.push({ field: 'action', message: "Must be 'add' or 'set'" })
    }
    if (typeof b.count !== 'number' || !Number.isInteger(b.count) || b.count < 0) {
      errors.push({ field: 'count', message: 'Must be an integer >= 0' })
    }
    if (b.notes !== undefined && typeof b.notes !== 'string') {
      errors.push({ field: 'notes', message: 'Must be a string when provided' })
    }
    if (errors.length > 0) {
      return res.status(400).json({ errors })
    }

    const status = await productionService.updatePremix(req.user!.bakeryId, req.user!.userId, {
      action: b.action as 'add' | 'set',
      count: b.count as number,
      notes: b.notes as string | undefined,
    })
    res.json(status)
  } catch (err) {
    if (err instanceof ProductionValidationError) {
      return res.status(400).json({ error: err.message })
    }
    next(err)
  }
})
