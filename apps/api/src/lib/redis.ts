import { Redis } from 'ioredis'

// Shared ioredis connection for BullMQ (queue + worker). maxRetriesPerRequest
// must be null for BullMQ. If Redis is unreachable, ioredis keeps retrying in
// the background and logs errors — it never throws at import time, so the API
// stays up even without Redis (shift-notification scheduling then no-ops; see
// shiftNotifications.service).
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379'

export const redis = new Redis(redisUrl, {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
})

redis.on('error', (err) => {
  // Throttle-free: BullMQ/ioredis can emit these frequently when Redis is down.
  console.error('[redis] connection error:', err.message)
})

redis.on('connect', () => {
  console.log('[redis] connected')
})
