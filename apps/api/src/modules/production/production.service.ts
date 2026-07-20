import type {
  MixIngredientUpdate,
  RecordPremixDTO,
  StartProductionRunDTO,
  UpdateMixesCompletedDTO,
  UpdatePremixDTO,
} from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'
import { getMostRecentMonday, getWeekEnd } from '../../lib/week.js'
import { notifyIfLowStock } from '../inventory/inventory.service.js'

export class ProductionNotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProductionNotFoundError'
  }
}

export class InsufficientPremixError extends Error {
  constructor(premixCount: number, mixesAssigned: number) {
    super(`Only ${premixCount} premixes recorded but ${mixesAssigned} mixes assigned`)
    this.name = 'InsufficientPremixError'
  }
}

export class ProductionValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProductionValidationError'
  }
}

const MAX_MIXES_PER_DAY = 12

function addDays(base: Date, n: number): Date {
  const d = new Date(base)
  d.setDate(d.getDate() + n)
  return d
}

// Which weekday(s) production runs on, expressed as day offsets from the
// week's Monday. Tue = +1, Wed = +2, Thu = +3.
//   <= 12 mixes → 1 day  (Wednesday)
//   <= 24 mixes → 2 days (Wednesday + Thursday)
//   >  24 mixes → 3 days (Tuesday + Wednesday + Thursday)
function productionDayOffsets(totalMixesNeeded: number): number[] {
  if (totalMixesNeeded <= MAX_MIXES_PER_DAY) return [2]
  if (totalMixesNeeded <= MAX_MIXES_PER_DAY * 2) return [2, 3]
  return [1, 2, 3]
}

// Fill each day up to the 12-mix cap in date order, spilling the remainder
// onto the next day. The brief's own worked example (20 mixes over 2 days →
// 12 + 8, not an even 10 + 10) makes the cap-fill behaviour authoritative
// over the looser "distribute evenly" phrasing, so that's what this does.
function splitMixesAcrossDays(totalMixesNeeded: number, dayCount: number): number[] {
  const perDay: number[] = []
  let remaining = totalMixesNeeded
  for (let i = 0; i < dayCount; i++) {
    const assigned = Math.min(MAX_MIXES_PER_DAY, remaining)
    perDay.push(assigned)
    remaining -= assigned
  }
  // Days are chosen so everything fits; if a rounding edge ever leaves a
  // remainder, dump it on the last day rather than silently dropping mixes.
  if (remaining > 0) {
    perDay[dayCount - 1] += remaining
  }
  return perDay
}

async function getConfirmedOrdersForWeek(bakeryId: string, weekStart: Date, weekEnd: Date) {
  return prisma.order.findMany({
    where: {
      bakeryId,
      deletedAt: null,
      status: 'CONFIRMED',
      createdAt: { gte: weekStart, lt: weekEnd },
    },
    include: { items: { include: { product: true } } },
  })
}

// No shared-type return annotation — same convention as every other
// service in this codebase (Prisma's `status`/`bagType`/etc. columns are
// plain `string`, not the narrower shared unions).
async function calculateWeekPlan(bakeryId: string, weekOf: Date) {
  const weekStart = getMostRecentMonday(weekOf)
  const weekEnd = getWeekEnd(weekStart)

  const confirmedOrders = await getConfirmedOrdersForWeek(bakeryId, weekStart, weekEnd)

  // Sum confirmed loaves per product, carrying loavesPerMix along so mixes
  // can be computed per product afterwards.
  const perProduct = new Map<string, { productName: string; totalLoaves: number; loavesPerMix: number }>()
  for (const order of confirmedOrders) {
    for (const item of order.items) {
      const existing = perProduct.get(item.productId)
      if (existing) {
        existing.totalLoaves += item.quantity
      } else {
        perProduct.set(item.productId, {
          productName: item.product.name,
          totalLoaves: item.quantity,
          loavesPerMix: item.product.loavesPerMix,
        })
      }
    }
  }

  const productBreakdown = [...perProduct.values()]
    .map((p) => ({
      productName: p.productName,
      totalLoaves: p.totalLoaves,
      mixesNeeded: p.loavesPerMix > 0 ? Math.ceil(p.totalLoaves / p.loavesPerMix) : 0,
    }))
    .sort((a, b) => b.mixesNeeded - a.mixesNeeded)

  const totalLoaves = productBreakdown.reduce((sum, p) => sum + p.totalLoaves, 0)
  const totalMixesNeeded = productBreakdown.reduce((sum, p) => sum + p.mixesNeeded, 0)

  const offsets = productionDayOffsets(totalMixesNeeded)
  const productionDaysNeeded = offsets.length
  const productionDates = offsets.map((o) => addDays(weekStart, o))
  const mixesPerDay = splitMixesAcrossDays(totalMixesNeeded, productionDaysNeeded)

  return {
    weekOf: weekStart,
    totalLoaves,
    totalMixesNeeded,
    productionDaysNeeded,
    productionDates,
    mixesPerDay,
    productBreakdown,
  }
}

