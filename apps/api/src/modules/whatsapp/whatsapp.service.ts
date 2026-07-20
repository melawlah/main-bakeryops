import Anthropic from '@anthropic-ai/sdk'
import type { ParsedOrderDraft, StaffMessageType } from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'
import { ordersService } from '../orders/orders.service.js'
import { notificationsService } from '../notifications/index.js'

// Flag a message for human review and notify owners. Used by every path that
// can't safely auto-create an order (no key, AI-flagged, no product match).
async function flagForReview(messageId: string, bakeryId: string, reason: string) {
  const message = await prisma.whatsAppMessage.update({
    where: { id: messageId },
    data: { status: 'REVIEW_REQUIRED', requiresReview: true, parseAttempted: true, parseError: reason },
    include: { client: true },
  })
  try {
    await notificationsService.sendToOwners(bakeryId, {
      type: 'order_needs_review',
      title: '📋 Order needs review',
      body: `A WhatsApp message from ${message.client?.name ?? message.from} couldn't be parsed automatically. Review it before production.`,
      url: '/wholesale/orders?tab=review',
      data: { messageId },
    })
  } catch (err) {
    console.error('[whatsapp] review notification failed', err)
  }
}

const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-5'

// Placeholder values seeded in .env before real Meta credentials exist.
// While any of these is still a placeholder we treat WhatsApp as "not
// configured": inbound webhooks are still processed + parsed (so the
// Messages page works with seeded/test data), but outbound sends and the
// webhook signature check are skipped rather than firing against fake creds.
function whatsappConfigured(): boolean {
  const token = process.env.WHATSAPP_ACCESS_TOKEN
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID
  return Boolean(
    token &&
      phoneId &&
      !token.startsWith('placeholder') &&
      !phoneId.startsWith('placeholder'),
  )
}

function aiClient(): Anthropic | null {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return null
  return new Anthropic({ apiKey: key })
}

// --- Webhook verification (GET handshake from Meta) ---
export function verifyWebhook(mode: string, token: string, challenge: string): string {
  if (mode === 'subscribe' && token === process.env.WHATSAPP_VERIFY_TOKEN) {
    return challenge
  }
  throw new Error('Webhook verification failed')
}

// --- Inbound message pipeline ---

interface ExtractedMessage {
  externalId?: string
  from: string
  body: string
  timestamp: Date
}

// Pull the (first) text message out of Meta's nested webhook payload shape:
// { entry: [{ changes: [{ value: { messages: [{ id, from, text: { body }, timestamp }] } }] }] }
function extractMessages(payload: unknown): ExtractedMessage[] {
  const out: ExtractedMessage[] = []
  const entries = (payload as { entry?: unknown[] })?.entry
  if (!Array.isArray(entries)) return out
  for (const entry of entries) {
    const changes = (entry as { changes?: unknown[] })?.changes
    if (!Array.isArray(changes)) continue
    for (const change of changes) {
      const messages = (change as { value?: { messages?: unknown[] } })?.value?.messages
      if (!Array.isArray(messages)) continue
      for (const m of messages) {
        const msg = m as {
          id?: string
          from?: string
          text?: { body?: string } | string
          body?: { text?: string } | string
          timestamp?: string
        }
        // Real Meta shape is `text: { body }`; also tolerate `text` as a raw
        // string, and a `body`/`body.text` variant (used by test harnesses).
        const body =
          (typeof msg.text === 'object' ? msg.text?.body : msg.text) ??
          (typeof msg.body === 'object' ? msg.body?.text : msg.body)
        if (!msg.from || !body) continue
        out.push({
          externalId: msg.id,
          from: msg.from,
          body,
          timestamp: msg.timestamp ? new Date(Number(msg.timestamp) * 1000) : new Date(),
        })
      }
    }
  }
  return out
}

// Normalize phone numbers for matching (strip everything but digits, then
// compare on the trailing 10 digits so +1 506… and 506… match).
function phoneKey(value: string): string {
  const digits = value.replace(/\D/g, '')
  return digits.slice(-10)
}

