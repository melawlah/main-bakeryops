import { PrismaClient } from '@prisma/client'

// Stashing the client on `globalThis` in dev survives `tsx watch`
// hot-reloading this module — without it, every reload would create a new
// PrismaClient (and a new connection pool) on top of the old one, which is
// a known way to exhaust Postgres's connection limit in Node. Production
// doesn't hot-reload, so it skips the global and just uses one instance
// for the process lifetime.
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const prisma = globalForPrisma.prisma ?? new PrismaClient()

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma
}
