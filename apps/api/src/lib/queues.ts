import { Queue, QueueEvents } from 'bullmq'
import { redis } from './redis.js'

const connection = { connection: redis }

// Shift-notification queue: delayed jobs that fire WhatsApp + push reminders
// before/at a staff member's assigned shift. Enqueued by
// shiftNotifications.service, processed by workers/shiftNotifications.worker.
export const SHIFT_NOTIFICATIONS_QUEUE = 'shift-notifications'

export const shiftNotificationQueue = new Queue(SHIFT_NOTIFICATIONS_QUEUE, connection)

export const shiftNotificationEvents = new QueueEvents(SHIFT_NOTIFICATIONS_QUEUE, connection)

shiftNotificationEvents.on('completed', ({ jobId }) => {
  console.log(`[queue] shift notification job ${jobId} completed`)
})

shiftNotificationEvents.on('failed', ({ jobId, failedReason }) => {
  console.error(`[queue] shift notification job ${jobId} failed:`, failedReason)
})
