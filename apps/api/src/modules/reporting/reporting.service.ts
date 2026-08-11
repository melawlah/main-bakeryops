import Anthropic from '@anthropic-ai/sdk'
import type {
  ClientPerformance,
  CostOfGoodsLineItem,
  InventoryThresholdSuggestion,
  OperatingCostCategory,
  OperatingCostLineItem,
  ProductBreakdownRow,
  ProductToWatch,
  RevenueTrendPoint,
  WeeklyPnL,
  WeekReportData,
  CogsSource,
} from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'
import { resend, RESEND_FROM_EMAIL } from '../../lib/resend.js'
import { getMostRecentMonday, getWeekEnd } from '../../lib/week.js'
import { calculatePacks } from '../inventory/inventory.service.js'
import { recurringService } from './recurring.service.js'

interface CostOfGoodsBucket {
  lineItems: CostOfGoodsLineItem[]
  total: number
  mixes: number
  hasData: boolean
  // Where the mix count came from, so the UI can say so honestly:
  //   production — mixes actually completed in runs this week (the real figure)
  //   fulfilled  — derived from what was delivered (a good estimate)
  //   confirmed  — derived from what was ordered (an estimate, pre-delivery)
  source?: CogsSource
}

// Cost of goods for a week, both ways:
//   actual    — from mixes completed in production runs this week
//   projected — from mixes implied by this week's orders, preferring FULFILLED
//               (delivered quantities) and falling back to CONFIRMED (ordered)
// Both scale the per-mix recipe (× unit costs) by a mix count. Ingredients with
// no unitCost, or with trackStock:false, are skipped — so a missing supplier
// price understates COGS visibly (line absent) rather than silently as $0.
async function calculateCostOfGoods(
  bakeryId: string,
  weekStart: Date,
  weekEnd: Date,
): Promise<{ actual: CostOfGoodsBucket; projected: CostOfGoodsBucket }> {
  const [completedRuns, fulfilledOrders, confirmedOrders, mixIngredients] = await Promise.all([
    prisma.productionRun.findMany({
      where: { bakeryId, status: 'COMPLETED', completedAt: { gte: weekStart, lt: weekEnd } },
    }),
    // Scoped by createdAt, matching `fulfilledOrdersForWeek` — which is what
    // revenue is computed from. COGS MUST use the same window as the revenue it
    // is subtracted from, or gross profit compares a cost from one week against
    // income from another. (This is why the fulfilled query below doesn't key
    // off `updatedAt`: that moves whenever an order is edited — recording
    // delivered quantities, a QuickBooks sync — which would drag old orders
    // into this week's costs while their revenue stayed in the old one.)
    prisma.order.findMany({
      where: { bakeryId, deletedAt: null, status: 'FULFILLED', createdAt: { gte: weekStart, lt: weekEnd } },
      include: { items: { include: { product: true } } },
    }),
    prisma.order.findMany({
      where: { bakeryId, deletedAt: null, status: 'CONFIRMED', createdAt: { gte: weekStart, lt: weekEnd } },
      include: { items: { include: { product: true } } },
    }),
    prisma.mixIngredient.findMany({ where: { bakeryId }, include: { ingredient: true } }),
  ])

  const actualMixes = completedRuns.reduce((sum, run) => sum + run.mixesCompleted, 0)

  // Mixes needed for a set of orders. Loaves are totalled **per product across
  // every order first**, and only then divided into mixes — you bake one batch
  // of Agege for the whole week, not a part-mix per customer. The previous
  // per-item `Math.ceil` rounded up once per line, so three 10-loaf orders of a
  // 24-per-mix product counted as 3 mixes instead of 2, inflating COGS by ~50%
  // on weeks with many small orders.
  type OrderLike = { items: Array<{ productId: string; quantity: number; deliveredQuantity: number | null; product: { loavesPerMix: number } | null }> }
  function mixesForOrders(orders: OrderLike[], useDelivered: boolean): number {
    const loavesByProduct = new Map<string, { loaves: number; loavesPerMix: number }>()
    for (const order of orders) {
      for (const item of order.items) {
        // For fulfilled orders prefer what was actually delivered; fall back to
        // what was ordered when no delivered quantity has been recorded.
        const quantity = useDelivered ? (item.deliveredQuantity ?? item.quantity) : item.quantity
        const entry = loavesByProduct.get(item.productId) ?? {
          loaves: 0,
          loavesPerMix: item.product?.loavesPerMix ?? 24,
        }
        entry.loaves += quantity
        loavesByProduct.set(item.productId, entry)
      }
    }
    let mixes = 0
    for (const { loaves, loavesPerMix } of loavesByProduct.values()) {
      if (loaves > 0) mixes += Math.ceil(loaves / Math.max(1, loavesPerMix))
    }
    return mixes
  }

  // Preference order: what was actually baked → what was actually delivered →
  // what was ordered. Before this, a week with no production run and no
  // confirmed orders (because they had all been fulfilled) reported $0 COGS and
  // therefore a 100% gross margin, which is what made the reporting page look
  // broken.
  let projectedMixes = 0
  let projectedSource: CogsSource = 'confirmed'
  if (fulfilledOrders.length > 0) {
    projectedMixes = mixesForOrders(fulfilledOrders as OrderLike[], true)
    projectedSource = 'fulfilled'
  }
  if (projectedMixes === 0) {
    projectedMixes = mixesForOrders(confirmedOrders as OrderLike[], false)
    projectedSource = 'confirmed'
  }

  function bucket(mixes: number): CostOfGoodsBucket {
    const lineItems: CostOfGoodsLineItem[] = mixIngredients
      .filter((mi) => mi.ingredient.unitCost !== null && mi.ingredient.trackStock)
      .map((mi) => {
        const quantityUsed = mi.quantityPerMix * mixes
        const unitCost = mi.ingredient.unitCost ?? 0
        return {
          ingredientName: mi.ingredient.name,
          quantityUsed,
          unit: mi.unit,
          unitCost,
          totalCost: quantityUsed * unitCost,
        }
      })
      .filter((li) => li.totalCost > 0)
      .sort((a, b) => b.totalCost - a.totalCost)
    return {
      lineItems,
      total: lineItems.reduce((sum, item) => sum + item.totalCost, 0),
      mixes,
      hasData: mixes > 0,
    }
  }

  return {
    actual: { ...bucket(actualMixes), source: 'production' },
    projected: { ...bucket(projectedMixes), source: projectedSource },
  }
}

