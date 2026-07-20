import type { TokenPayload } from '../modules/auth/auth.service.js'

// Augments Express's Request type so req.user is typed everywhere once
// requireAuth (see modules/auth/auth.middleware.ts) has run.
declare global {
  namespace Express {
    interface Request {
      user?: TokenPayload
    }
  }
}

export {}
