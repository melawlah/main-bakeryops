import { Redis } from 'ioredis'

// TWO connections, deliberately configured differently.
//
// This is the fix for a live production incident: assigning a shift hung
// forever. The DB row was written, then `shiftNotificationQueue.add()` never
// resolved, so the HTTP response never came and the UI sat on "Assigning…"
// until a reload (which showed the assignment, because the write had landed).
//
// Cause: with `maxRetriesPerRequest: null` (mandatory for BullMQ) ioredis stops
// failing commands after N retries, and its default `enableOfflineQueue: true`
// buffers commands *indefinitely* while disconnected. A command issued against
// an unreachable Redis therefore neither succeeds nor rejects — it just waits.
// Wrapping the call in try/catch cannot help: there is nothing to catch.
//
//   producer  -> enableOfflineQueue: false  => add() REJECTS at once when down,
//                                              so a request can never hang on it
//   worker    -> enableOfflineQueue: true   => keeps buffering/reconnecting,
//                                              which is what a background
//                                              consumer should do across blips
//
// They are also separate sockets because BullMQ's worker issues *blocking*
// commands (BRPOPLPUSH etc.) that would otherwise stall the producer's socket.
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379'

// Log where we're pointing, with any password stripped — an unreachable or
// wrong REDIS_URL is invisible otherwise, and was exactly the production
// failure mode here.
function describeTarget(url: string): string {
  try {
    const parsed = new URL(url)
    return `${parsed.protocol}//${parsed.hostname}:${parsed.port || '6379'}`
  } catch {
    return '(unparseable REDIS_URL)'
  }
}

const BASE_OPTIONS = {
  // Required by BullMQ.
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
} as const

export const redis = new Redis(redisUrl, {
  ...BASE_OPTIONS,
  // The whole point: fail fast rather than queue forever.
  enableOfflineQueue: false,
})

export const redisSubscriber = new Redis(redisUrl, {
  ...BASE_OPTIONS,
  enableOfflineQueue: true,
})

function wire(client: Redis, label: string) {
  client.on('connect', () => console.log(`[redis:${label}] connected → ${describeTarget(redisUrl)}`))
  client.on('ready', () => console.log(`[redis:${label}] ready`))
  client.on('error', (err) => console.error(`[redis:${label}] error:`, err.message))
  client.on('close', () => console.warn(`[redis:${label}] connection closed`))
}

wire(redis, 'producer')
wire(redisSubscriber, 'worker')

console.log(`[redis] target ${describeTarget(redisUrl)}`)

// Exposed on /health so Redis reachability is checkable from outside the
// container — this incident was undiagnosable without reading Railway logs.
export function redisStatus(): { producer: string; worker: string; target: string } {
  return { producer: redis.status, worker: redisSubscriber.status, target: describeTarget(redisUrl) }
}
