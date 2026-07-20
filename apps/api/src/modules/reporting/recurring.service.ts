import type { CreateRecurringCostDTO, UpdateRecurringCostDTO, WeeklyLabourCost } from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'
import { getMostRecentMonday, getWeekEnd } from '../../lib/week.js'
import { pairClockEvents } from '../staff/clock.service.js'

export class RecurringCostNotFoundError extends Error {
  constructor(id: string) {
    super(`Recurring cost ${id} not found`)
    this.name = 'RecurringCostNotFoundError'
  }
}

export class DuplicateRecurringCostError extends Error {
  constructor(description: string) {
    super(`A recurring cost called "${description}" already exists`)
    this.name = 'DuplicateRecurringCostError'
  }
}

function getAll(bakeryId: string) {
  return prisma.recurringCost.findMany({
    where: { bakeryId, isActive: true },
    orderBy: { createdAt: 'asc' },
  })
}

async function create(bakeryId: string, data: CreateRecurringCostDTO) {
  // Descriptions are unique per bakery (@@unique([bakeryId, description])).
  // A soft-deleted (isActive:false) row with the same description would still
  // collide, so reactivate it instead of failing on the constraint.
  const existing = await prisma.recurringCost.findUnique({
    where: { bakeryId_description: { bakeryId, description: data.description } },
  })
  if (existing) {
    if (existing.isActive) throw new DuplicateRecurringCostError(data.description)
    return prisma.recurringCost.update({
      where: { id: existing.id },
      data: { category: data.category, defaultAmount: data.defaultAmount, currency: data.currency ?? 'CAD', isActive: true },
    })
  }
  return prisma.recurringCost.create({
    data: {
      bakeryId,
      category: data.category,
      description: data.description,
      defaultAmount: data.defaultAmount,
      currency: data.currency ?? 'CAD',
    },
  })
}

