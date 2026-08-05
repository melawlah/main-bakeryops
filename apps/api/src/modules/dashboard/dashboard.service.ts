import type {
  DashboardAlert,
  DashboardAlertsResult,
  DashboardProductionSummary,
  DashboardWeekSummary,
  PremixStatusLevel,
} from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'
import { getMostRecentMonday, getWeekEnd } from '../../lib/week.js'
import { inventoryService } from '../inventory/index.js'
import { productionService } from '../production/index.js'

function premixStatusLevel(premixCount: number, mixesNeeded: number): PremixStatusLevel {
  // premixCount === 0 is always "empty" (the clearest no-premix signal),
  // even when nothing is needed this week; otherwise sufficient when it
  // covers the week's need, else low. Ordering resolves the 0/0 overlap in
  // the brief's definitions.
  if (premixCount === 0) return 'empty'
  if (premixCount >= mixesNeeded) return 'sufficient'
  return 'low'
}

async function getWeekSummary(bakeryId: string): Promise<DashboardWeekSummary> {
  const weekStart = getMostRecentMonday()
  const weekEnd = getWeekEnd(weekStart)

  // Always scoped to bakeryId first — every query below inherits that
  // scope rather than filtering it in afterward.
  const [ordersThisWeek, activeClients, orderedClientIds] = await Promise.all([
    prisma.order.findMany({
      where: { bakeryId, deletedAt: null, createdAt: { gte: weekStart, lt: weekEnd } },
      include: { items: true },
    }),
    prisma.client.findMany({ where: { bakeryId, isActive: true } }),
    prisma.order.findMany({
      where: {
        bakeryId,
        deletedAt: null,
        clientId: { not: null },
        createdAt: { gte: weekStart, lt: weekEnd },
      },
      select: { clientId: true },
      distinct: ['clientId'],
    }),
  ])

  const confirmedOrdersThisWeek = ordersThisWeek.filter((o) => o.status === 'CONFIRMED')
  const pendingOrdersThisWeek = ordersThisWeek.filter((o) => o.status === 'PENDING')

  const confirmedRevenue = confirmedOrdersThisWeek.reduce((sum, o) => sum + o.totalAmount, 0)
  const totalLoavesToProduce = confirmedOrdersThisWeek.reduce(
    (sum, order) => sum + order.items.reduce((itemSum, item) => itemSum + item.quantity, 0),
    0,
  )

  const orderedClientIdSet = new Set(orderedClientIds.map((o) => o.clientId).filter((id): id is string => id !== null))
  const clientsNotYetOrdered = activeClients.filter((c) => !orderedClientIdSet.has(c.id))

  // Premix planning: on-hand count vs. what this week needs. Prefer a saved
  // ProductionWeek's total; fall back to calculating from confirmed orders
  // when no plan has been created yet.
  const [bakery, productionWeek] = await Promise.all([
    prisma.bakery.findUniqueOrThrow({ where: { id: bakeryId } }),
    prisma.productionWeek.findFirst({ where: { bakeryId, weekOf: { gte: weekStart, lt: weekEnd } } }),
  ])
  const mixesNeededThisWeek = productionWeek
    ? productionWeek.totalMixesNeeded
    : (await productionService.calculateWeekPlan(bakeryId, weekStart)).totalMixesNeeded
  const premixCount = bakery.premixCount
  const premixSurplus = premixCount - mixesNeededThisWeek

  return {
    weekOf: weekStart,
    totalOrders: ordersThisWeek.length,
    confirmedOrders: confirmedOrdersThisWeek.length,
    pendingOrders: pendingOrdersThisWeek.length,
    // Same definition as pendingOrders today — "needing review" and
    // "pending" aren't distinct concepts yet, since there's no parser
    // pipeline that could mark something PENDING-but-already-reviewed.
    // Kept as a separate field (not just an alias) because the brief's
    // response shape calls for both, and WhatsApp order parsing (see
    // CLAUDE.md priority list) will likely be what makes them diverge.
    ordersNeedingReview: pendingOrdersThisWeek.length,
    confirmedRevenue,
    // All of this bakery's orders share one catalog currency in practice
    // (see products.service.ts), so any order's currency represents the
    // bakery — falls back to CAD only when there are no orders at all
    // this week to read it from.
    currency: ordersThisWeek[0]?.currency ?? 'CAD',
    totalLoavesToProduce,
    clientsNotYetOrdered: clientsNotYetOrdered.length,
    clientsNotYetOrderedNames: clientsNotYetOrdered.map((c) => c.name),
    premixCount,
    mixesNeededThisWeek,
    premixSurplus,
    premixStatus: premixStatusLevel(premixCount, mixesNeededThisWeek),
  }
}