// Attach the premix recorder's display name to each day (the model stores
// only the id and has no User relation — see the shared ProductionDay
// note). Returns the week object with days ordered by date, runs included.
async function withRecorderNames<
  T extends { days: { premixRecordedById: string | null }[] },
>(week: T): Promise<T & { days: (T['days'][number] & { premixRecordedByName?: string })[] }> {
  const recorderIds = [...new Set(week.days.map((d) => d.premixRecordedById).filter((id): id is string => !!id))]
  const nameById = new Map<string, string>()
  if (recorderIds.length > 0) {
    const users = await prisma.user.findMany({ where: { id: { in: recorderIds } } })
    for (const u of users) {
      nameById.set(u.id, u.preferredName ?? u.name.split(' ')[0])
    }
  }
  return {
    ...week,
    days: week.days.map((d) => ({
      ...d,
      premixRecordedByName: d.premixRecordedById ? nameById.get(d.premixRecordedById) : undefined,
    })),
  }
}

async function getWeekPlan(bakeryId: string, weekOf: Date) {
  const weekStart = getMostRecentMonday(weekOf)
  const weekEnd = getWeekEnd(weekStart)

  const week = await prisma.productionWeek.findFirst({
    where: { bakeryId, weekOf: { gte: weekStart, lt: weekEnd } },
    include: {
      days: {
        orderBy: { date: 'asc' },
        include: { runs: { orderBy: { startedAt: 'asc' } } },
      },
    },
  })

  if (!week) return null
  return withRecorderNames(week)
}

async function createWeekPlan(bakeryId: string, weekOf: Date) {
  const weekStart = getMostRecentMonday(weekOf)
  const weekEnd = getWeekEnd(weekStart)

  // A week only ever gets one plan — if one exists, return it rather than
  // creating a duplicate (idempotent from the frontend's perspective).
  const existing = await prisma.productionWeek.findFirst({
    where: { bakeryId, weekOf: { gte: weekStart, lt: weekEnd } },
    include: {
      days: { orderBy: { date: 'asc' }, include: { runs: { orderBy: { startedAt: 'asc' } } } },
    },
  })
  if (existing) return withRecorderNames(existing)

  const plan = await calculateWeekPlan(bakeryId, weekOf)

  const week = await prisma.productionWeek.create({
    data: {
      bakeryId,
      weekOf: plan.weekOf,
      totalMixesNeeded: plan.totalMixesNeeded,
      productionDays: plan.productionDaysNeeded,
      status: 'PLANNED',
      days: {
        create: plan.productionDates.map((date, i) => ({
          date,
          mixesAssigned: plan.mixesPerDay[i],
          status: 'PENDING',
        })),
      },
    },
    include: {
      days: { orderBy: { date: 'asc' }, include: { runs: { orderBy: { startedAt: 'asc' } } } },
    },
  })

  return withRecorderNames(week)
}