async function update(id: string, bakeryId: string, data: UpdateRecurringCostDTO) {
  const existing = await prisma.recurringCost.findFirst({ where: { id, bakeryId } })
  if (!existing) throw new RecurringCostNotFoundError(id)
  return prisma.recurringCost.update({
    where: { id },
    data: {
      ...(data.category !== undefined ? { category: data.category } : {}),
      ...(data.description !== undefined ? { description: data.description } : {}),
      ...(data.defaultAmount !== undefined ? { defaultAmount: data.defaultAmount } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
    },
  })
}

async function deactivate(id: string, bakeryId: string) {
  const existing = await prisma.recurringCost.findFirst({ where: { id, bakeryId } })
  if (!existing) throw new RecurringCostNotFoundError(id)
  return prisma.recurringCost.update({ where: { id }, data: { isActive: false } })
}

// Weekly labour cost from staff clock records × the bakery's hourly rate.
// Lives here (not reporting.service) so autopopulateWeek can use it without
// a circular import — reporting.service already imports this module. Hours
// are attributed to the clock-in; an open clock-in accrues only up to the
// week's end (never runaway to "now" for a past week). Overnight shifts are
// handled by pairClockEvents' full-timestamp pairing.
async function calculateLabourCost(bakeryId: string, weekOf: Date): Promise<WeeklyLabourCost> {
  const weekStart = getMostRecentMonday(weekOf)
  const weekEnd = getWeekEnd(weekStart)

  const bakery = await prisma.bakery.findUnique({ where: { id: bakeryId } })
  const labourRatePerHour = bakery?.labourRatePerHour ?? 15.65

  const events = await prisma.clockEvent.findMany({
    where: { bakeryId, clockedAt: { gte: weekStart, lt: weekEnd } },
    orderBy: { clockedAt: 'asc' },
  })

  const byUser = new Map<string, { type: string; clockedAt: Date }[]>()
  for (const e of events) {
    const arr = byUser.get(e.userId) ?? []
    arr.push({ type: e.type, clockedAt: e.clockedAt })
    byUser.set(e.userId, arr)
  }

  const userIds = [...byUser.keys()]
  const users = userIds.length
    ? await prisma.user.findMany({ where: { id: { in: userIds } } })
    : []
  const nameById = new Map(users.map((u) => [u.id, u.preferredName ?? u.name]))

  const staffBreakdown = userIds
    .map((userId) => {
      const pairs = pairClockEvents(byUser.get(userId) ?? [], weekEnd)
      const hoursWorked = Math.round(pairs.reduce((s, p) => s + p.hours, 0) * 100) / 100
      return {
        userId,
        userName: nameById.get(userId) ?? 'Unknown',
        hoursWorked,
        labourCost: Math.round(hoursWorked * labourRatePerHour * 100) / 100,
      }
    })
    .filter((s) => s.hoursWorked > 0)
    .sort((a, b) => b.hoursWorked - a.hoursWorked)

  const totalHours = Math.round(staffBreakdown.reduce((s, x) => s + x.hoursWorked, 0) * 100) / 100
  const totalCost = Math.round(totalHours * labourRatePerHour * 100) / 100
  return { totalHours, labourRatePerHour, totalCost, staffBreakdown }
}

// Copies active recurring costs into a week's OperatingCost rows, and
// (separately) adds an auto-calculated labour line from clock records.
//
// The recurring copy is defensive PER COST: each active recurring cost is
// added only if the week has no OperatingCost with that recurringCostId yet.
// This is what prevents the duplicate-costs bug — the old all-or-nothing
// "week has any operating cost?" guard could double-populate if the set of
// recurring costs changed between generations. Consequence: deleting a
// recurring line for one week is not permanent — regenerating re-adds it
// (there's no per-week tombstone); manual/non-recurring lines are untouched.
async function autopopulateWeek(bakeryId: string, weekOf: Date) {
  const weekStart = getMostRecentMonday(weekOf)
  const weekEnd = getWeekEnd(weekStart)

  // Insert every active recurring cost for the week in a single statement.
  // `skipDuplicates` compiles to INSERT ... ON CONFLICT DO NOTHING against the
  // @@unique([bakeryId, recurringCostId, weekOf]) index — atomic and fully
  // concurrency-safe, so overlapping report generations (e.g. React
  // StrictMode's double effect, or a rapid refresh) can never duplicate a
  // line. Replaces the old check-then-act findFirst/create loop, which had a
  // race that inserted duplicates under concurrent calls.
  const recurring = await prisma.recurringCost.findMany({ where: { bakeryId, isActive: true } })
  if (recurring.length > 0) {
    await prisma.operatingCost.createMany({
      data: recurring.map((rc) => ({
        bakeryId,
        category: rc.category,
        description: rc.description,
        amount: rc.defaultAmount,
        currency: rc.currency,
        weekOf: weekStart,
        isRecurring: true,
        recurringCostId: rc.id,
      })),
      skipDuplicates: true,
    })
  }

  // Labour: add once if the week has no labour line yet and there are hours.
  const existingLabour = await prisma.operatingCost.findFirst({
    where: { bakeryId, category: 'labour', weekOf: { gte: weekStart, lt: weekEnd } },
  })
  if (!existingLabour) {
    const labour = await calculateLabourCost(bakeryId, weekStart)
    if (labour.totalHours > 0) {
      await prisma.operatingCost.create({
        data: {
          bakeryId,
          category: 'labour',
          description: `Weekly staff — ${labour.totalHours.toFixed(1)} hrs`,
          amount: labour.totalCost,
          currency: 'CAD',
          weekOf: weekStart,
          isRecurring: false,
        },
      })
    }
  }

  return prisma.operatingCost.findMany({
    where: { bakeryId, weekOf: { gte: weekStart, lt: weekEnd } },
  })
}

export const recurringService = {
  getAll,
  create,
  update,
  deactivate,
  autopopulateWeek,
  calculateLabourCost,
}
