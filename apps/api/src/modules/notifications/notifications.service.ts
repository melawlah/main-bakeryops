import webpush from 'web-push'
import type { NotificationPayload, PushSubscriptionDTO } from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'

// VAPID keys are required for web push. Configure once at module load if
// present; if they're absent, push simply no-ops (logged) rather than
// crashing the API — WhatsApp alerts and notification logging still work.
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY
const VAPID_EMAIL = process.env.VAPID_EMAIL ?? 'admin@wazobiabakery.com'
const pushConfigured = Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY)

if (pushConfigured) {
  webpush.setVapidDetails(`mailto:${VAPID_EMAIL}`, VAPID_PUBLIC_KEY!, VAPID_PRIVATE_KEY!)
}

async function sendPush(userId: string, bakeryId: string, payload: NotificationPayload) {
  if (!pushConfigured) {
    console.log(`[notifications] push skipped (VAPID not configured) → user ${userId}: ${payload.title}`)
    return
  }
  const subscriptions = await prisma.pushSubscription.findMany({ where: { userId, bakeryId } })
  const pushPayload = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url ?? '/wholesale',
    data: payload.data,
  })

  for (const sub of subscriptions) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        pushPayload,
      )
    } catch (err) {
      // 404/410 → the subscription is dead; prune it so it isn't retried.
      const statusCode = (err as { statusCode?: number }).statusCode
      if (statusCode === 404 || statusCode === 410) {
        await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {})
      } else {
        console.error('[notifications] push send failed', err)
      }
    }
  }
}

async function sendWhatsApp(userId: string, payload: NotificationPayload) {
  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user) return

  // Owners' personal WhatsApp numbers live in env (keyed by login email) so
  // critical alerts reach them directly, separate from the client-facing
  // WhatsApp number on the User row.
  let whatsappNumber: string | undefined
  if (user.email === process.env.FUNMILOLA_EMAIL) {
    whatsappNumber = process.env.FUNMILOLA_WHATSAPP
  } else if (user.email === process.env.MOLOLUWA_EMAIL) {
    whatsappNumber = process.env.MOLOLUWA_WHATSAPP
  }
  whatsappNumber = whatsappNumber ?? user.whatsappNumber ?? undefined
  if (!whatsappNumber) return

  // Dynamic import breaks the whatsapp <-> notifications module cycle
  // (whatsapp.service imports this module for its review trigger).
  const { whatsappService } = await import('../whatsapp/index.js')
  const message = `${payload.title}\n\n${payload.body}`
  await whatsappService.sendMessage(whatsappNumber, message)
}

async function sendToUser(userId: string, bakeryId: string, payload: NotificationPayload) {
  await sendPush(userId, bakeryId, payload)
  await sendWhatsApp(userId, payload)
  await prisma.notification.create({
    data: {
      bakeryId,
      userId,
      type: payload.type,
      title: payload.title,
      body: payload.body,
      data: (payload.data ?? {}) as object,
      channel: 'both',
      status: 'SENT',
    },
  })
}

async function sendToOwners(bakeryId: string, payload: NotificationPayload) {
  const owners = await prisma.user.findMany({ where: { bakeryId, role: 'OWNER', isActive: true } })
  for (const owner of owners) {
    await sendToUser(owner.id, bakeryId, payload)
  }
}

async function savePushSubscription(userId: string, bakeryId: string, data: PushSubscriptionDTO) {
  await prisma.pushSubscription.upsert({
    where: { endpoint: data.endpoint },
    create: {
      userId,
      bakeryId,
      endpoint: data.endpoint,
      p256dh: data.p256dh,
      auth: data.auth,
      userAgent: data.userAgent,
    },
    update: { userId, bakeryId, p256dh: data.p256dh, auth: data.auth, userAgent: data.userAgent },
  })
}

async function removePushSubscription(endpoint: string) {
  await prisma.pushSubscription.deleteMany({ where: { endpoint } })
}

export const notificationsService = {
  sendToOwners,
  sendToUser,
  sendPush,
  sendWhatsApp,
  savePushSubscription,
  removePushSubscription,
  vapidPublicKey: VAPID_PUBLIC_KEY ?? '',
  pushConfigured,
}