const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-5'

function aiClient(): Anthropic | null {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return null
  return new Anthropic({ apiKey: key })
}

function addWeeks(date: Date, n: number): Date {
  const d = new Date(date)
  d.setDate(d.getDate() + n * 7)
  return d
}

function pct(current: number, previous: number): number {
  if (previous === 0) return 0
  return Math.round(((current - previous) / previous) * 1000) / 10
}

function fulfilledOrdersForWeek(bakeryId: string, weekStart: Date) {
  const weekEnd = getWeekEnd(weekStart)
  return prisma.order.findMany({
    where: { bakeryId, deletedAt: null, status: 'FULFILLED', createdAt: { gte: weekStart, lt: weekEnd } },
    include: { items: { include: { product: true } }, client: true },
  })
}

// The heavy lifting: assemble every figure the report + AI prompt need.
export async function computeReportData(bakeryId: string, weekOf: Date): Promise<WeekReportData> {
  const weekStart = getMostRecentMonday(weekOf)
  const weekEnd = getWeekEnd(weekStart)
  const lastWeekStart = addWeeks(weekStart, -1)

  // Seed this week's recurring operating costs before reading them (no-op if
  // the week already has any operating costs).
  await recurringService.autopopulateWeek(bakeryId, weekStart)

  const [thisWeekOrders, lastWeekOrders, activeClients, operatingCostRows] = await Promise.all([
    fulfilledOrdersForWeek(bakeryId, weekStart),
    fulfilledOrdersForWeek(bakeryId, lastWeekStart),
    prisma.client.findMany({ where: { bakeryId, isActive: true } }),
    prisma.operatingCost.findMany({
      where: { bakeryId, weekOf: { gte: weekStart, lt: getWeekEnd(weekStart) } },
    }),
  ])

  const revenue = thisWeekOrders.reduce((sum, o) => sum + o.totalAmount, 0)
  const lastWeekRevenue = lastWeekOrders.reduce((sum, o) => sum + o.totalAmount, 0)
  const loavesBaked = thisWeekOrders.reduce((s, o) => s + o.items.reduce((si, i) => si + i.quantity, 0), 0)
  const lastWeekLoaves = lastWeekOrders.reduce((s, o) => s + o.items.reduce((si, i) => si + i.quantity, 0), 0)

  // 5-week revenue trend (oldest → current).
  const weekTrends: RevenueTrendPoint[] = []
  for (let i = 4; i >= 0; i--) {
    const ws = addWeeks(weekStart, -i)
    const orders = await fulfilledOrdersForWeek(bakeryId, ws)
    weekTrends.push({ weekOf: ws, revenue: orders.reduce((sum, o) => sum + o.totalAmount, 0) })
  }

  // Growth streak: consecutive weeks (ending at current) where revenue rose.
  let growthStreak = 0
  for (let i = weekTrends.length - 1; i > 0; i--) {
    if (weekTrends[i].revenue > weekTrends[i - 1].revenue) growthStreak++
    else break
  }

  // Cost of goods — actual (completed runs) when production has run,
  // otherwise projected from confirmed orders so the P&L isn't blank
  // pre-production. The displayed line items follow the chosen bucket.
  const cogs = await calculateCostOfGoods(bakeryId, weekStart, weekEnd)
  const cogsIsActual = cogs.actual.hasData
  const chosenCogs = cogsIsActual ? cogs.actual : cogs.projected
  const costOfGoods = chosenCogs.total
  const costOfGoodsLineItems = chosenCogs.lineItems
  const grossProfit = revenue - costOfGoods
  const grossMargin = revenue > 0 ? Math.round((grossProfit / revenue) * 1000) / 10 : 0

  // Client performance (all active clients; zero-order clients included).
  const clientRevenueLastWeek = new Map<string, number>()
  for (const o of lastWeekOrders) {
    if (o.clientId) clientRevenueLastWeek.set(o.clientId, (clientRevenueLastWeek.get(o.clientId) ?? 0) + o.totalAmount)
  }
  const thisWeekByClient = new Map<string, { revenue: number; loaves: number }>()
  for (const o of thisWeekOrders) {
    if (!o.clientId) continue
    const cur = thisWeekByClient.get(o.clientId) ?? { revenue: 0, loaves: 0 }
    cur.revenue += o.totalAmount
    cur.loaves += o.items.reduce((s, i) => s + i.quantity, 0)
    thisWeekByClient.set(o.clientId, cur)
  }
  const clientPerformance: ClientPerformance[] = activeClients
    .map((c) => {
      const tw = thisWeekByClient.get(c.id) ?? { revenue: 0, loaves: 0 }
      return {
        clientId: c.id,
        clientName: c.name,
        revenue: tw.revenue,
        loaves: tw.loaves,
        trend: pct(tw.revenue, clientRevenueLastWeek.get(c.id) ?? 0),
      }
    })
    .sort((a, b) => b.revenue - a.revenue)

  // Product breakdown this week + last week (for slow-movement detection).
  function breakdown(orders: typeof thisWeekOrders): Map<string, { name: string; loaves: number; revenue: number }> {
    const m = new Map<string, { name: string; loaves: number; revenue: number }>()
    for (const o of orders) {
      for (const it of o.items) {
        const cur = m.get(it.productId) ?? { name: it.name, loaves: 0, revenue: 0 }
        cur.loaves += it.quantity
        cur.revenue += it.totalPrice
        m.set(it.productId, cur)
      }
    }
    return m
  }
  const thisWeekProducts = breakdown(thisWeekOrders)
  const lastWeekProducts = breakdown(lastWeekOrders)
  const productBreakdown: ProductBreakdownRow[] = [...thisWeekProducts.entries()]
    .map(([productId, p]) => ({ productId, productName: p.name, loaves: p.loaves, revenue: p.revenue }))
    .sort((a, b) => b.loaves - a.loaves)

  // Products to watch: declining vs last week (or dropped to zero after
  // selling last week). "weeks" is 1 here — a deeper multi-week streak is a
  // future refinement.
  const productsToWatch: ProductToWatch[] = []
  for (const [productId, last] of lastWeekProducts) {
    const now = thisWeekProducts.get(productId)
    const nowLoaves = now?.loaves ?? 0
    if (nowLoaves < last.loaves) {
      productsToWatch.push({
        productName: last.name,
        loaves: nowLoaves,
        weeks: 2,
        note: 'Slow sell-through — review price, volume, or placement',
      })
    }
  }

  // Inventory within 150% of threshold, in pack units.
  const ingredients = await prisma.ingredient.findMany({ where: { bakeryId, isActive: true } })
  const inventoryNearThreshold = ingredients
    .filter((i) => i.currentStock <= i.lowStockThreshold * 1.5)
    .map((i) => {
      const packs = calculatePacks(i)
      return {
        ingredientId: i.id,
        name: i.name,
        currentStock: i.currentStock,
        lowStockThreshold: i.lowStockThreshold,
        unit: i.unit,
        packDisplay: packs.packDisplay,
      }
    })

  const operatingLineItems: OperatingCostLineItem[] = operatingCostRows.map((c) => ({
    id: c.id,
    category: c.category as OperatingCostCategory,
    description: c.description,
    amount: c.amount,
    isRecurring: c.isRecurring,
  }))
  const totalOperatingCosts = operatingCostRows.reduce((sum, c) => sum + c.amount, 0)
  const netProfit = grossProfit - totalOperatingCosts
  const netMarginPercent = revenue > 0 ? Math.round((netProfit / revenue) * 1000) / 10 : 0

  const pnl: WeeklyPnL = {
    weekOf: weekStart,
    revenue,
    costOfGoods,
    costOfGoodsActual: cogs.actual.total,
    costOfGoodsProjected: cogs.projected.total,
    cogsIsActual,
    cogsSource: chosenCogs.source,
    grossProfit,
    grossMarginPercent: grossMargin,
    operatingCosts: operatingLineItems,
    totalOperatingCosts,
    netProfit,
    netMarginPercent,
    currency: 'CAD',
  }

  return {
    weekOf: weekStart,
    revenue,
    revenueVsLastWeek: pct(revenue, lastWeekRevenue),
    loavesBaked,
    loavesVsLastWeek: pct(loavesBaked, lastWeekLoaves),
    grossMargin,
    ingredientCost: costOfGoods,
    activeClients: activeClients.length,
    growthStreak,
    weekTrends,
    clientPerformance,
    productBreakdown,
    productsToWatch,
    operatingCosts: operatingCostRows.map((c) => ({ category: c.category, amount: c.amount })),
    totalOperatingCosts,
    inventoryNearThreshold,
    pnl,
    costOfGoodsLineItems,
  }
}

