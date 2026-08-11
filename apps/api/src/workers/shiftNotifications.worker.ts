import { Worker, type Job } from 'bullmq'
import type { ShiftNotificationType } from '@bakeryops/shared'
import { SHIFT_NOTIFICATIONS_QUEUE } from '../lib/queues.js'
import { prisma } from '../lib/prisma.js'
import { whatsappService } from '../modules/whatsapp/index.js'
import { notificationsService } from '../modules/notifications/index.js'
import { redisSubscriber } from '../lib/redis.js'

interface ShiftNotificationJobData {
  assignmentId: string
  userId: string
  bakeryId: string
  type: ShiftNotificationType
  shiftName: string
  shiftStart: string
  shiftEnd: string
  staffName: string
  staffWhatsApp?: string
  productionDate: string
}

function buildMessage(data: ShiftNotificationJobData): string {
  const { type, staffName, shiftName, shiftStart, shiftEnd, productionDate } = data

  if (type === 'shift_reminder') {
    return `Hi ${staffName}, your ${shiftName} shift starts at ${shiftStart} tonight (${productionDate}). Please clock in when you arrive at the bakery. — Wazobia Bakery`
  }
  if (type === 'clockout_reminder') {
    return `Hi ${staffName}, your ${shiftName} shift ends at ${shiftEnd}. Please complete your end of shift checklist and clock out before leaving. — Wazobia Bakery`
  }
  if (type === 'checklist_reminder') {
    return `Hi ${staffName}, your shift has ended. Don't forget:\n\n• Return all tools to correct location\n• Lock both doors\n• Switch off lights\n• Set internal temperature\n• Sweep and mop floor\n• Wipe flour from cabinet\n• Empty trash\n• Switch off mixer\n\n— Wazobia Bakery`
  }
  return ''
}

export const shiftNotificationWorker = new Worker<ShiftNotificationJobData>(
  SHIFT_NOTIFICATIONS_QUEUE,
  async (job: Job<ShiftNotificationJobData>) => {
    const data = job.data
    try {
      const message = buildMessage(data)
      if (!message) throw new Error(`Unknown notification type: ${data.type}`)

      // WhatsApp (no-ops/logs while creds are placeholders).
      if (data.staffWhatsApp) {
        await whatsappService.sendMessage(data.staffWhatsApp, message)
      }

      // Push + audit log.
      const pushTitle =
        data.type === 'shift_reminder'
          ? '⏰ Shift starting soon'
          : data.type === 'clockout_reminder'
            ? '🕐 Shift ending soon'
            : '✅ End of shift checklist'

      await notificationsService.sendToUser(data.userId, data.bakeryId, {
        type: data.type,
        title: pushTitle,
        body: message,
        url: data.type === 'checklist_reminder' ? '/wholesale/staff?tab=sops' : '/wholesale/staff?tab=clock',
      })

      if (job.id) {
        await prisma.shiftNotificationJob.updateMany({
          where: { bullJobId: job.id },
          data: { status: 'sent', sentAt: new Date() },
        })
      }
    } catch (error) {
      if (job.id) {
        await prisma.shiftNotificationJob
          .updateMany({ where: { bullJobId: job.id }, data: { status: 'failed' } })
          .catch(() => {})
      }
      throw error
    }
  },
  // The worker blocks on Redis (BRPOPLPUSH) and must survive reconnects, so it
  // runs on the buffering connection — never the producer's fail-fast one, whose
  // whole purpose is to reject rather than wait.
  { connection: redisSubscriber },
)

shiftNotificationWorker.on('ready', () => {
  console.log('[worker] shift-notification worker ready (listening for jobs)')
})

shiftNotificationWorker.on('error', (err) => {
  console.error('[worker] shift-notification worker error:', err.message)
})

shiftNotificationWorker.on('failed', (job, err) => {
  console.error(`[worker] shift notification failed for job ${job?.id}:`, err)
})