async function recordPremix(productionDayId: string, bakeryId: string, userId: string, data: RecordPremixDTO) {
  const day = await prisma.productionDay.findFirst({
    where: { id: productionDayId, productionWeek: { bakeryId } },
  })
  if (!day) {
    throw new ProductionNotFoundError(`Production day ${productionDayId} not found`)
  }

  return prisma.productionDay.update({
    where: { id: productionDayId },
    data: {
      premixCount: data.premixCount,
      premixRecordedById: userId,
      premixRecordedAt: new Date(),
      status: 'PREMIX_RECORDED',
    },
  })
}

async function startProductionRun(bakeryId: string, userId: string, data: StartProductionRunDTO & { startAnyway?: boolean }) {
  const day = await prisma.productionDay.findFirst({
    where: { id: data.productionDayId, productionWeek: { bakeryId } },
  })
  if (!day) {
    throw new ProductionNotFoundError(`Production day ${data.productionDayId} not found`)
  }

  // As of the bakery-level premix model (see CLAUDE.md), premix is a single
  // bakery pool tracked on Bakery.premixCount — not recorded per day — so a
  // run can start directly from a PENDING day. Premix is informational on
  // the day card and is deducted (clamped at 0) when the run completes. The
  // old per-day premix gate + InsufficientPremixError / startAnyway path are
  // retired; the DTO field is kept for backwards-compatible callers.

  const run = await prisma.productionRun.create({
    data: {
      productionDayId: day.id,
      bakeryId,
      confirmedById: userId,
      status: 'IN_PROGRESS',
      mixesCompleted: 0,
      notes: data.notes,
    },
  })

  await prisma.productionDay.update({
    where: { id: day.id },
    data: { status: 'IN_PROGRESS' },
  })

  return run
}

async function updateMixesCompleted(runId: string, bakeryId: string, data: UpdateMixesCompletedDTO) {
  const run = await prisma.productionRun.findFirst({
    where: { id: runId, bakeryId },
    include: { productionDay: true },
  })
  if (!run) {
    throw new ProductionNotFoundError(`Production run ${runId} not found`)
  }
  if (data.mixesCompleted < 0) {
    throw new ProductionValidationError('mixesCompleted must be >= 0')
  }
  if (data.mixesCompleted > run.productionDay.mixesAssigned) {
    throw new ProductionValidationError(
      `mixesCompleted (${data.mixesCompleted}) exceeds mixes assigned (${run.productionDay.mixesAssigned})`,
    )
  }

  return prisma.productionRun.update({
    where: { id: runId },
    data: { mixesCompleted: data.mixesCompleted },
  })
}

