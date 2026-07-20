import type { NextFunction, Request, Response } from 'express'
// jsonwebtoken is CJS — TokenExpiredError isn't a real named ESM export at
// runtime even though the types allow importing it that way, so it has to
// come off the default import instead.
import jwt from 'jsonwebtoken'
import type { UserRole } from '@bakeryops/shared'
import { authService } from './auth.service.js'

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization
  const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : undefined

  if (!token) {
    res.status(401).json({ error: 'Unauthorised' })
    return
  }

  try {
    req.user = await authService.verifyToken(token)
    next()
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      res.status(401).json({ error: 'Session expired' })
      return
    }
    res.status(401).json({ error: 'Unauthorised' })
  }
}

// Must run after requireAuth in the middleware chain — relies on
// req.user already being set.
export function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role as UserRole)) {
      res.status(403).json({ error: 'Forbidden' })
      return
    }
    next()
  }
}

export const requireOwner = requireRole('OWNER')