async function findClientByPhone(bakeryId: string, from: string) {
  const key = phoneKey(from)
  if (!key) return null
  const clients = await prisma.client.findMany({ where: { bakeryId } })
  return (
    clients.find(
      (c) =>
        (c.whatsappNumber && phoneKey(c.whatsappNumber) === key) ||
        (c.phone && phoneKey(c.phone) === key),
    ) ?? null
  )
}

// Entry point for a raw Meta webhook payload. Each message is routed by
// sender: staff (availability/unavailability), known client (order parsing),
// or unknown (flagged for review).
export async function processWebhookPayload(payload: unknown, bakeryId: string) {
  const messages = extractMessages(payload)
  const results = []
  for (const m of messages) {
    results.push(await processIncomingMessage(m, bakeryId))
  }
  return results
}

async function findStaffByPhone(bakeryId: string, from: string) {
  const key = phoneKey(from)
  if (!key) return null
  const staff = await prisma.user.findMany({
    where: { bakeryId, isActive: true, role: { in: ['STAFF', 'ADMIN'] } },
  })
  return staff.find((s) => s.whatsappNumber && phoneKey(s.whatsappNumber) === key) ?? null
}

async function processIncomingMessage(m: ExtractedMessage, bakeryId: string) {
  const staffMember = await findStaffByPhone(bakeryId, m.from)
  const client = staffMember ? null : await findClientByPhone(bakeryId, m.from)

  const message = await prisma.whatsAppMessage.create({
    data: {
      bakeryId,
      externalId: m.externalId ?? null,
      from: m.from,
      body: m.body,
      timestamp: m.timestamp,
      direction: 'inbound',
      status: 'RECEIVED',
      clientId: client?.id ?? null,
    },
  })

  // Staff message → availability / unavailability handling (not an order).
  if (staffMember) {
    await handleStaffWhatsAppMessage(message.id, message.from, message.body, staffMember, bakeryId)
    return prisma.whatsAppMessage.findUnique({ where: { id: message.id }, include: { client: true } })
  }

  // Known client → AI order parsing (inline; no job queue for this yet).
  if (client) {
    await parseMessageWithAI(message.id, bakeryId)
    return prisma.whatsAppMessage.findUnique({ where: { id: message.id }, include: { client: true } })
  }

  // Unknown sender → flag for a human rather than auto-parsing.
  await prisma.whatsAppMessage.update({
    where: { id: message.id },
    data: { status: 'REVIEW_REQUIRED', requiresReview: true, parseAttempted: true, parseError: 'Unknown sender' },
  })
  return prisma.whatsAppMessage.findUnique({ where: { id: message.id }, include: { client: true } })
}

async function parseMessageWithAI(messageId: string, bakeryId: string) {
  const message = await prisma.whatsAppMessage.findUnique({ where: { id: messageId }, include: { client: true } })
  if (!message) return

  const client = aiClient()
  const products = await prisma.product.findMany({ where: { bakeryId, isActive: true } })

  // No API key → cannot parse; flag for human review rather than guessing.
  if (!client) {
    await flagForReview(messageId, bakeryId, 'AI parsing unavailable (no Anthropic API key configured)')
    return
  }

  const prompt = `
You are an order parser for Wazobia Bakery in New Brunswick, Canada.
They sell: ${products.map((p) => p.name).join(', ')}.

A wholesale client sent this WhatsApp message:
"${message.body}"

Client name: ${message.client?.name ?? 'Unknown — phone: ' + message.from}

Extract the order details and respond in JSON only:
{
  "clientName": "string or null",
  "items": [
    { "productName": "exact product name from the list", "quantity": number, "confidence": "high|medium|low" }
  ],
  "notes": "any special instructions or null",
  "confidence": "high|medium|low",
  "requiresReview": boolean,
  "reviewReason": "reason if requiresReview is true, else null"
}

requiresReview should be true if:
- You cannot identify a clear product from the list
- Quantities are ambiguous
- The message is not an order at all (e.g. a cancellation or a question)
- Multiple interpretations are possible

Respond with JSON only. No preamble or explanation.
`.trim()

  try {
    const response = await client.messages.create({
      model: ANTHROPIC_MODEL,
      max_tokens: 500,
      messages: [{ role: 'user', content: prompt }],
    })
    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
    const jsonMatch = text.match(/\{[\s\S]*\}/)
    const parsed = (jsonMatch ? JSON.parse(jsonMatch[0]) : {}) as ParsedOrderDraft

    if (parsed.confidence === 'high' && !parsed.requiresReview && (parsed.items?.length ?? 0) > 0) {
      await autoCreateOrder(message.id, parsed, bakeryId)
    } else {
      await flagForReview(messageId, bakeryId, parsed.reviewReason ?? 'AI flagged this message for review')
    }
  } catch (err) {
    console.error('[whatsapp] AI parse failed', err)
    await prisma.whatsAppMessage.update({
      where: { id: messageId },
      data: {
        status: 'FAILED',
        parseAttempted: true,
        parseError: err instanceof Error ? err.message : 'Parse failed',
      },
    })
  }
}