async function completeProductionRun(runId: string, bakeryId: string) {
  const run = await prisma.productionRun.findFirst({
    where: { id: runId, bakeryId },
    include: { productionDay: { include: { productionWeek: true } } },
  })
  if (!run) {
    throw new ProductionNotFoundError(`Production run ${runId} not found`)
  }

  const week = run.productionDay.productionWeek
  const weekStart = getMostRecentMonday(week.weekOf)
  const weekEnd = getWeekEnd(weekStart)

  // Which loaf types are actually being produced this week decides which
  // packaging gets deducted. A run isn't tied to specific products, so the
  // week's confirmed orders are the best available signal: if any ordered
  // product is bagType 'regular', standard packaging applies; if any is
  // 'mini', mini packaging applies.
  const confirmedOrders = await getConfirmedOrdersForWeek(bakeryId, weekStart, weekEnd)
  let hasStandard = false
  let hasMini = false
  for (const order of confirmedOrders) {
    for (const item of order.items) {
      if (item.product.bagType === 'mini') hasMini = true
      else hasStandard = true
    }
  }

  const mixIngredients = await prisma.mixIngredient.findMany({
    where: { bakeryId },
    include: { ingredient: true },
  })

  const bakery = await prisma.bakery.findUniqueOrThrow({ where: { id: bakeryId } })

  const mixesCompleted = run.mixesCompleted

  // Premix is consumed by production too — deduct the completed mixes from
  // the bakery's premix count, clamped at 0 (never negative), and log it as
  // an auto-deduction inside the same transaction as the inventory writes.
  const premixPrevious = bakery.premixCount
  const premixNewTotal = Math.max(0, premixPrevious - mixesCompleted)

  // Decide, per mix ingredient, whether it applies to this run and how much
  // to deduct. Core ingredients always apply; packaging is gated by which
  // loaf types are in the week (Twist Ties always; Bread Bags standard-only;
  // Mini Loaf Bags + Mini Stickers mini-only). Ingredients flagged
  // trackStock: false are skipped entirely.
  const deductions: {
    ingredientId: string
    name: string
    unit: string
    deducted: number
    remainingStock: number
  }[] = []

  for (const mi of mixIngredients) {
    const ing = mi.ingredient
    if (!ing.trackStock) continue

    let applies = true
    if (ing.category === 'packaging') {
      if (ing.name === 'Bread Bags') applies = hasStandard
      else if (ing.name === 'Mini Loaf Bags' || ing.name === 'Mini Stickers') applies = hasMini
      else applies = true // Twist Ties and any other packaging: always
    }
    if (!applies) continue

    const deducted = mi.quantityPerMix * mixesCompleted
    if (deducted <= 0) continue

    deductions.push({
      ingredientId: ing.id,
      name: ing.name,
      unit: ing.unit,
      deducted,
      // Clamp at zero — stock can never go negative (Step 6 fix).
      remainingStock: Math.max(0, ing.currentStock - deducted),
    })
  }

  // Apply every deduction, the run completion, and the day completion in a
  // single transaction so stock can never end up half-deducted. Each stock
  // value is set to the pre-clamped remaining (never below zero).
  const now = new Date()
  await prisma.$transaction([
    ...deductions.map((d) =>
      prisma.ingredient.update({
        where: { id: d.ingredientId },
        data: { currentStock: d.remainingStock },
      }),
    ),
    prisma.bakery.update({
      where: { id: bakeryId },
      data: { premixCount: premixNewTotal, premixUpdatedAt: now, premixUpdatedBy: run.confirmedById },
    }),
    prisma.premixLog.create({
      data: {
        bakeryId,
        action: 'deduct',
        count: mixesCompleted,
        previous: premixPrevious,
        newTotal: premixNewTotal,
        notes: 'Auto-deducted after production run',
        createdBy: run.confirmedById,
      },
    }),
    prisma.productionRun.update({
      where: { id: run.id },
      data: { status: 'COMPLETED', completedAt: now },
    }),
    prisma.productionDay.update({
      where: { id: run.productionDayId },
      data: { status: 'COMPLETED', completedAt: now },
    }),
  ])

  // Low-stock check after deduction — same rule as inventory (<=).
  const lowStockIngredients = deductions
    .map((d) => {
      const ing = mixIngredients.find((mi) => mi.ingredient.id === d.ingredientId)?.ingredient
      return { ing, remaining: d.remainingStock }
    })
    .filter((x): x is { ing: NonNullable<typeof x.ing>; remaining: number } => !!x.ing)
    .filter((x) => x.remaining <= x.ing.lowStockThreshold)
  const lowStockAlerts = lowStockIngredients.map((x) => ({
    ingredientId: x.ing.id,
    name: x.ing.name,
    currentStock: x.remaining,
    lowStockThreshold: x.ing.lowStockThreshold,
    unit: x.ing.unit,
  }))

  // Notify owners of each ingredient that dropped to/below threshold as a
  // result of this run's deduction (best-effort — see notifyIfLowStock).
  for (const x of lowStockIngredients) {
    await notifyIfLowStock({ ...x.ing, currentStock: x.remaining })
  }

  // If every day in the week is now complete, the week is complete.
  const remainingDays = await prisma.productionDay.count({
    where: { productionWeekId: week.id, status: { not: 'COMPLETED' } },
  })
  const weekCompleted = remainingDays === 0
  if (weekCompleted) {
    await prisma.productionWeek.update({
      where: { id: week.id },
      data: { status: 'COMPLETED' },
    })
  }

  const completedRun = await prisma.productionRun.findUnique({ where: { id: run.id } })

  return {
    run: completedRun,
    deductions,
    lowStockAlerts,
    dayCompleted: true,
    weekCompleted,
  }
}

