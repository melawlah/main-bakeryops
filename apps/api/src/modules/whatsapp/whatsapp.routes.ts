import { Router, type NextFunction, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import { requireOwner } from '../auth/index.js'
import { SEEDED_BAKERY_ID } from '../../config/seeded-bakery.js'
import { WhatsAppMessageNotFoundError, whatsappService } from './whatsapp.service.js'

// --- Webhook router (no auth — Meta calls these directly) ---
export const whatsappWebhookRouter = Router()

// Meta sends bursts; keep the webhook's own limiter generous.
const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false,
})
whatsappWebhookRouter.use(webhookLimiter)

// GET /webhooks/whatsapp — verification handshake.
whatsappWebhookRouter.get('/', (req: Request, res: Response) => {
  const mode = String(req.query['hub.mode'] ?? '')
  const token = String(req.query['hub.verify_token'] ?? '')
  const challenge = String(req.query['hub.challenge'] ?? '')
  try {
    const result = whatsappService.verifyWebhook(mode, token, challenge)
    res.status(200).type('text/plain').send(result)
  } catch {
    res.status(403).json({ error: 'Verification failed' })
  }
})

// POST /webhooks/whatsapp — incoming messages.
whatsappWebhookRouter.post('/', async (req: Request, res: Response) => {
  try {
    // Signature verification: Meta signs the raw body with the app secret.
    // TODO: once real Meta credentials are in place, wire express.raw() for
    // this route (before the global express.json()) and enforce the check —
    // right now the body is already JSON-parsed and creds are placeholders,
    // so we log a mismatch but allow the request through for testing.
    if (whatsappService.whatsappConfigured()) {
      const signature = req.headers['x-hub-signature-256']
      if (!signature) {
        console.warn('[whatsapp] webhook missing signature header (allowed — enable enforcement with real creds)')
      }
    }

    // Single-tenant scaffold: attribute inbound messages to the seeded
    // bakery. TODO: resolve bakeryId from the phone_number_id in the payload
    // once multiple bakeries exist.
    const results = await whatsappService.processWebhookPayload(req.body, SEEDED_BAKERY_ID)
    // Always 200 fast so Meta doesn't retry.
    res.status(200).json({ received: true, processed: results.length })
  } catch (err) {
    console.error('[whatsapp] webhook processing error', err)
    // Still 200 — Meta retries on non-2xx, and we've logged the failure.
    res.status(200).json({ received: true })
  }
})

// --- API router (requireAuth applied at mount point) ---
export const whatsappRouter = Router()

// GET /api/whatsapp/messages?status=&clientId=
whatsappRouter.get('/messages', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined
    const clientId = typeof req.query.clientId === 'string' ? req.query.clientId : undefined
    // hasOrder=false → messages not yet linked to an order; hasOrder=true →
    // already became an order; omitted → all.
    const hasOrder =
      req.query.hasOrder === 'false' ? false : req.query.hasOrder === 'true' ? true : undefined
    res.json(await whatsappService.getMessages(req.user!.bakeryId, { status, clientId, hasOrder }))
  } catch (err) {
    next(err)
  }
})

// GET /api/whatsapp/unreviewed-count — sidebar badge / dashboard alert.
whatsappRouter.get('/unreviewed-count', async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await whatsappService.getUnreviewedCount(req.user!.bakeryId))
  } catch (err) {
    next(err)
  }
})

// GET /api/whatsapp/messages/:id
whatsappRouter.get('/messages/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const message = await whatsappService.getMessageById(req.params.id, req.user!.bakeryId)
    if (!message) return res.status(404).json({ error: `WhatsApp message ${req.params.id} not found` })
    res.json(message)
  } catch (err) {
    next(err)
  }
})

// POST /api/whatsapp/messages/:id/review — mark reviewed/resolved. Optional
// body { status?, parsedOrderId? } lets the "create order from message" flow
// flip the message to ORDER_CREATED and link the new order.
whatsappRouter.post('/messages/:id/review', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const status = typeof b.status === 'string' ? b.status : undefined
    const parsedOrderId = typeof b.parsedOrderId === 'string' ? b.parsedOrderId : undefined
    res.json(await whatsappService.markAsReviewed(req.params.id, req.user!.bakeryId, { status, parsedOrderId }))
  } catch (err) {
    if (err instanceof WhatsAppMessageNotFoundError) return res.status(404).json({ error: err.message })
    next(err)
  }
})

// POST /api/whatsapp/send — send a message (owner-only).
whatsappRouter.post('/send', requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    if (typeof b.to !== 'string' || b.to.trim().length === 0) {
      return res.status(400).json({ errors: [{ field: 'to', message: 'Must be a non-empty string' }] })
    }
    if (typeof b.body !== 'string' || b.body.trim().length === 0) {
      return res.status(400).json({ errors: [{ field: 'body', message: 'Must be a non-empty string' }] })
    }
    res.json(await whatsappService.sendMessage(b.to.trim(), b.body.trim()))
  } catch (err) {
    next(err)
  }
})
