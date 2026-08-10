import type { UpdateBakeryProfileDTO } from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'

// The bakery row has no dedicated defaultCurrency column yet — the catalog
// currency lives on ProductPrice (all 'CAD' today). Rather than add a
// column mid-brief, the profile reads/writes currency against every
// ProductPrice for the bakery's products, treating them as one catalog
// currency (which they already are in practice — see products.service.ts).
async function getProfile(bakeryId: string) {
  const bakery = await prisma.bakery.findUniqueOrThrow({ where: { id: bakeryId } })
  const anyPrice = await prisma.productPrice.findFirst({
    where: { product: { bakeryId } },
    orderBy: { updatedAt: 'desc' },
  })
  return {
    id: bakery.id,
    name: bakery.name,
    defaultCurrency: anyPrice?.currency ?? 'CAD',
    premixCount: bakery.premixCount,
    premixUpdatedAt: bakery.premixUpdatedAt ?? undefined,
    premixUpdatedBy: bakery.premixUpdatedBy ?? undefined,
    labourRatePerHour: bakery.labourRatePerHour,
    timezone: bakery.timezone,
  }
}

async function updateProfile(bakeryId: string, data: UpdateBakeryProfileDTO) {
  if (data.name !== undefined) {
    await prisma.bakery.update({ where: { id: bakeryId }, data: { name: data.name } })
  }
  if (data.timezone !== undefined) {
    await prisma.bakery.update({ where: { id: bakeryId }, data: { timezone: data.timezone } })
  }
  if (data.defaultCurrency !== undefined) {
    // Apply the catalog currency across every price row for this bakery.
    await prisma.productPrice.updateMany({
      where: { product: { bakeryId } },
      data: { currency: data.defaultCurrency },
    })
  }
  return getProfile(bakeryId)
}

async function updateLabourRate(bakeryId: string, rate: number) {
  await prisma.bakery.update({ where: { id: bakeryId }, data: { labourRatePerHour: rate } })
  return getProfile(bakeryId)
}

export const bakeryService = {
  getProfile,
  updateProfile,
  updateLabourRate,
}