function getMixIngredients(bakeryId: string) {
  return prisma.mixIngredient.findMany({
    where: { bakeryId },
    include: { ingredient: true },
    orderBy: { ingredient: { name: 'asc' } },
  })
}

// Resolve a set of user ids → display names (preferredName ?? first name)
// in one query, for premix log/status recorder labels.
async function resolveUserNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id) => !!id))]
  const map = new Map<string, string>()
  if (unique.length === 0) return map
  const users = await prisma.user.findMany({ where: { id: { in: unique } } })
  for (const u of users) {
    map.set(u.id, u.preferredName ?? u.name.split(' ')[0])
  }
  return map
}

async function getPremixStatus(bakeryId: string) {
  const bakery = await prisma.bakery.findUniqueOrThrow({ where: { id: bakeryId } })
  const recentLogRaw = await prisma.premixLog.findMany({
    where: { bakeryId },
    orderBy: { createdAt: 'desc' },
    take: 5,
  })

  const names = await resolveUserNames([
    ...(bakery.premixUpdatedBy ? [bakery.premixUpdatedBy] : []),
    ...recentLogRaw.map((l) => l.createdBy),
  ])

  return {
    currentCount: bakery.premixCount,
    updatedAt: bakery.premixUpdatedAt ?? undefined,
    updatedByName: bakery.premixUpdatedBy ? names.get(bakery.premixUpdatedBy) : undefined,
    recentLog: recentLogRaw.map((l) => ({ ...l, createdByName: names.get(l.createdBy) })),
  }
}

async function getPremixLog(bakeryId: string, take = 10) {
  const logRaw = await prisma.premixLog.findMany({
    where: { bakeryId },
    orderBy: { createdAt: 'desc' },
    take,
  })
  const names = await resolveUserNames(logRaw.map((l) => l.createdBy))
  return logRaw.map((l) => ({ ...l, createdByName: names.get(l.createdBy) }))
}

async function updatePremix(bakeryId: string, userId: string, data: UpdatePremixDTO) {
  const bakery = await prisma.bakery.findUniqueOrThrow({ where: { id: bakeryId } })
  const previous = bakery.premixCount
  const newTotal = data.action === 'add' ? previous + data.count : data.count

  if (data.count < 0) {
    throw new ProductionValidationError('count must be >= 0')
  }
  if (newTotal < 0) {
    throw new ProductionValidationError('Resulting premix count must be >= 0')
  }

  const now = new Date()
  await prisma.$transaction([
    prisma.bakery.update({
      where: { id: bakeryId },
      data: { premixCount: newTotal, premixUpdatedAt: now, premixUpdatedBy: userId },
    }),
    prisma.premixLog.create({
      data: {
        bakeryId,
        action: data.action,
        count: data.count,
        previous,
        newTotal,
        notes: data.notes,
        createdBy: userId,
      },
    }),
  ])

  return getPremixStatus(bakeryId)
}

async function updateDayMixes(dayId: string, bakeryId: string, mixesAssigned: number) {
  if (!Number.isInteger(mixesAssigned) || mixesAssigned < 1 || mixesAssigned > MAX_MIXES_PER_DAY) {
    throw new ProductionValidationError(`mixesAssigned must be an integer between 1 and ${MAX_MIXES_PER_DAY}`)
  }

  const day = await prisma.productionDay.findFirst({
    where: { id: dayId, productionWeek: { bakeryId } },
  })
  if (!day) {
    throw new ProductionNotFoundError(`Production day ${dayId} not found`)
  }
  // Only editable before a run has started/completed.
  if (day.status !== 'PENDING' && day.status !== 'PREMIX_RECORDED') {
    throw new ProductionValidationError('Mixes can only be edited before production starts')
  }

  const updated = await prisma.productionDay.update({
    where: { id: dayId },
    data: { mixesAssigned },
  })

  // Keep the week's headline total coherent with its days after an edit.
  const days = await prisma.productionDay.findMany({ where: { productionWeekId: day.productionWeekId } })
  const totalMixesNeeded = days.reduce((sum, d) => sum + d.mixesAssigned, 0)
  await prisma.productionWeek.update({
    where: { id: day.productionWeekId },
    data: { totalMixesNeeded },
  })

  return updated
}

