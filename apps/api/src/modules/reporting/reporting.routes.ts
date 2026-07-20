import { Router, type NextFunction, type Request, type Response } from 'express'
import { reportingService } from './reporting.service.js'

function parseWeekOf(value: unknown): Date | null {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return null
  return new Date(value)
}

export const reportingRouter = Router()

// GET /api/reporting/week?weekOf= — saved report, or null.
reportingRouter.get('/week', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const weekOf = parseWeekOf(req.query.weekOf)
    if (!weekOf) return res.status(400).json({ errors: [{ field: 'weekOf', message: 'Must be a valid ISO date' }] })
    res.json(await reportingService.getSavedReport(req.user!.bakeryId, weekOf))
  } catch (err) {
    next(err)
  }
})

// POST /api/reporting/week/generate?weekOf= — generate/regenerate + save.
reportingRouter.post('/week/generate', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const weekOf = parseWeekOf(req.query.weekOf)
    if (!weekOf) return res.status(400).json({ errors: [{ field: 'weekOf', message: 'Must be a valid ISO date' }] })
    res.json(await reportingService.generateReport(req.user!.bakeryId, weekOf))
  } catch (err) {
    next(err)
  }
})

// GET /api/reporting/labour?weekOf= — auto-calculated weekly labour cost
// (total + per-staff breakdown) from clock records, for the P&L Labour
// section's expanded view.
reportingRouter.get('/labour', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const weekOf = parseWeekOf(req.query.weekOf)
    if (!weekOf) return res.status(400).json({ errors: [{ field: 'weekOf', message: 'Must be a valid ISO date' }] })
    res.json(await reportingService.calculateLabourCost(req.user!.bakeryId, weekOf))
  } catch (err) {
    next(err)
  }
})

// GET /api/reporting/inventory-suggestions — AI threshold suggestions.
reportingRouter.get('/inventory-suggestions', async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await reportingService.getInventoryThresholdSuggestions(req.user!.bakeryId))
  } catch (err) {
    next(err)
  }
})

// POST /api/reporting/email?weekOf= — email the saved report to owners.
reportingRouter.post('/email', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const weekOf = parseWeekOf(req.query.weekOf)
    if (!weekOf) return res.status(400).json({ errors: [{ field: 'weekOf', message: 'Must be a valid ISO date' }] })
    res.json(await reportingService.emailReport(req.user!.bakeryId, weekOf))
  } catch (err) {
    if (err instanceof Error && /No report|No owners/.test(err.message)) {
      return res.status(400).json({ error: err.message })
    }
    next(err)
  }
})