async function autoCreateOrder(messageId: string, parsed: ParsedOrderDraft, bakeryId: string) {
  const message = await prisma.whatsAppMessage.findUnique({ where: { id: messageId } })
  if (!message) return

  const products = await prisma.product.findMany({ where: { bakeryId, isActive: true } })
  const byName = new Map(products.map((p) => [p.name.toLowerCase(), p]))

  const items = parsed.items
    .map((it) => {
      const product = byName.get(it.productName.toLowerCase())
      return product ? { productId: product.id, quantity: it.quantity } : null
    })
    .filter((x): x is { productId: string; quantity: number } => x !== null)

  // If none of the parsed products matched the catalog, don't create a
  // broken order — flag for review instead.
  if (items.length === 0) {
    await flagForReview(messageId, bakeryId, 'None of the parsed products matched the catalog')
    return
  }

  const client = message.clientId
    ? await prisma.client.findFirst({ where: { id: message.clientId, bakeryId } })
    : null

  // Status is always PENDING — an auto-parsed order is still confirmed by a
  // human on the Orders page, never auto-CONFIRMED.
  const order = await ordersService.create({
    bakeryId,
    variant: 'wholesale',
    clientId: client?.id,
    customerName: client?.name ?? parsed.clientName ?? message.from,
    customerContact: message.from,
    channel: 'whatsapp',
    notes: parsed.notes ?? undefined,
    messageBody: message.body,
    items,
  })

  await prisma.whatsAppMessage.update({
    where: { id: messageId },
    data: { status: 'ORDER_CREATED', requiresReview: false, parseAttempted: true, parsedOrderId: order.id },
  })
}

