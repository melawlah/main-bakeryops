import type { CreateIngredientDTO, IngredientCategory, UpdateStockDTO } from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'
import { notificationsService } from '../notifications/index.js'

// Fire a low-stock notification to owners when an ingredient is at/below its
// threshold. Best-effort — never let a notification failure break the write.
export async function notifyIfLowStock(ingredient: {
  id: string
  bakeryId: string
  name: string
  currentStock: number
  lowStockThreshold: number
  packSize: number
  packUnit: string
}) {
  if (ingredient.currentStock > ingredient.lowStockThreshold) return
  const packs = Math.round(ingredient.currentStock / ingredient.packSize)
  const reorderPacks = Math.round(ingredient.lowStockThreshold / ingredient.packSize)
  try {
    await notificationsService.sendToOwners(ingredient.bakeryId, {
      type: 'low_stock',
      title: '⚠️ Low stock alert',
      body: `${ingredient.name} is running low — ${packs} ${ingredient.packUnit}${packs === 1 ? '' : 's'} remaining (threshold: ${reorderPacks} ${ingredient.packUnit}${reorderPacks === 1 ? '' : 's'})`,
      url: '/wholesale/inventory',
      data: { ingredientId: ingredient.id },
    })
  } catch (err) {
    console.error('[inventory] low-stock notification failed', err)
  }
}

export class IngredientNotFoundError extends Error {
  constructor(id: string) {
    super(`Ingredient ${id} not found`)
    this.name = 'IngredientNotFoundError'
  }
}

function isLowStock(currentStock: number, lowStockThreshold: number): boolean {
  return currentStock <= lowStockThreshold
}

// A minimal shape of the fields calculatePacks needs — works for both the
// Prisma row (category is a plain string) and the shared Ingredient type.
interface PackableIngredient {
  unit: string
  packSize: number
  packUnit: string
  currentStock: number
  lowStockThreshold: number
}

function formatPacks(packs: number, ing: PackableIngredient): string {
  const total = packs * ing.packSize
  if (ing.unit === 'count') {
    return `${Math.round(packs)} × ${ing.packSize} ${ing.packUnit} (${Math.round(total)} total)`
  }
  const rounded = Math.round(packs * 10) / 10
  return `${rounded} × ${ing.packSize}${ing.unit} ${ing.packUnit} (${Math.round(total)}${ing.unit} total)`
}

// Enriches an ingredient row with pack-unit figures + display strings.
// Exported so reporting (threshold suggestions) can reuse packDisplay.
// No shared-type return annotation — Prisma's `category` is a plain string,
// same convention as every other service here.
export function calculatePacks<T extends PackableIngredient>(ingredient: T) {
  const packSize = ingredient.packSize || 1
  const packsOnHand = ingredient.currentStock / packSize
  const packsAtThreshold = ingredient.lowStockThreshold / packSize
  return {
    ingredient,
    packsOnHand,
    packsAtThreshold,
    totalKg: ingredient.currentStock,
    thresholdKg: ingredient.lowStockThreshold,
    packDisplay: formatPacks(packsOnHand, ingredient),
    thresholdDisplay: formatPacks(packsAtThreshold, ingredient),
    isLow: isLowStock(ingredient.currentStock, ingredient.lowStockThreshold),
    isGettingLow: ingredient.currentStock <= ingredient.lowStockThreshold * 1.5,
  }
}

async function getAll(bakeryId: string) {
  const active = await prisma.ingredient.findMany({
    where: { bakeryId, isActive: true },
    orderBy: { name: 'asc' },
  })

  const all = active.map((i) => calculatePacks(i))
  const ingredients = all.filter((x) => x.ingredient.category === 'ingredient')
  const packaging = all.filter((x) => x.ingredient.category === 'packaging')
  const lowStockItems = all.filter((x) => x.isLow)

  return {
    ingredients,
    packaging,
    lowStockCount: lowStockItems.length,
    lowStockItems,
  }
}

function getById(id: string, bakeryId: string) {
  return prisma.ingredient.findFirst({ where: { id, bakeryId } })
}

function create(bakeryId: string, data: CreateIngredientDTO) {
  return prisma.ingredient.create({
    data: {
      bakeryId,
      name: data.name,
      category: data.category,
      unit: data.unit,
      packSize: data.packSize,
      packUnit: data.packUnit,
      currentStock: data.currentStock,
      lowStockThreshold: data.lowStockThreshold,
      unitCost: data.unitCost,
      notes: data.notes,
    },
  })
}

// Stock is entered in packs; converted to the base unit for storage.
async function updateStock(id: string, bakeryId: string, data: UpdateStockDTO) {
  const existing = await prisma.ingredient.findFirst({ where: { id, bakeryId } })
  if (!existing) {
    throw new IngredientNotFoundError(id)
  }

  const newStockInBaseUnit = data.packsCount * existing.packSize

  // "Logs the change" — no StockAdjustment table yet (see CLAUDE.md); a
  // structured console line + persisting any note onto the ingredient.
  console.log(
    `[inventory] ${existing.name} (${id}): ${existing.currentStock}${existing.unit} -> ${newStockInBaseUnit}${existing.unit} (${data.packsCount} ${existing.packUnit})${data.notes ? ` — ${data.notes}` : ''}`,
  )

  const updated = await prisma.ingredient.update({
    where: { id },
    data: {
      currentStock: newStockInBaseUnit,
      ...(data.notes !== undefined ? { notes: data.notes } : {}),
    },
  })

  await notifyIfLowStock(updated)
  return updated
}

// Threshold is also entered in packs; converted to the base unit.
async function updateThreshold(id: string, bakeryId: string, packsCount: number) {
  const existing = await prisma.ingredient.findFirst({ where: { id, bakeryId } })
  if (!existing) {
    throw new IngredientNotFoundError(id)
  }

  return prisma.ingredient.update({
    where: { id },
    data: { lowStockThreshold: packsCount * existing.packSize },
  })
}

// unitCost may be null (to clear a previously-set cost) as well as a number
// or undefined (leave unchanged) — hence the widened type over the shared DTO.
async function update(
  id: string,
  bakeryId: string,
  data: Omit<Partial<CreateIngredientDTO>, 'unitCost'> & { unitCost?: number | null },
) {
  const existing = await prisma.ingredient.findFirst({ where: { id, bakeryId } })
  if (!existing) {
    throw new IngredientNotFoundError(id)
  }

  return prisma.ingredient.update({
    where: { id },
    data: {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.category !== undefined ? { category: data.category as IngredientCategory } : {}),
      ...(data.unit !== undefined ? { unit: data.unit } : {}),
      ...(data.packSize !== undefined ? { packSize: data.packSize } : {}),
      ...(data.packUnit !== undefined ? { packUnit: data.packUnit } : {}),
      ...(data.currentStock !== undefined ? { currentStock: data.currentStock } : {}),
      ...(data.lowStockThreshold !== undefined ? { lowStockThreshold: data.lowStockThreshold } : {}),
      ...(data.unitCost !== undefined ? { unitCost: data.unitCost } : {}),
      ...(data.notes !== undefined ? { notes: data.notes } : {}),
    },
  })
}

async function archive(id: string, bakeryId: string) {
  const existing = await prisma.ingredient.findFirst({ where: { id, bakeryId } })
  if (!existing) {
    throw new IngredientNotFoundError(id)
  }

  return prisma.ingredient.update({
    where: { id },
    data: { isActive: false },
  })
}

export const inventoryService = {
  getAll,
  getById,
  create,
  updateStock,
  updateThreshold,
  update,
  archive,
}
