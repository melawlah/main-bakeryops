import { Router, type NextFunction, type Request, type Response } from 'express'
import type { CreateIngredientDTO, IngredientCategory } from '@bakeryops/shared'
import { requireOwner, requireRole } from '../auth/auth.middleware.js'
import { IngredientNotFoundError, inventoryService } from './inventory.service.js'

const INGREDIENT_CATEGORIES: IngredientCategory[] = ['ingredient', 'packaging']

function isIngredientCategory(value: unknown): value is IngredientCategory {
  return typeof value === 'string' && INGREDIENT_CATEGORIES.includes(value as IngredientCategory)
}

interface FieldError {
  field: string
  message: string
}

function validateCreateBody(body: unknown): { errors: FieldError[]; data?: CreateIngredientDTO } {
  const errors: FieldError[] = []

  if (typeof body !== 'object' || body === null) {
    return { errors: [{ field: 'body', message: 'Request body must be an object' }] }
  }
  const b = body as Record<string, unknown>

  if (typeof b.name !== 'string' || b.name.trim().length === 0) {
    errors.push({ field: 'name', message: 'Must be a non-empty string' })
  }
  if (!isIngredientCategory(b.category)) {
    errors.push({ field: 'category', message: `Must be one of: ${INGREDIENT_CATEGORIES.join(', ')}` })
  }
  if (typeof b.unit !== 'string' || b.unit.trim().length === 0) {
    errors.push({ field: 'unit', message: 'Must be a non-empty string' })
  }
  if (typeof b.packSize !== 'number' || b.packSize <= 0) {
    errors.push({ field: 'packSize', message: 'Must be a number > 0' })
  }
  if (typeof b.packUnit !== 'string' || b.packUnit.trim().length === 0) {
    errors.push({ field: 'packUnit', message: 'Must be a non-empty string' })
  }
  if (typeof b.currentStock !== 'number' || b.currentStock < 0) {
    errors.push({ field: 'currentStock', message: 'Must be a number ≥ 0' })
  }
  if (typeof b.lowStockThreshold !== 'number' || b.lowStockThreshold < 0) {
    errors.push({ field: 'lowStockThreshold', message: 'Must be a number ≥ 0' })
  }
  if (b.unitCost !== undefined && b.unitCost !== null && (typeof b.unitCost !== 'number' || b.unitCost < 0)) {
    errors.push({ field: 'unitCost', message: 'Must be a number ≥ 0 when provided' })
  }
  if (b.notes !== undefined && typeof b.notes !== 'string') {
    errors.push({ field: 'notes', message: 'Must be a string when provided' })
  }

  if (errors.length > 0) {
    return { errors }
  }

  return {
    errors: [],
    data: {
      name: (b.name as string).trim(),
      category: b.category as IngredientCategory,
      unit: (b.unit as string).trim(),
      packSize: b.packSize as number,
      packUnit: (b.packUnit as string).trim(),
      currentStock: b.currentStock as number,
      lowStockThreshold: b.lowStockThreshold as number,
      unitCost: typeof b.unitCost === 'number' ? b.unitCost : undefined,
      notes: b.notes as string | undefined,
    },
  }
}

export const inventoryRouter = Router()

inventoryRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const overview = await inventoryService.getAll(req.user!.bakeryId)
    res.json(overview)
  } catch (err) {
    next(err)
  }
})

inventoryRouter.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const ingredient = await inventoryService.getById(req.params.id, req.user!.bakeryId)
    if (!ingredient) {
      return res.status(404).json({ error: `Ingredient ${req.params.id} not found` })
    }
    res.json(ingredient)
  } catch (err) {
    next(err)
  }
})

inventoryRouter.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { errors, data } = validateCreateBody(req.body)
    if (errors.length > 0 || !data) {
      return res.status(400).json({ errors })
    }

    const ingredient = await inventoryService.create(req.user!.bakeryId, data)
    res.status(201).json(ingredient)
  } catch (err) {
    next(err)
  }
})

