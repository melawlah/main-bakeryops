import { Router, type NextFunction, type Request, type Response } from 'express'
import type { CreateProductDTO, CreateProductPriceInput, PortalVariant } from '@bakeryops/shared'
import { SEEDED_BAKERY_ID } from '../../config/seeded-bakery.js'
import { requireOwner } from '../auth/auth.middleware.js'
import { ProductNotFoundError, productsService } from './products.service.js'

const PORTAL_VARIANTS: PortalVariant[] = ['retail', 'wholesale']

function isPortalVariant(value: unknown): value is PortalVariant {
  return typeof value === 'string' && PORTAL_VARIANTS.includes(value as PortalVariant)
}

interface FieldError {
  field: string
  message: string
}

function validatePriceInput(rawPrice: unknown, index: number, errors: FieldError[]): CreateProductPriceInput | undefined {
  if (typeof rawPrice !== 'object' || rawPrice === null) {
    errors.push({ field: `prices[${index}]`, message: 'Must be an object' })
    return undefined
  }
  const price = rawPrice as Record<string, unknown>
  let ok = true
  if (!isPortalVariant(price.variant)) {
    errors.push({ field: `prices[${index}].variant`, message: `Must be one of: ${PORTAL_VARIANTS.join(', ')}` })
    ok = false
  }
  if (typeof price.unitPrice !== 'number' || price.unitPrice < 0) {
    errors.push({ field: `prices[${index}].unitPrice`, message: 'Must be a non-negative number' })
    ok = false
  }
  if (price.currency !== undefined && typeof price.currency !== 'string') {
    errors.push({ field: `prices[${index}].currency`, message: 'Must be a string when provided' })
    ok = false
  }
  if (!ok) return undefined
  return {
    variant: price.variant as PortalVariant,
    unitPrice: price.unitPrice as number,
    currency: typeof price.currency === 'string' ? price.currency : 'CAD',
  }
}

function validateCreateProductBody(body: unknown): { errors: FieldError[]; data?: Omit<CreateProductDTO, 'bakeryId'> } {
  const errors: FieldError[] = []

  if (typeof body !== 'object' || body === null) {
    return { errors: [{ field: 'body', message: 'Request body must be an object' }] }
  }
  const b = body as Record<string, unknown>

  if (typeof b.name !== 'string' || b.name.trim().length === 0) {
    errors.push({ field: 'name', message: 'Must be a non-empty string' })
  }
  if (b.description !== undefined && typeof b.description !== 'string') {
    errors.push({ field: 'description', message: 'Must be a string when provided' })
  }
  if (b.isActive !== undefined && typeof b.isActive !== 'boolean') {
    errors.push({ field: 'isActive', message: 'Must be a boolean when provided' })
  }

  let prices: CreateProductPriceInput[] = []
  if (!Array.isArray(b.prices) || b.prices.length === 0) {
    errors.push({ field: 'prices', message: 'Must be a non-empty array' })
  } else {
    const validated = b.prices.map((p, i) => validatePriceInput(p, i, errors))
    if (errors.length === 0) {
      prices = validated as CreateProductPriceInput[]
    }
  }

  if (errors.length > 0) {
    return { errors }
  }

  return {
    errors: [],
    data: {
      name: (b.name as string).trim(),
      description: b.description as string | undefined,
      isActive: typeof b.isActive === 'boolean' ? b.isActive : true,
      prices,
    },
  }
}

export const productsRouter = Router()

// Product prices are financial data. This router is all-authenticated because
// non-managers need the catalog (the Production page reads loavesPerMix/bagType),
// but they must not receive `prices` — the only price consumers are the New Order
// drawer (owner/admin) and Settings → Products (owner). Fields set to
// `undefined` are dropped from the JSON entirely, same trick as
// orders.service.sanitizeOrderForStaff.
//
// Deliberately an ALLOW-list on role: only OWNER/ADMIN get prices. Checking for
// `role === 'STAFF'` instead meant adding DRIVER silently handed prices to the
// new role — any future role must opt in, not be remembered.
const ROLES_ALLOWED_PRICES = ['OWNER', 'ADMIN']

