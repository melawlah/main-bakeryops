import type { VapidKeyResult } from '@bakeryops/shared'
import { apiClient } from './api'

// The VAPID application server key must be supplied to pushManager.subscribe
// as a Uint8Array — convert the URL-safe base64 public key.
function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  // Back the array with a plain ArrayBuffer so it satisfies BufferSource
  // (applicationServerKey rejects the SharedArrayBuffer-possible default).
  const output = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i)
  return output
}

async function getVapidKey(): Promise<string> {
  // Prefer the build-time env; fall back to the API (kept in sync server-side).
  const envKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined
  if (envKey) return envKey
  const res = await apiClient.get<VapidKeyResult>('/api/notifications/vapid-key')
  return res.publicKey
}

function supported(): boolean {
  return 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window
}

async function requestPermission(): Promise<boolean> {
  if (!supported()) return false
  const permission = await Notification.requestPermission()
  return permission === 'granted'
}

async function subscribe(): Promise<boolean> {
  try {
    if (!(await requestPermission())) return false
    const registration = await navigator.serviceWorker.ready
    const vapidKey = await getVapidKey()
    if (!vapidKey) return false

    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidKey),
    })

    const json = subscription.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } }
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return false

    await apiClient.post('/api/notifications/subscribe', {
      endpoint: json.endpoint,
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
      userAgent: navigator.userAgent,
    })
    return true
  } catch (err) {
    console.error('Push subscription failed:', err)
    return false
  }
}

async function unsubscribe(): Promise<void> {
  if (!supported()) return
  const registration = await navigator.serviceWorker.ready
  const subscription = await registration.pushManager.getSubscription()
  if (subscription) {
    const endpoint = subscription.endpoint
    await subscription.unsubscribe()
    await apiClient.delete('/api/notifications/subscribe').catch(() => {})
    void endpoint
  }
}

async function isSubscribed(): Promise<boolean> {
  if (!supported()) return false
  try {
    const registration = await navigator.serviceWorker.ready
    const subscription = await registration.pushManager.getSubscription()
    return !!subscription
  } catch {
    return false
  }
}

export const notificationsLib = {
  supported,
  requestPermission,
  subscribe,
  unsubscribe,
  isSubscribed,
}
