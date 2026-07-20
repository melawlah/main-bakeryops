import type { CreateOperatingCostDTO, OperatingCostCategory } from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'
import { getMostRecentMonday, getWeekEnd } from '../../lib/week.js'

export class OperatingCostNotFoundError extends Error {
  constructor(id: string) {
    super(`Operating cost ${id} not found`)
    this.name = 'OperatingCostNotFoundError'
  }
}

// Costs are stored against the Monday of the week they apply to. A caller
// might pass any date within that week (or the Monday itself) — normalize
// to the same Monday-Sunday boundary used everywhere else (dashboard,
// orders week filtering) and match by range rather than exact-timestamp
// equality, which would be fragile against time-of-day differences.
function getAll(bakeryId: string, weekOf: Date) {
  const weekStart = getMostRecentMonday(weekOf)
  const weekEnd = getWeekEnd(weekStart)

  return prisma.operatingCost.findMany({
    where: { bakeryId, weekOf: { gte: weekStart, lt: weekEnd } },
    orderBy: { createdAt: 'desc' },
  })
}

function create(bakeryId: string, data: CreateOperatingCostDTO) {
  return prisma.operatingCost.create({
    data: {
      bakeryId,
      category: data.category,
      description: data.description,
      amount: data.amount,
      currency: data.currency ?? 'CAD',
      weekOf: getMostRecentMonday(new Date(data.weekOf)),
      isRecurring: data.isRecurring ?? false,
      recurringCostId: data.recurringCostId,
    },
  })
}

async function update(id: string, bakeryId: string, data: Partial<CreateOperatingCostDTO>) {
  const existing = await prisma.operatingCost.findFirst({ where: { id, bakeryId } })
  if (!existing) {
    throw new OperatingCostNotFoundError(id)
  }

  return prisma.operatingCost.update({
    where: { id },
    data: {
      ...(data.category !== undefined ? { category: data.category as OperatingCostCategory } : {}),
      ...(data.description !== undefined ? { description: data.description } : {}),
      ...(data.amount !== undefined ? { amount: data.amount } : {}),
      ...(data.currency !== undefined ? { currency: data.currency } : {}),
      ...(data.weekOf !== undefined ? { weekOf: getMostRecentMonday(new Date(data.weekOf)) } : {}),
    },
  })
}

async function deleteCost(id: string, bakeryId: string) {
  const existing = await prisma.operatingCost.findFirst({ where: { id, bakeryId } })
  if (!existing) {
    throw new OperatingCostNotFoundError(id)
  }

  // Hard delete, per the brief — this is user-entered bookkeeping data,
  // not order/business history that needs a soft-delete audit trail.
  await prisma.operatingCost.delete({ where: { id } })
}

export const costsService = {
  getWeekCosts: getAll,
  create,
  update,
  delete: deleteCost,
}