function stripPricesUnlessManager<T extends { prices?: unknown }>(product: T, role?: string) {
  return ROLES_ALLOWED_PRICES.includes(role ?? '') ? product : { ...product, prices: undefined }
}

productsRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const products = await productsService.getAll(SEEDED_BAKERY_ID)
    res.json(products.map((p) => stripPricesUnlessManager(p, req.user?.role)))
  } catch (err) {
    next(err)
  }
})

productsRouter.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const product = await productsService.getById(req.params.id, SEEDED_BAKERY_ID)
    if (!product) {
      return res.status(404).json({ error: `Product ${req.params.id} not found` })
    }
    res.json(stripPricesUnlessManager(product, req.user?.role))
  } catch (err) {
    next(err)
  }
})

productsRouter.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { errors, data } = validateCreateProductBody(req.body)
    if (errors.length > 0 || !data) {
      return res.status(400).json({ errors })
    }

    const product = await productsService.create({ ...data, bakeryId: SEEDED_BAKERY_ID })
    res.status(201).json(product)
  } catch (err) {
    next(err)
  }
})

productsRouter.patch('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const errors: FieldError[] = []
    const b = (req.body ?? {}) as Record<string, unknown>

    if (b.name !== undefined && (typeof b.name !== 'string' || b.name.trim().length === 0)) {
      errors.push({ field: 'name', message: 'Must be a non-empty string when provided' })
    }
    if (b.description !== undefined && typeof b.description !== 'string') {
      errors.push({ field: 'description', message: 'Must be a string when provided' })
    }
    if (b.isActive !== undefined && typeof b.isActive !== 'boolean') {
      errors.push({ field: 'isActive', message: 'Must be a boolean when provided' })
    }
    if (b.loavesPerMix !== undefined && (typeof b.loavesPerMix !== 'number' || b.loavesPerMix < 1)) {
      errors.push({ field: 'loavesPerMix', message: 'Must be a number >= 1 when provided' })
    }
    if (b.bagType !== undefined && b.bagType !== 'regular' && b.bagType !== 'mini') {
      errors.push({ field: 'bagType', message: "Must be 'regular' or 'mini' when provided" })
    }
    if (errors.length > 0) {
      return res.status(400).json({ errors })
    }

    const product = await productsService.update(req.params.id, SEEDED_BAKERY_ID, {
      name: b.name as string | undefined,
      description: b.description as string | undefined,
      loavesPerMix: b.loavesPerMix as number | undefined,
      bagType: b.bagType as 'regular' | 'mini' | undefined,
      isActive: b.isActive as boolean | undefined,
    })
    res.json(product)
  } catch (err) {
    if (err instanceof ProductNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    next(err)
  }
})

productsRouter.patch('/:id/prices', requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const errors: FieldError[] = []
    const price = validatePriceInput(req.body, 0, errors)
    if (errors.length > 0 || !price) {
      return res.status(400).json({ errors: errors.map((e) => ({ ...e, field: e.field.replace('prices[0].', '') })) })
    }

    const updated = await productsService.updatePrice(
      req.params.id,
      SEEDED_BAKERY_ID,
      price.variant,
      price.unitPrice,
      price.currency,
    )
    res.json(updated)
  } catch (err) {
    if (err instanceof ProductNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    next(err)
  }
})

productsRouter.delete('/:id', requireOwner, async (req: Request, res: Response, next: NextFunction) => {
  try {
    await productsService.archive(req.params.id, SEEDED_BAKERY_ID)
    res.status(204).send()
  } catch (err) {
    if (err instanceof ProductNotFoundError) {
      return res.status(404).json({ error: err.message })
    }
    next(err)
  }
})