const AI_DISCLAIMER =
  'Note: This analysis is generated from your order data and historical trends. It is a decision-support tool — verify figures against your records before acting on financial recommendations.'

// `reason` distinguishes the no-key case from a live API failure (e.g.
// billing/credits, rate limits) so the note never wrongly claims "no key".
function fallbackAnalysis(data: WeekReportData, reason?: string): string {
  const weekLabel = new Date(data.weekOf).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  const top = data.clientPerformance[0]
  const p = data.pnl
  const note =
    reason ??
    'AI narrative analysis is unavailable because no Anthropic API key is configured (set ANTHROPIC_API_KEY to enable it).'
  return (
    `Week of ${weekLabel}: revenue $${data.revenue.toFixed(2)}, cost of goods $${p.costOfGoods.toFixed(2)}, ` +
    `net profit $${p.netProfit.toFixed(2)} (${p.netMarginPercent.toFixed(1)}% net margin) across ` +
    `${data.loavesBaked} loaves for ${data.activeClients} active clients.` +
    (top ? ` ${top.clientName} was the top client at $${top.revenue.toFixed(2)}.` : '') +
    `\n\n${note} The figures above are computed directly from your fulfilled orders, completed ` +
    `production runs, and recorded costs.\n\n${AI_DISCLAIMER}`
  )
}

