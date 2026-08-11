import { Queue, QueueEvents } from 'bullmq'
import { redis, redisSubscriber } from './redis.js'

// Producer side (enqueueing) uses the fail-fast connection, so an unreachable
// Redis rejects `add()` instead of hanging an HTTP request — see lib/redis.ts.
const connection = { connection: redis }

// QueueEvents is a *consumer* (it blocks on a stream read), so it belongs on the
// worker connection alongside the Worker itself.
const subscriberConnection = { connection: redisSubscriber }

// Shift-notification queue: delayed jobs that fire WhatsApp + push reminders
// before/at a staff member's assigned shift. Enqueued by
// shiftNotifications.service, processed by workers/shiftNotifications.worker.
export const SHIFT_NOTIFICATIONS_QUEUE = 'shift-notifications'

export const shiftNotificationQueue = new Queue(SHIFT_NOTIFICATIONS_QUEUE, connection)

export const shiftNotificationEvents = new QueueEvents(SHIFT_NOTIFICATIONS_QUEUE, subscriberConnection)

shiftNotificationEvents.on('completed', ({ jobId }) => {
  console.log(`[queue] shift notification job ${jobId} completed`)
})

shiftNotificationEvents.on('failed', ({ jobId, failedReason }) => {
  console.error(`[queue] shift notification job ${jobId} failed:`, failedReason)
})