// --- Outbound send (Meta Graph API) ---
export async function sendMessage(to: string, body: string) {
  if (!whatsappConfigured()) {
    // TODO: implement message templates for outbound-initiated messages
    // (the 24-hour session window only allows free-form replies).
    console.log(`[whatsapp] send skipped (credentials not configured) → ${to}: ${body}`)
    return { sent: false, reason: 'WhatsApp credentials not configured' }
  }
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID
  const token = process.env.WHATSAPP_ACCESS_TOKEN
  try {
    const res = await fetch(`https://graph.facebook.com/v18.0/${phoneId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body } }),
    })
    if (!res.ok) {
      const detail = await res.text()
      console.error('[whatsapp] send failed', res.status, detail)
      return { sent: false, reason: `Meta API error ${res.status}` }
    }
    return { sent: true }
  } catch (err) {
    console.error('[whatsapp] send error', err)
    return { sent: false, reason: err instanceof Error ? err.message : 'send failed' }
  }
}

// --- Staff WhatsApp messages ---

type StaffUser = { id: string; name: string; preferredName: string | null }

const UNAVAILABILITY_KEYWORDS = [
  'NOT AVAILABLE',
  'WONT BE AVAILABLE',
  "WON'T BE AVAILABLE",
  'UNAVAILABLE',
  "CAN'T MAKE IT",
  'CANNOT MAKE IT',
  'NOT COMING',
  'WONT BE COMING',
  "WON'T BE COMING",
]

// Strict YES/NO for availability replies (per owner direction); a small set of
// keywords for "I'm unavailable that week"; anything else is unknown.
function classifyStaffMessage(body: string): StaffMessageType {
  if (body === 'YES') return 'availability_yes'
  if (body === 'NO') return 'availability_no'
  if (UNAVAILABILITY_KEYWORDS.some((kw) => body.includes(kw))) return 'unavailability_notice'
  return 'unknown'
}

// Ask the AI which Monday-week a free-text "I'm unavailable…" message refers
// to. Returns null if unavailable (no key/credits) or unparseable.
async function parseUnavailabilityWeek(messageBody: string): Promise<Date | null> {
  const client = aiClient()
  if (!client) return null
  try {
    const response = await client.messages.create({
      model: ANTHROPIC_MODEL,
      max_tokens: 100,
      messages: [
        {
          role: 'user',
          content: `Today is ${new Date().toISOString().split('T')[0]}.
A bakery staff member sent this message: "${messageBody}"
Extract the week they're referring to as a Monday date in YYYY-MM-DD format.
If they say "next week" calculate from today.
Respond with only the date, nothing else. If you cannot determine the week, respond with "unknown".`,
        },
      ],
    })
    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim()
    if (!text || text.toLowerCase() === 'unknown') return null
    const date = new Date(text)
    return Number.isNaN(date.getTime()) ? null : date
  } catch {
    return null
  }
}

function staffFirstName(u: StaffUser): string {
  return u.preferredName ?? u.name.split(' ')[0]
}

// Route an inbound staff message. Records availability responses, notes future
// unavailability, or notifies owners for anything else. The message row is
// marked PARSED so it never sits in the order review queue.
async function handleStaffWhatsAppMessage(
  messageId: string,
  from: string,
  body: string,
  staffMember: StaffUser,
  bakeryId: string,
) {
  const normalized = body.trim().toUpperCase()
  const kind = classifyStaffMessage(normalized)

  if (kind === 'availability_yes' || kind === 'availability_no') {
    const request = await prisma.availabilityRequest.findFirst({
      where: { userId: staffMember.id, bakeryId, status: 'PENDING' },
      orderBy: { sentAt: 'desc' },
    })
    if (request) {
      const isYes = kind === 'availability_yes'
      await prisma.availabilityRequest.update({
        where: { id: request.id },
        data: { status: isYes ? 'AVAILABLE' : 'UNAVAILABLE', response: isYes ? 'YES' : 'NO', respondedAt: new Date() },
      })
      const date = new Date(request.productionDate).toLocaleDateString('en-CA', {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
      })
      await sendMessage(
        from,
        isYes
          ? `Got it! You're confirmed for ${date}. See you then. — Wazobia Bakery`
          : 'Understood, thanks for letting us know. — Wazobia Bakery',
      )
      await notificationsService
        .sendToOwners(bakeryId, {
          type: 'staff_availability_response',
          title: isYes ? '✅ Staff confirmed' : '⚠️ Staff unavailable',
          body: isYes
            ? `${staffMember.name} confirmed availability for ${date}`
            : `${staffMember.name} is unavailable for ${date}. You may need to reschedule.`,
          url: '/wholesale/staff?tab=schedule',
        })
        .catch(() => {})
    } else {
      // No pending request — clarify.
      await sendMessage(
        from,
        `Hi ${staffFirstName(staffMember)}, we don't have a pending availability request for you. If you have a question please contact Funmilola directly. — Wazobia Bakery`,
      )
    }
  } else if (kind === 'unavailability_notice') {
    const weekOf = await parseUnavailabilityWeek(body)
    if (weekOf) {
      const { staffService } = await import('./../staff/staff.service.js')
      await staffService.markUnavailable(bakeryId, {
        userId: staffMember.id,
        weekOf,
        reason: body,
        source: 'whatsapp',
      })
      const weekLabel = weekOf.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })
      await sendMessage(
        from,
        `Got it! We've noted you're unavailable for the week of ${weekLabel}. — Wazobia Bakery`,
      )
      await notificationsService
        .sendToOwners(bakeryId, {
          type: 'staff_availability_response',
          title: '📅 Staff unavailable',
          body: `${staffMember.name} says they're unavailable for week of ${weekLabel}. Check the schedule.`,
          url: '/wholesale/staff?tab=schedule',
        })
        .catch(() => {})
    } else {
      await sendMessage(
        from,
        `Hi ${staffFirstName(staffMember)}, thanks for letting us know. We'll check in with you about the schedule. — Wazobia Bakery`,
      )
      await notificationsService
        .sendToOwners(bakeryId, {
          type: 'staff_availability_response',
          title: '📅 Staff message needs attention',
          body: `${staffMember.name} sent a message about availability that needs your review.`,
          url: '/wholesale/staff?tab=schedule',
        })
        .catch(() => {})
    }
  } else {
    // Unknown staff message — surface it to owners.
    await notificationsService
      .sendToOwners(bakeryId, {
        type: 'staff_availability_response',
        title: '💬 Message from staff',
        body: `${staffMember.name}: "${body.substring(0, 100)}"`,
        url: '/wholesale/staff',
      })
      .catch(() => {})
  }

  // Staff messages are handled, not orders — mark PARSED so they never appear
  // in the order review queue.
  await prisma.whatsAppMessage.update({ where: { id: messageId }, data: { status: 'PARSED', requiresReview: false } })
}