export async function generateAIAnalysis(data: WeekReportData): Promise<string> {
  const client = aiClient()
  if (!client) return fallbackAnalysis(data)

  const weekLabel = new Date(data.weekOf).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
  const p = data.pnl
  const prompt = `
You are a trusted business advisor for Wazobia Bakery, a wholesale bread bakery in New Brunswick, Canada. They deliver to Fredericton, Saint John, and Moncton.
Their products are Agege Bread, Sardine Bread, Coconut Bread, and Mini Loaves.

WEEK: ${weekLabel}
REVENUE: $${data.revenue.toFixed(2)} (${data.revenueVsLastWeek > 0 ? '+' : ''}${data.revenueVsLastWeek.toFixed(1)}% vs last week)
COST OF GOODS: $${p.costOfGoods.toFixed(2)}${
    p.cogsIsActual ? '' : ` (estimated from ${p.cogsSource ?? 'orders'} — no production run recorded)`
  }
GROSS PROFIT: $${p.grossProfit.toFixed(2)} (${p.grossMarginPercent.toFixed(1)}% margin)
OPERATING COSTS: $${p.totalOperatingCosts.toFixed(2)}
NET PROFIT: $${p.netProfit.toFixed(2)} (${p.netMarginPercent.toFixed(1)}% margin)

OPERATING COST BREAKDOWN:
${p.operatingCosts.map((c) => `${c.description}: $${c.amount.toFixed(2)}`).join('\n')}

5-WEEK REVENUE TREND:
${data.weekTrends.map((w) => `${new Date(w.weekOf).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}: $${w.revenue.toFixed(2)}`).join('\n')}

CLIENT PERFORMANCE:
${data.clientPerformance.map((c) => `${c.clientName}: $${c.revenue.toFixed(2)}, ${c.loaves} loaves, ${c.trend > 0 ? '+' : ''}${c.trend.toFixed(1)}% vs last week`).join('\n')}

PRODUCTS:
${data.productBreakdown.map((pb) => `${pb.productName}: ${pb.loaves} loaves, $${pb.revenue.toFixed(2)}`).join('\n')}

Write a SHORT business advisory in this exact format:

**This week**
One sentence summary of the most important story — good or bad.

**Actions**
3-5 specific bullet points the owner should act on this week.
Each starts with → and names specific clients or products.
Be direct. No padding.

**Watch**
2-3 early warning signals worth monitoring.
Each starts with →

End with one line: "${AI_DISCLAIMER}"

Total response must be under 200 words. No paragraphs. No preamble.
`.trim()

  try {
    const response = await client.messages.create({
      model: ANTHROPIC_MODEL,
      // ~200 words of scannable bullets, not the previous 3–4 paragraphs.
      // Left with headroom over the word cap so the closing disclaimer line is
      // never truncated mid-sentence.
      max_tokens: 600,
      messages: [{ role: 'user', content: prompt }],
    })
    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim()
    return text.length > 0 ? text : fallbackAnalysis(data)
  } catch (err) {
    console.error('[reporting] AI analysis failed', err)
    const detail = err instanceof Anthropic.APIError ? ` (${err.message})` : ''
    return fallbackAnalysis(data, `AI narrative analysis is temporarily unavailable — the Anthropic API returned an error${detail}.`)
  }
}