async function getProductionSummary(bakeryId: string): Promise<DashboardProductionSummary> {
  const weekStart = getMostRecentMonday()
  const weekEnd = getWeekEnd(weekStart)

  const confirmedOrders = await prisma.order.findMany({
    where: { bakeryId, deletedAt: null, status: 'CONFIRMED', createdAt: { gte: weekStart, lt: weekEnd } },
    include: { items: { include: { product: true } } },
  })

  const totals = new Map<string, { productName: string; totalQuantity: number }>()
  for (const order of confirmedOrders) {
    for (const item of order.items) {
      const existing = totals.get(item.productId)
      if (existing) {
        existing.totalQuantity += item.quantity
      } else {
        totals.set(item.productId, { productName: item.product.name, totalQuantity: item.quantity })
      }
    }
  }

  const grandTotal = [...totals.values()].reduce((sum, t) => sum + t.totalQuantity, 0)

  const items = [...totals.entries()]
    .map(([productId, { productName, totalQuantity }]) => ({
      productId,
      productName,
      totalQuantity,
      percentageOfTotal: grandTotal > 0 ? Math.round((totalQuantity / grandTotal) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.totalQuantity - a.totalQuantity)

  return { items }
}

async function getAlerts(bakeryId: string): Promise<DashboardAlertsResult> {
  // "Needs review" is an action queue, not week-scoped: every pending order
  // and every genuinely-unreviewed message, so this count matches the Orders
  // page's Needs review tab and the sidebar badge exactly.
  const pendingCount = await prisma.order.count({
    where: { bakeryId, deletedAt: null, status: 'PENDING' },
  })

  // Genuinely unreviewed = flagged AND not already linked to an order (a
  // message that became an order no longer inflates the count).
  const unreviewedMessages = await prisma.whatsAppMessage.count({
    where: { bakeryId, status: 'REVIEW_REQUIRED', parsedOrderId: null },
  })

  // Single combined "needs review" alert: pending orders + unreviewed
  // WhatsApp messages (which now live in the Orders "Needs review" tab, not
  // a separate Messages page). One alert, one count — taps through to
  // /wholesale/orders?tab=review.
  const reviewCount = pendingCount + unreviewedMessages
  const alerts: DashboardAlert[] = []
  if (reviewCount > 0) {
    alerts.push({
      type: 'review_required',
      message: `${reviewCount} order${reviewCount === 1 ? '' : 's'} need your review before production`,
      count: reviewCount,
      severity: 'urgent',
    })
  }

  // Orders that were fulfilled but whose delivered quantities were never
  // recorded. `deliveredAmount: null` is the "not yet recorded" marker (0 means
  // nothing was delivered, which IS a recorded answer). Limited to the last two
  // weeks so the queue reflects work still worth chasing rather than growing
  // forever over historical orders.
  const DELIVERY_ALERT_WINDOW_MS = 14 * 24 * 60 * 60 * 1000
  const needsDeliveryUpdate = await prisma.order.count({
    where: {
      bakeryId,
      deletedAt: null,
      status: 'FULFILLED',
      deliveredAmount: null,
      updatedAt: { gte: new Date(Date.now() - DELIVERY_ALERT_WINDOW_MS) },
    },
  })
  if (needsDeliveryUpdate > 0) {
    alerts.push({
      type: 'delivery_update_needed',
      message: `${needsDeliveryUpdate} fulfilled order${needsDeliveryUpdate === 1 ? '' : 's'} need delivered quantities entered`,
      count: needsDeliveryUpdate,
      severity: 'warning',
    })
  }

  const { lowStockItems } = await inventoryService.getAll(bakeryId)
  const lowStockAlerts: DashboardAlert[] = lowStockItems.map((item) => {
    const ing = item.ingredient
    const packs = Math.round(item.packsOnHand)
    const reorderPacks = Math.round(item.packsAtThreshold)
    return {
      type: 'low_stock' as const,
      message: `${ing.name} is running low — ${packs} ${ing.packUnit}${packs === 1 ? '' : 's'} remaining, reorder at ${reorderPacks} ${ing.packUnit}${reorderPacks === 1 ? '' : 's'}`,
      count: 1,
      severity: 'warning' as const,
      ingredientId: ing.id,
    }
  })

  return { alerts: [...alerts, ...lowStockAlerts] }
}

export const dashboardService = {
  getWeekSummary,
  getProductionSummary,
  getAlerts,
}
