import { Router, type NextFunction, type Request, type Response } from 'express'
import { requireAuth } from '../auth/index.js'
import { notificationsService } from './notifications.service.js'

// Public router — GET /api/notifications/vapid-key needs no auth (the browser
// fetches it before subscribing).
export const notificationsPublicRouter = Router()

notificationsPublicRouter.get('/vapid-key', (_req: Request, res: Response) => {
  res.json({ publicKey: notificationsService.vapidPublicKey })
})

// Authenticated router — subscription management.
export const notificationsRouter = Router()

notificationsRouter.post('/subscribe', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    if (
      typeof b.endpoint !== 'string' ||
      typeof b.p256dh !== 'string' ||
      typeof b.auth !== 'string' ||
      b.endpoint.length === 0
    ) {
      return res.status(400).json({ errors: [{ field: 'subscription', message: 'endpoint, p256dh and auth are required' }] })
    }
    await notificationsService.savePushSubscription(req.user!.userId, req.user!.bakeryId, {
      endpoint: b.endpoint,
      p256dh: b.p256dh,
      auth: b.auth,
      userAgent: typeof b.userAgent === 'string' ? b.userAgent : undefined,
    })
    res.status(201).json({ subscribed: true })
  } catch (err) {
    next(err)
  }
})

notificationsRouter.delete('/subscribe', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const endpoint = typeof b.endpoint === 'string' ? b.endpoint : undefined
    if (endpoint) {
      await notificationsService.removePushSubscription(endpoint)
    } else {
      // No endpoint supplied — clear all of this user's subscriptions.
      const { prisma } = await import('../../lib/prisma.js')
      await prisma.pushSubscription.deleteMany({ where: { userId: req.user!.userId } })
    }
    res.status(204).send()
  } catch (err) {
    next(err)
  }
})