function normalizeWeek(weekOf: Date): Date {
  return getMostRecentMonday(weekOf)
}

export async function getSavedReport(bakeryId: string, weekOf: Date) {
  const week = normalizeWeek(weekOf)
  return prisma.weekReport.findUnique({ where: { bakeryId_weekOf: { bakeryId, weekOf: week } } })
}

export async function generateReport(bakeryId: string, weekOf: Date) {
  const week = normalizeWeek(weekOf)
  const reportData = await computeReportData(bakeryId, week)
  const aiAnalysis = await generateAIAnalysis(reportData)

  const existing = await prisma.weekReport.findUnique({ where: { bakeryId_weekOf: { bakeryId, weekOf: week } } })
  const base = {
    revenue: reportData.revenue,
    loavesBaked: reportData.loavesBaked,
    grossMargin: reportData.grossMargin,
    aiAnalysis,
    // Prisma Json field — cast through unknown (Date fields serialize to ISO).
    reportData: reportData as unknown as object,
  }

  if (existing) {
    return prisma.weekReport.update({
      where: { id: existing.id },
      data: { ...base, regeneratedAt: new Date() },
    })
  }
  return prisma.weekReport.create({
    data: { bakeryId, weekOf: week, ...base },
  })
}

// --- Inventory threshold suggestions (AI) ---