async function addProductionDay(weekId: string, bakeryId: string, date: Date, mixesAssigned: number) {
  if (!Number.isInteger(mixesAssigned) || mixesAssigned < 1 || mixesAssigned > MAX_MIXES_PER_DAY) {
    throw new ProductionValidationError(`mixesAssigned must be an integer between 1 and ${MAX_MIXES_PER_DAY}`)
  }

  const week = await prisma.productionWeek.findFirst({
    where: { id: weekId, bakeryId },
    include: { days: true },
  })
  if (!week) {
    throw new ProductionNotFoundError(`Production week ${weekId} not found`)
  }
  if (week.status === 'COMPLETED') {
    throw new ProductionValidationError('Cannot add a day to a completed week')
  }

  // Date must fall within the plan's Monday–Sunday week.
  const weekStart = getMostRecentMonday(week.weekOf)
  const weekEnd = getWeekEnd(weekStart)
  const newDate = new Date(date)
  if (newDate < weekStart || newDate >= weekEnd) {
    throw new ProductionValidationError("Date must fall within this plan's week")
  }
  // No duplicate day for the same calendar date.
  const clash = week.days.some((d) => {
    const existing = new Date(d.date)
    return (
      existing.getFullYear() === newDate.getFullYear() &&
      existing.getMonth() === newDate.getMonth() &&
      existing.getDate() === newDate.getDate()
    )
  })
  if (clash) {
    throw new ProductionValidationError('A production day already exists for that date')
  }

  const created = await prisma.productionDay.create({
    data: { productionWeekId: weekId, date: newDate, mixesAssigned, status: 'PENDING' },
  })

  // Recalculate the week's total mixes + day count.
  const days = await prisma.productionDay.findMany({ where: { productionWeekId: weekId } })
  await prisma.productionWeek.update({
    where: { id: weekId },
    data: {
      totalMixesNeeded: days.reduce((sum, d) => sum + d.mixesAssigned, 0),
      productionDays: days.length,
    },
  })

  return created
}

async function addMixIngredient(bakeryId: string, data: { ingredientId: string; quantityPerMix: number; unit: string }) {
  const ingredient = await prisma.ingredient.findFirst({ where: { id: data.ingredientId, bakeryId, isActive: true } })
  if (!ingredient) {
    throw new ProductionValidationError('Ingredient not found for this bakery')
  }
  const existing = await prisma.mixIngredient.findFirst({ where: { bakeryId, ingredientId: data.ingredientId } })
  if (existing) {
    throw new ProductionValidationError('That ingredient is already in the recipe')
  }
  await prisma.mixIngredient.create({
    data: { bakeryId, ingredientId: data.ingredientId, quantityPerMix: data.quantityPerMix, unit: data.unit },
  })
  return getMixIngredients(bakeryId)
}

async function updateMixIngredients(bakeryId: string, updates: MixIngredientUpdate[]) {
  // Update every provided (ingredientId) row for this bakery in one
  // transaction. Keyed by (bakeryId, ingredientId) via updateMany since
  // MixIngredient has no compound unique constraint on that pair.
  await prisma.$transaction(
    updates.map((u) =>
      prisma.mixIngredient.updateMany({
        where: { bakeryId, ingredientId: u.ingredientId },
        data: { quantityPerMix: u.quantityPerMix, unit: u.unit },
      }),
    ),
  )
  return getMixIngredients(bakeryId)
}

export const productionService = {
  calculateWeekPlan,
  createWeekPlan,
  getWeekPlan,
  recordPremix,
  startProductionRun,
  updateMixesCompleted,
  completeProductionRun,
  getMixIngredients,
  getPremixStatus,
  getPremixLog,
  updatePremix,
  updateDayMixes,
  addProductionDay,
  updateMixIngredients,
  addMixIngredient,
}
