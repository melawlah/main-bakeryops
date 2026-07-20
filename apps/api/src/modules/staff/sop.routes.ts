import { Router, type NextFunction, type Request, type Response } from 'express'
import type { SOPCategory } from '@bakeryops/shared'
import { requireOwner, requireRole } from '../auth/auth.middleware.js'
import { SOPNotFoundError, sopService } from './sop.service.js'

const requireManager = requireRole('OWNER', 'ADMIN')

const SOP_CATEGORIES: SOPCategory[] = ['Production', 'Cleaning & Security', 'Packaging', 'General']

interface FieldError {
  field: string
  message: string
}

export const sopRouter = Router()

// GET /api/sops — active SOPs, ordered (frontend groups by category).
sopRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await sopService.getAll(req.user!.bakeryId))
  } catch (err) {
    next(err)
  }
})

// PATCH /api/sops/reorder — must be declared before '/:id' so "reorder"
// isn't captured as an id.
sopRouter.patch('/reorder', requireManager, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { sopIds } = (req.body ?? {}) as Record<string, unknown>
    if (!Array.isArray(sopIds) || !sopIds.every((id) => typeof id === 'string')) {
      return res.status(400).json({ errors: [{ field: 'sopIds', message: 'Must be an array of ids' }] })
    }
    res.json(await sopService.reorder(req.user!.bakeryId, sopIds as string[]))
  } catch (err) {
    next(err)
  }
})

sopRouter.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const sop = await sopService.getById(req.params.id, req.user!.bakeryId)
    if (!sop) return res.status(404).json({ error: `SOP ${req.params.id} not found` })
    res.json(sop)
  } catch (err) {
    next(err)
  }
})

function validateSOPBody(b: Record<string, unknown>, partial: boolean): FieldError[] {
  const errors: FieldError[] = []
  if (!partial || b.title !== undefined) {
    if (typeof b.title !== 'string' || b.title.trim().length === 0) errors.push({ field: 'title', message: 'Required' })
  }
  if (!partial || b.category !== undefined) {
    if (typeof b.category !== 'string' || !SOP_CATEGORIES.includes(b.category as SOPCategory))
      errors.push({ field: 'category', message: `Must be one of: ${SOP_CATEGORIES.join(', ')}` })
  }
  if (!partial || b.content !== undefined) {
    if (typeof b.content !== 'string' || b.content.trim().length === 0)
      errors.push({ field: 'content', message: 'Required' })
  }
  if (b.order !== undefined && (typeof b.order !== 'number' || !Number.isInteger(b.order)))
    errors.push({ field: 'order', message: 'Must be an integer when provided' })
  return errors
}

// POST /api/sops — owner/admin only.
sopRouter.post('/', requireManager, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const errors = validateSOPBody(b, false)
    if (errors.length > 0) return res.status(400).json({ errors })
    const sop = await sopService.create(req.user!.bakeryId, req.user!.userId, {
      title: (b.title as string).trim(),
      category: b.category as SOPCategory,
      content: b.content as string,
      order: b.order as number | undefined,
    })
    res.status(201).json(sop)
  } catch (err) {
    next(err)
  }
})

// PATCH /api/sops/:id — owner/admin only.
sopRouter.patch('/:id', requireManager, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const errors = validateSOPBody(b, true)
    if (errors.length > 0) return res.status(400).json({ errors })
    const sop = await sopService.update(req.params.id, req.user!.bakeryId, {
      title: typeof b.title === 'string' ? b.title.trim() : undefined,
      category: b.category as SOPCategory | undefined,
      content: b.content as string | undefined,
      order: b.order as number | undefined,
    })
    res.json(sop)
  } catch (err) {
    if (err instanceof SOPNotFoundError) return res.status(404).json({ error: err.message })
    next(err)
  }
})

// DELETE /api/sops/:id — archive, owner only.
sopRouter.delete('/:id', requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    await sopService.archive(req.params.id, req.user!.bakeryId)
    res.status(204).send()
  } catch (err) {
    if (err instanceof SOPNotFoundError) return res.status(404).json({ error: err.message })
    next(err)
  }
})
