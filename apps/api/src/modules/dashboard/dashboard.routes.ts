import { Router, type NextFunction, type Request, type Response } from 'express'
import { requireAuth } from '../auth/auth.middleware.js'
import { dashboardService } from './dashboard.service.js'

export const dashboardRouter = Router()

dashboardRouter.get('/summary', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const summary = await dashboardService.getWeekSummary(req.user!.bakeryId)
    res.json(summary)
  } catch (err) {
    next(err)
  }
})

dashboardRouter.get('/production', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const summary = await dashboardService.getProductionSummary(req.user!.bakeryId)
    res.json(summary)
  } catch (err) {
    next(err)
  }
})

dashboardRouter.get('/alerts', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const alerts = await dashboardService.getAlerts(req.user!.bakeryId)
    res.json(alerts)
  } catch (err) {
    next(err)
  }
})