export async function getInventoryThresholdSuggestions(bakeryId: string) {
  const client = aiClient()
  const ingredients = await prisma.ingredient.findMany({ where: { bakeryId, isActive: true } })

  if (!client) {
    return { suggestions: [] as InventoryThresholdSuggestion[], aiAvailable: false }
  }

  // 8 weeks of consumption per ingredient from completed production runs.
  const weekStart = getMostRecentMonday()
  const since = addWeeks(weekStart, -7)
  const [runs, mixIngredients] = await Promise.all([
    prisma.productionRun.findMany({
      where: { bakeryId, status: 'COMPLETED', completedAt: { gte: since } },
      include: { productionDay: true },
    }),
    prisma.mixIngredient.findMany({ where: { bakeryId }, include: { ingredient: true } }),
  ])
  const totalMixes = runs.reduce((s, r) => s + r.mixesCompleted, 0)
  const consumption = mixIngredients.map((mi) => ({
    name: mi.ingredient.name,
    perWeekAvg: Math.round(((mi.quantityPerMix * totalMixes) / 8) * 100) / 100,
    unit: mi.ingredient.unit,
  }))

  const byName = new Map(ingredients.map((i) => [i.name, i]))

  const prompt = `
You are an inventory management advisor for Wazobia Bakery.

Here is their ingredient consumption data for the last 8 weeks (average per week):
${consumption.map((c) => `${c.name}: ${c.perWeekAvg}${c.unit === 'count' ? '' : c.unit}/week`).join('\n')}

Their current thresholds (base units):
${ingredients.map((i) => `${i.name}: ${i.lowStockThreshold}${i.unit === 'count' ? '' : i.unit}`).join('\n')}

For each ingredient where the threshold seems too low based on consumption patterns,
suggest a new threshold with a brief reason.
Respond in JSON format only:
{
  "suggestions": [
    { "ingredientName": "Flour", "currentThreshold": 200, "suggestedThreshold": 250, "unit": "kg", "reason": "..." }
  ]
}
`.trim()

  try {
    const response = await client.messages.create({
      model: ANTHROPIC_MODEL,
      max_tokens: 1000,
      messages: [{ role: 'user', content: prompt }],
    })
    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
    const jsonMatch = text.match(/\{[\s\S]*\}/)
    const parsed = jsonMatch ? (JSON.parse(jsonMatch[0]) as { suggestions?: unknown[] }) : { suggestions: [] }
    const suggestions: InventoryThresholdSuggestion[] = (parsed.suggestions ?? [])
      .map((raw) => {
        const s = raw as Record<string, unknown>
        const ing = byName.get(String(s.ingredientName))
        if (!ing) return null
        const packs = calculatePacks(ing)
        return {
          ingredientId: ing.id,
          ingredientName: ing.name,
          currentThreshold: ing.lowStockThreshold,
          suggestedThreshold: Number(s.suggestedThreshold),
          unit: ing.unit,
          packDisplay: `${Math.round((Number(s.suggestedThreshold) / ing.packSize) * 10) / 10} × ${ing.packSize}${ing.unit === 'count' ? '' : ing.unit} ${ing.packUnit}${Number(s.suggestedThreshold) / ing.packSize === 1 ? '' : 's'}`,
          packSize: ing.packSize,
          reason: String(s.reason ?? ''),
        }
      })
      .filter((s): s is InventoryThresholdSuggestion => s !== null && !Number.isNaN(s.suggestedThreshold))
    return { suggestions, aiAvailable: true }
  } catch (err) {
    console.error('[reporting] threshold suggestions failed', err)
    return { suggestions: [] as InventoryThresholdSuggestion[], aiAvailable: true }
  }
}

// --- Email a report to owners ---

export async function emailReport(bakeryId: string, weekOf: Date) {
  const report = await getSavedReport(bakeryId, weekOf)
  if (!report) {
    throw new Error('No report to email — generate it first')
  }
  const owners = await prisma.user.findMany({ where: { bakeryId, role: 'OWNER', isActive: true } })
  const to = owners.map((o) => o.email)
  if (to.length === 0) throw new Error('No owners to email')

  const weekLabel = new Date(report.weekOf).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  try {
    await resend.emails.send({
      from: RESEND_FROM_EMAIL,
      to,
      subject: `Wazobia Bakery — weekly report, week of ${weekLabel}`,
      text: `Weekly report for the week of ${weekLabel}\n\nRevenue: $${report.revenue.toFixed(2)}\nLoaves baked: ${report.loavesBaked}\nGross margin: ${report.grossMargin.toFixed(1)}%\n\n${report.aiAnalysis}`,
    })
  } catch (err) {
    console.error('[reporting] email failed', err)
    throw new Error('Could not send the report email')
  }
  return { sent: true, recipients: to }
}

export const reportingService = {
  computeReportData,
  getSavedReport,
  generateReport,
  generateAIAnalysis,
  getInventoryThresholdSuggestions,
  emailReport,
  // Surfaced from recurring.service (lives there to avoid a circular import).
  calculateLabourCost: recurringService.calculateLabourCost,
}