inventoryRouter.patch('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const errors: FieldError[] = []
    const b = (req.body ?? {}) as Record<string, unknown>

    if (b.name !== undefined && (typeof b.name !== 'string' || b.name.trim().length === 0)) {
      errors.push({ field: 'name', message: 'Must be a non-empty string when provided' })
    }
    if (b.category !== undefined && !isIngredientCategory(b.category)) {
      errors.push({ field: 'category', message: `Must be one of: ${INGREDIENT_CATEGORIES.join(', ')}` })
    }
    if (b.unit !== undefined && (typeof b.unit !== 'string' || b.unit.trim().length === 0)) {
      errors.push({ field: 'unit', message: 'Must be a non-empty string when provided' })
    }
    if (b.packSize !== undefined && (typeof b.packSize !== 'number' || b.packSize <= 0)) {
      errors.push({ field: 'packSize', message: 'Must be a number > 0 when provided' })
    }
    if (b.packUnit !== undefined && (typeof b.packUnit !== 'string' || b.packUnit.trim().length === 0)) {
      errors.push({ field: 'packUnit', message: 'Must be a non-empty string when provided' })
    }
    if (b.currentStock !== undefined && (typeof b.currentStock !== 'number' || b.currentStock < 0)) {
      errors.push({ field: 'currentStock', message: 'Must be a number ≥ 0 when provided' })
    }
    if (b.lowStockThreshold !== undefined && (typeof b.lowStockThreshold !== 'number' || b.lowStockThreshold < 0)) {
      errors.push({ field: 'lowStockThreshold', message: 'Must be a number ≥ 0 when provided' })
    }
    // unitCost accepts a number ≥ 0, or null to clear a previously-set cost.
    if (b.unitCost !== undefined && b.unitCost !== null && (typeof b.unitCost !== 'number' || b.unitCost < 0)) {
      errors.push({ field: 'unitCost', message: 'Must be a number ≥ 0 or null when provided' })
    }
    if (b.notes !== undefined && typeof b.notes !== 'string') {
      errors.push({ field: 'notes', message: 'Must be a string when provided' })
    }
    if (errors.length > 0) {
      return res.status(400).json({ errors })
    }

    const ingredient = await inventoryService.update(req.params.id, req.user!.bakeryId, {
      name: b.name as string | undefined,
      category: b.category as IngredientCategory | undefined,
      unit: b.unit as string | undefined,
      packSize: b.packSize as number | undefined,
      packUnit: b.packUnit as string | undefined,
      currentStock: b.currentStock as number | undefined,
      lowStockThreshold: b.lowStockThreshold as number | undefined,
      unitCost: b.unitCost === null ? null : (b.unitCost as number | undefined),
      notes: b.notes as string | undefined,
    })
    res.json(ingredient)
  } catch (err) {
    if (err instanceof IngredientNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    next(err)
  }
})

inventoryRouter.patch('/:id/stock', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { packsCount, notes } = (req.body ?? {}) as Record<string, unknown>

    if (typeof packsCount !== 'number' || packsCount < 0 || !Number.isFinite(packsCount)) {
      return res.status(400).json({
        errors: [{ field: 'packsCount', message: 'Must be a number ≥ 0' }],
      })
    }
    if (notes !== undefined && typeof notes !== 'string') {
      return res.status(400).json({ errors: [{ field: 'notes', message: 'Must be a string when provided' }] })
    }

    const ingredient = await inventoryService.updateStock(req.params.id, req.user!.bakeryId, {
      packsCount,
      notes: notes as string | undefined,
    })
    res.json(ingredient)
  } catch (err) {
    if (err instanceof IngredientNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    next(err)
  }
})

// Threshold is entered in packs. OWNER/ADMIN (was owner-only in part 6 —
// widened so admins can apply reporting's threshold suggestions).
inventoryRouter.patch('/:id/threshold', requireRole('OWNER', 'ADMIN'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { packsCount } = (req.body ?? {}) as Record<string, unknown>

    if (typeof packsCount !== 'number' || packsCount < 0 || !Number.isFinite(packsCount)) {
      return res.status(400).json({ errors: [{ field: 'packsCount', message: 'Must be a number ≥ 0' }] })
    }

    const ingredient = await inventoryService.updateThreshold(req.params.id, req.user!.bakeryId, packsCount)
    res.json(ingredient)
  } catch (err) {
    if (err instanceof IngredientNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    next(err)
  }
})

inventoryRouter.delete('/:id', requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    await inventoryService.archive(req.params.id, req.user!.bakeryId)
    res.status(204).send()
  } catch (err) {
    if (err instanceof IngredientNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    next(err)
  }
})
