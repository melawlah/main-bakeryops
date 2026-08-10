import { Router, type NextFunction, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import type { PortalVariant, UserRole } from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'
import {
  authService,
  CANNOT_DEACTIVATE_SELF_MESSAGE,
  EMAIL_IN_USE_MESSAGE,
  USER_NOT_FOUND_MESSAGE,
} from './auth.service.js'
import { requireAuth, requireOwner } from './auth.middleware.js'

const INVALID_CREDENTIALS_MESSAGE = 'Invalid email or password'

const USER_ROLES: UserRole[] = ['OWNER', 'ADMIN', 'STAFF', 'DRIVER']
const PORTAL_VARIANTS: PortalVariant[] = ['retail', 'wholesale']
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface FieldError {
  field: string
  message: string
}

// Stricter than the global rate limiter (see index.ts) — these endpoints
// are the ones credential-stuffing/enumeration attacks actually target.
const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again later.' },
})

const forgotPasswordRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Try again later.' },
})

function isValidPassword(password: string): boolean {
  return password.length >= 8 && /[A-Z]/.test(password) && /[0-9]/.test(password)
}

export const authRouter = Router()

authRouter.post('/login', loginRateLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email, password, rememberMe } = (req.body ?? {}) as Record<string, unknown>

    if (typeof email !== 'string' || !email || typeof password !== 'string' || !password) {
      return res.status(401).json({ error: INVALID_CREDENTIALS_MESSAGE })
    }

    const result = await authService.login(email, password, rememberMe === true)
    res.status(200).json(result)
  } catch (err) {
    if (err instanceof Error && err.message === INVALID_CREDENTIALS_MESSAGE) {
      return res.status(401).json({ error: INVALID_CREDENTIALS_MESSAGE })
    }
    next(err)
  }
})

authRouter.post(
  '/forgot-password',
  forgotPasswordRateLimiter,
  (req: Request, res: Response) => {
    const { email } = (req.body ?? {}) as Record<string, unknown>

    // Fire and forget — the response must not wait on (or vary in timing
    // with) whether the email exists or the send succeeds, since either
    // would leak that information to the caller.
    if (typeof email === 'string' && email) {
      authService.forgotPassword(email).catch((err) => {
        console.error('[auth.routes:forgot-password]', err)
      })
    }

    res.status(200).json({ message: 'If that email exists you will receive a reset link shortly' })
  },
)

authRouter.post('/reset-password', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { token, newPassword } = (req.body ?? {}) as Record<string, unknown>

    if (typeof token !== 'string' || !token) {
      return res.status(400).json({ errors: [{ field: 'token', message: 'Must be a non-empty string' }] })
    }
    if (typeof newPassword !== 'string' || !isValidPassword(newPassword)) {
      return res.status(400).json({
        errors: [
          {
            field: 'newPassword',
            message: 'Must be at least 8 characters and include one uppercase letter and one number',
          },
        ],
      })
    }

    await authService.resetPassword(token, newPassword)
    res.status(200).json({ message: 'Password updated successfully' })
  } catch (err) {
    if (err instanceof Error && err.message === 'Reset link is invalid or has expired') {
      return res.status(400).json({ error: err.message })
    }
    next(err)
  }
})

authRouter.get('/me', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Fresh fetch, not just the token payload — role/portalVariant could
    // have changed since the token was issued.
    const user = await prisma.user.findUnique({ where: { id: req.user?.userId } })
    if (!user) {
      return res.status(401).json({ error: 'Unauthorised' })
    }

    res.status(200).json({
      id: user.id,
      name: user.name,
      preferredName: user.preferredName ?? undefined,
      email: user.email,
      role: user.role,
      bakeryId: user.bakeryId,
      portalVariant: user.portalVariant,
    })
  } catch (err) {
    next(err)
  }
})

// GET /api/auth/users — list team members for the bakery.
authRouter.get('/users', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const team = await authService.listTeam(req.user!.bakeryId)
    res.json(team)
  } catch (err) {
    next(err)
  }
})