// --- Read + review APIs ---

function getMessages(bakeryId: string, filters?: { status?: string; clientId?: string; hasOrder?: boolean }) {
  return prisma.whatsAppMessage.findMany({
    where: {
      bakeryId,
      ...(filters?.status ? { status: filters.status } : {}),
      ...(filters?.clientId ? { clientId: filters.clientId } : {}),
      // hasOrder=false → not yet linked to an order (genuinely unreviewed);
      // hasOrder=true → already became an order.
      ...(filters?.hasOrder === false ? { parsedOrderId: null } : {}),
      ...(filters?.hasOrder === true ? { parsedOrderId: { not: null } } : {}),
    },
    include: { client: true },
    orderBy: { timestamp: 'desc' },
  })
}

export class WhatsAppMessageNotFoundError extends Error {
  constructor(id: string) {
    super(`WhatsApp message ${id} not found`)
    this.name = 'WhatsAppMessageNotFoundError'
  }
}

function getMessageById(id: string, bakeryId: string) {
  return prisma.whatsAppMessage.findFirst({ where: { id, bakeryId }, include: { client: true } })
}

// Mark a message as handled. Defaults to PARSED (resolved, no order); when a
// message becomes an order the caller passes status ORDER_CREATED +
// parsedOrderId so it leaves the review queue and links to the order.
async function markAsReviewed(id: string, bakeryId: string, data?: { status?: string; parsedOrderId?: string }) {
  const existing = await prisma.whatsAppMessage.findFirst({ where: { id, bakeryId } })
  if (!existing) throw new WhatsAppMessageNotFoundError(id)
  return prisma.whatsAppMessage.update({
    where: { id },
    data: {
      status: data?.status ?? 'PARSED',
      requiresReview: false,
      ...(data?.parsedOrderId ? { parsedOrderId: data.parsedOrderId } : {}),
    },
  })
}

// Genuinely unreviewed = flagged for review AND not already linked to an
// order (so a message that became an order no longer inflates the count).
async function getUnreviewedCount(bakeryId: string) {
  const count = await prisma.whatsAppMessage.count({
    where: { bakeryId, status: 'REVIEW_REQUIRED', parsedOrderId: null },
  })
  return { count }
}

export const whatsappService = {
  verifyWebhook,
  processWebhookPayload,
  parseMessageWithAI,
  sendMessage,
  getMessages,
  getMessageById,
  markAsReviewed,
  getUnreviewedCount,
  whatsappConfigured,
}
