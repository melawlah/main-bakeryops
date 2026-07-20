import type { CreateProductDTO, PortalVariant, UpdateProductDTO } from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'

export class ProductNotFoundError extends Error {
  constructor(id: string) {
    super(`Product ${id} not found`)
    this.name = 'ProductNotFoundError'
  }
}

function getAll(bakeryId: string) {
  return prisma.product.findMany({
    where: { bakeryId, isActive: true },
    include: { prices: true },
    orderBy: { name: 'asc' },
  })
}

function getById(id: string, bakeryId: string) {
  return prisma.product.findFirst({
    where: { id, bakeryId },
    include: { prices: true },
  })
}

function create(data: CreateProductDTO) {
  return prisma.$transaction(async (tx) => {
    const product = await tx.product.create({
      data: {
        bakeryId: data.bakeryId,
        name: data.name,
        description: data.description,
        isActive: data.isActive,
        prices: { create: data.prices },
      },
      include: { prices: true },
    })
    return product
  })
}

async function update(id: string, bakeryId: string, data: UpdateProductDTO) {
  const existing = await prisma.product.findFirst({ where: { id, bakeryId } })
  if (!existing) {
    throw new ProductNotFoundError(id)
  }

  return prisma.product.update({
    where: { id },
    data: {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.description !== undefined ? { description: data.description } : {}),
      ...(data.loavesPerMix !== undefined ? { loavesPerMix: data.loavesPerMix } : {}),
      ...(data.bagType !== undefined ? { bagType: data.bagType } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
    },
    include: { prices: true },
  })
}

// ProductPrice has no compound unique key on (productId, variant) in the
// schema (see schema.prisma) — this looks up the existing row for that
// pair itself and updates it if found, or creates one if this is the
// product's first price for that variant, rather than relying on a DB
// upsert. TODO: add a @@unique([productId, variant]) constraint in a
// future migration so this can't drift into duplicate rows under
// concurrent writes.
async function updatePrice(productId: string, bakeryId: string, variant: PortalVariant, unitPrice: number, currency: string) {
  const product = await prisma.product.findFirst({ where: { id: productId, bakeryId } })
  if (!product) {
    throw new ProductNotFoundError(productId)
  }

  const existing = await prisma.productPrice.findFirst({ where: { productId, variant } })
  if (existing) {
    return prisma.productPrice.update({
      where: { id: existing.id },
      data: { unitPrice, currency },
    })
  }

  return prisma.productPrice.create({
    data: { productId, variant, unitPrice, currency },
  })
}

async function archive(id: string, bakeryId: string) {
  const existing = await prisma.product.findFirst({ where: { id, bakeryId } })
  if (!existing) {
    throw new ProductNotFoundError(id)
  }

  return prisma.product.update({
    where: { id },
    data: { isActive: false },
  })
}

// Used internally by orders.service.ts to resolve the price to charge —
// never trust a unitPrice sent from the client.
function getPriceForVariant(productId: string, variant: PortalVariant) {
  return prisma.productPrice.findFirst({ where: { productId, variant } })
}

export const productsService = {
  getAll,
  getById,
  create,
  update,
  updatePrice,
  archive,
  getPriceForVariant,
}
