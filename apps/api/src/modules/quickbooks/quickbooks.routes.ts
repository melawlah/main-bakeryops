import crypto from 'crypto'
import { Router, type NextFunction, type Request, type Response } from 'express'
import { requireAuth, requireOwner } from '../auth/index.js'
import { QuickBooksNotConnectedError, quickbooksService } from './quickbooks.service.js'

// The OAuth `state` param carries the bakeryId (base64url JSON) + a random
// nonce for CSRF hardening. NOTE: the nonce isn't yet stored/verified
// server-side (single-tenant scaffold) — see CLAUDE.md TODO.
function encodeStateParam(bakeryId: string): string {
  const payload = { bakeryId, nonce: crypto.randomBytes(16).toString('hex') }
  return Buffer.from(JSON.stringify(payload)).toString('base64url')
}
function decodeStateParam(state: string): string {
  const payload = JSON.parse(Buffer.from(state, 'base64url').toString()) as { bakeryId: string }
  return payload.bakeryId
}

// --- Public router (QuickBooks redirects to /callback with no auth header) ---
export const quickbooksPublicRouter = Router()

quickbooksPublicRouter.get('/callback', async (req: Request, res: Response) => {
  const { code, realmId, state } = req.query
  const appUrl = process.env.APP_URL ?? 'http://localhost:5173'
  try {
    if (typeof state !== 'string' || typeof code !== 'string' || typeof realmId !== 'string') {
      throw new Error('Missing code/realmId/state')
    }
    const bakeryId = decodeStateParam(state)
    await quickbooksService.handleCallback(bakeryId, code, realmId)
    res.redirect(`${appUrl}/wholesale/settings?tab=integrations&qb=connected`)
  } catch (err) {
    console.error('[quickbooks] callback failed', err)
    res.redirect(`${appUrl}/wholesale/settings?tab=integrations&qb=error`)
  }
})

// --- Authenticated API router ---
export const quickbooksRouter = Router()

// GET /api/quickbooks/status — connection status (any authenticated user).
quickbooksRouter.get('/status', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await quickbooksService.getConnectionStatus(req.user!.bakeryId))
  } catch (err) {
    next(err)
  }
})

// GET /api/quickbooks/connect — the OAuth URL to redirect the browser to.
quickbooksRouter.get('/connect', requireAuth, requireOwner, (req: Request, res: Response) => {
  const state = encodeStateParam(req.user!.bakeryId)
  res.json({ url: quickbooksService.getAuthUrl(state) })
})

// POST /api/quickbooks/disconnect
quickbooksRouter.post('/disconnect', requireAuth, requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    await quickbooksService.disconnect(req.user!.bakeryId)
    res.json({ disconnected: true })
  } catch (err) {
    next(err)
  }
})

// POST /api/quickbooks/invoices/:orderId — create an invoice for an order.
quickbooksRouter.post('/invoices/:orderId', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await quickbooksService.createInvoice(req.user!.bakeryId, req.params.orderId))
  } catch (err) {
    if (err instanceof QuickBooksNotConnectedError) return res.status(400).json({ error: err.message })
    if (err instanceof Error) return res.status(400).json({ error: err.message })
    next(err)
  }
})

// POST /api/quickbooks/invoices/:orderId/sync — refresh payment status.
quickbooksRouter.post('/invoices/:orderId/sync', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await quickbooksService.syncPaymentStatus(req.user!.bakeryId, req.params.orderId))
  } catch (err) {
    if (err instanceof QuickBooksNotConnectedError) return res.status(400).json({ error: err.message })
    if (err instanceof Error) return res.status(400).json({ error: err.message })
    next(err)
  }
})

// POST /api/quickbooks/sync-all — refresh every unpaid invoice.
quickbooksRouter.post('/sync-all', requireAuth, requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await quickbooksService.syncAllPayments(req.user!.bakeryId))
  } catch (err) {
    if (err instanceof QuickBooksNotConnectedError) return res.status(400).json({ error: err.message })
    next(err)
  }
})

// GET /api/quickbooks/payroll/export?periodStart=&periodEnd= — generate + save
// a payroll CSV (returns the summary + csvContent for a client-side download).
quickbooksRouter.get('/payroll/export', requireAuth, requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { periodStart, periodEnd } = req.query
    if (typeof periodStart !== 'string' || Number.isNaN(Date.parse(periodStart))) {
      return res.status(400).json({ errors: [{ field: 'periodStart', message: 'Must be a valid ISO date' }] })
    }
    if (typeof periodEnd !== 'string' || Number.isNaN(Date.parse(periodEnd))) {
      return res.status(400).json({ errors: [{ field: 'periodEnd', message: 'Must be a valid ISO date' }] })
    }
    const summary = await quickbooksService.generatePayrollExport(
      req.user!.bakeryId,
      req.user!.userId,
      new Date(periodStart),
      new Date(periodEnd),
    )
    res.json(summary)
  } catch (err) {
    next(err)
  }
})

// GET /api/quickbooks/payroll/exports — previous exports (metadata only).
quickbooksRouter.get('/payroll/exports', requireAuth, requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await quickbooksService.getExports(req.user!.bakeryId))
  } catch (err) {
    next(err)
  }
})

// GET /api/quickbooks/payroll/exports/:id/download — re-download a saved CSV.
quickbooksRouter.get('/payroll/exports/:id/download', requireAuth, requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const record = await quickbooksService.getExportFile(req.user!.bakeryId, req.params.id)
    if (!record) return res.status(404).json({ error: 'Export not found' })
    res.setHeader('Content-Type', 'text/csv')
    res.setHeader('Content-Disposition', `attachment; filename="payroll-${req.params.id}.csv"`)
    res.send(record.fileContent)
  } catch (err) {
    next(err)
  }
})

// GET /api/quickbooks/logs — recent QuickBooks action log.
quickbooksRouter.get('/logs', requireAuth, requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await quickbooksService.getLogs(req.user!.bakeryId))
  } catch (err) {
    next(err)
  }
})
