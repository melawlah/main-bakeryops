import { Router, type NextFunction, type Request, type Response } from 'express'
import { requireOwner } from '../auth/auth.middleware.js'
import { bakeryService } from './bakery.service.js'

const CURRENCIES = ['CAD', 'USD', 'GBP', 'EUR']

interface FieldError {
  field: string
  message: string
}

export const bakeryRouter = Router()

// GET /api/bakery/profile — name, currency, premix summary.
bakeryRouter.get('/profile', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const profile = await bakeryService.getProfile(req.user!.bakeryId)
    res.json(profile)
  } catch (err) {
    next(err)
  }
})

// PATCH /api/bakery/profile — update name and/or default currency.
bakeryRouter.patch('/profile', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const errors: FieldError[] = []

    if (b.name !== undefined && (typeof b.name !== 'string' || b.name.trim().length === 0)) {
      errors.push({ field: 'name', message: 'Must be a non-empty string when provided' })
    }
    if (b.defaultCurrency !== undefined && (typeof b.defaultCurrency !== 'string' || !CURRENCIES.includes(b.defaultCurrency))) {
      errors.push({ field: 'defaultCurrency', message: `Must be one of: ${CURRENCIES.join(', ')}` })
    }
    if (errors.length > 0) {
      return res.status(400).json({ errors })
    }

    const profile = await bakeryService.updateProfile(req.user!.bakeryId, {
      name: typeof b.name === 'string' ? b.name.trim() : undefined,
      defaultCurrency: b.defaultCurrency as string | undefined,
    })
    res.json(profile)
  } catch (err) {
    next(err)
  }
})

// PATCH /api/bakery/labour-rate — owner-only; the hourly rate used to
// auto-calculate weekly labour cost from staff clock records.
bakeryRouter.patch('/labour-rate', requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    if (typeof b.labourRatePerHour !== 'number' || b.labourRatePerHour < 0 || !Number.isFinite(b.labourRatePerHour)) {
      return res.status(400).json({ errors: [{ field: 'labourRatePerHour', message: 'Must be a number ≥ 0' }] })
    }
    const profile = await bakeryService.updateLabourRate(req.user!.bakeryId, b.labourRatePerHour)
    res.json(profile)
  } catch (err) {
    next(err)
  }
})