// POST /api/auth/invite — create a user + email temporary credentials.
authRouter.post('/invite', requireAuth, requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const errors: FieldError[] = []

    if (typeof b.name !== 'string' || b.name.trim().length === 0) {
      errors.push({ field: 'name', message: 'Must be a non-empty string' })
    }
    if (typeof b.email !== 'string' || !EMAIL_RE.test(b.email)) {
      errors.push({ field: 'email', message: 'Must be a valid email address' })
    }
    if (typeof b.role !== 'string' || !USER_ROLES.includes(b.role as UserRole)) {
      errors.push({ field: 'role', message: `Must be one of: ${USER_ROLES.join(', ')}` })
    }
    if (typeof b.portalVariant !== 'string' || !PORTAL_VARIANTS.includes(b.portalVariant as PortalVariant)) {
      errors.push({ field: 'portalVariant', message: `Must be one of: ${PORTAL_VARIANTS.join(', ')}` })
    }
    if (errors.length > 0) {
      return res.status(400).json({ errors })
    }

    // req.user is the inviter — used only for the email's "added by" line.
    const inviter = await prisma.user.findUnique({ where: { id: req.user!.userId } })
    const inviterName = inviter?.preferredName ?? inviter?.name.split(' ')[0] ?? 'A team owner'

    const member = await authService.inviteUser(req.user!.bakeryId, inviterName, {
      name: (b.name as string).trim(),
      email: (b.email as string).trim().toLowerCase(),
      role: b.role as UserRole,
      portalVariant: b.portalVariant as PortalVariant,
      whatsappNumber: typeof b.whatsappNumber === 'string' && b.whatsappNumber.trim() ? b.whatsappNumber.trim() : undefined,
    })
    res.status(201).json(member)
  } catch (err) {
    if (err instanceof Error && err.message === EMAIL_IN_USE_MESSAGE) {
      return res.status(409).json({ error: err.message })
    }
    next(err)
  }
})

// PATCH /api/auth/users/:id — update editable fields (name, email, WhatsApp
// number). Each field is optional; only those present in the body are changed.
authRouter.patch('/users/:id', requireAuth, requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const errors: FieldError[] = []

    if (b.whatsappNumber !== undefined && b.whatsappNumber !== null && typeof b.whatsappNumber !== 'string') {
      errors.push({ field: 'whatsappNumber', message: 'Must be a string or null' })
    }
    if (b.name !== undefined && (typeof b.name !== 'string' || b.name.trim().length === 0)) {
      errors.push({ field: 'name', message: 'Must be a non-empty string' })
    }
    if (b.email !== undefined && (typeof b.email !== 'string' || !EMAIL_RE.test(b.email))) {
      errors.push({ field: 'email', message: 'Must be a valid email address' })
    }
    if (errors.length > 0) {
      return res.status(400).json({ errors })
    }

    const whatsappNumber =
      b.whatsappNumber === null || b.whatsappNumber === '' ? null : (b.whatsappNumber as string | undefined)
    const member = await authService.updateUser(req.params.id, req.user!.bakeryId, {
      whatsappNumber: whatsappNumber?.trim() ?? whatsappNumber,
      ...(b.name !== undefined ? { name: (b.name as string).trim() } : {}),
      ...(b.email !== undefined ? { email: (b.email as string).trim().toLowerCase() } : {}),
    })
    res.json(member)
  } catch (err) {
    if (err instanceof Error && err.message === USER_NOT_FOUND_MESSAGE) {
      return res.status(404).json({ error: err.message })
    }
    if (err instanceof Error && err.message === EMAIL_IN_USE_MESSAGE) {
      return res.status(409).json({ error: err.message })
    }
    next(err)
  }
})

// PATCH /api/auth/users/:id/role — change a team member's role.
authRouter.patch('/users/:id/role', requireAuth, requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { role } = (req.body ?? {}) as Record<string, unknown>
    if (typeof role !== 'string' || !USER_ROLES.includes(role as UserRole)) {
      return res.status(400).json({ errors: [{ field: 'role', message: `Must be one of: ${USER_ROLES.join(', ')}` }] })
    }
    const member = await authService.updateUserRole(req.params.id, req.user!.bakeryId, role as UserRole)
    res.json(member)
  } catch (err) {
    if (err instanceof Error && err.message === USER_NOT_FOUND_MESSAGE) {
      return res.status(404).json({ error: err.message })
    }
    next(err)
  }
})

// PATCH /api/auth/users/:id/deactivate — soft-deactivate a team member.
authRouter.patch(
  '/users/:id/deactivate',
  requireAuth,
  requireOwner,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const member = await authService.deactivateUser(req.params.id, req.user!.bakeryId, req.user!.userId)
      res.json(member)
    } catch (err) {
      if (err instanceof Error && err.message === CANNOT_DEACTIVATE_SELF_MESSAGE) {
        return res.status(400).json({ error: err.message })
      }
      if (err instanceof Error && err.message === USER_NOT_FOUND_MESSAGE) {
        return res.status(404).json({ error: err.message })
      }
      next(err)
    }
  },
)
