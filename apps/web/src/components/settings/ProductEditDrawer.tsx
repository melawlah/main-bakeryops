import { useEffect, useState } from 'react'
import type { Product } from '@bakeryops/shared'
import { apiClient } from '../../lib/api'

interface ProductEditDrawerProps {
  product: Product | null
  onClose: () => void
  onSaved: (message: string) => void
}

function priceFor(product: Product | null, variant: 'wholesale' | 'retail'): string {
  const p = product?.prices.find((pr) => pr.variant === variant)
  return p ? String(p.unitPrice) : ''
}

function ProductEditDrawer({ product, onClose, onSaved }: ProductEditDrawerProps) {
  const open = product !== null

  const [name, setName] = useState('')
  const [wholesale, setWholesale] = useState('')
  const [retail, setRetail] = useState('')
  const [loavesPerMix, setLoavesPerMix] = useState('')
  const [bagType, setBagType] = useState<'regular' | 'mini'>('regular')

  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    if (!product) return
    setName(product.name)
    setWholesale(priceFor(product, 'wholesale'))
    setRetail(priceFor(product, 'retail'))
    setLoavesPerMix(String(product.loavesPerMix))
    setBagType(product.bagType)
    setErrors({})
    setSubmitError(null)
  }, [product])

  function validate(): Record<string, string> {
    const next: Record<string, string> = {}
    if (name.trim().length === 0) next.name = 'Name is required'
    const w = Number(wholesale)
    const r = Number(retail)
    const l = Number(loavesPerMix)
    if (wholesale.trim().length === 0 || Number.isNaN(w) || w < 0) next.wholesale = 'Must be a number ≥ 0'
    if (retail.trim().length === 0 || Number.isNaN(r) || r < 0) next.retail = 'Must be a number ≥ 0'
    if (loavesPerMix.trim().length === 0 || Number.isNaN(l) || l < 1) next.loavesPerMix = 'Must be a number ≥ 1'
    return next
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (!product) return
    const next = validate()
    setErrors(next)
    setSubmitError(null)
    if (Object.keys(next).length > 0) return

    setIsSubmitting(true)
    try {
      await apiClient.patch(`/api/products/${product.id}`, {
        name: name.trim(),
        loavesPerMix: Number(loavesPerMix),
        bagType,
      })
      // Prices go through the dedicated endpoint, one call per variant.
      await apiClient.patch(`/api/products/${product.id}/prices`, {
        variant: 'wholesale',
        unitPrice: Number(wholesale),
        currency: 'CAD',
      })
      await apiClient.patch(`/api/products/${product.id}/prices`, {
        variant: 'retail',
        unitPrice: Number(retail),
        currency: 'CAD',
      })
      onSaved('Product updated')
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <>
      <div
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-espresso/20 transition-opacity duration-300 ${
          open ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      />
      <div
        className={`fixed inset-x-0 bottom-0 z-50 max-h-[90vh] overflow-y-auto rounded-t-2xl bg-flour-white p-6 transition-transform duration-300 md:inset-y-0 md:right-0 md:left-auto md:h-full md:max-h-none md:w-full md:max-w-md md:rounded-t-none md:rounded-l-2xl md:p-8 ${
          open ? 'translate-x-0 translate-y-0' : 'translate-y-full md:translate-y-0 md:translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl text-espresso">Edit product</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center text-espresso/40 hover:text-espresso"
          >
            ×
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-5">
          <div>
            <label htmlFor="productName" className="block text-sm font-medium text-espresso">
              Product name
            </label>
            <input
              id="productName"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            {errors.name && <p className="mt-1 text-xs text-brick-oven">{errors.name}</p>}
          </div>

          <div>
            <label htmlFor="wholesale" className="block text-sm font-medium text-espresso">
              Wholesale price (CAD)
            </label>
            <input
              id="wholesale"
              type="number"
              step="0.01"
              value={wholesale}
              onChange={(e) => setWholesale(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            {errors.wholesale && <p className="mt-1 text-xs text-brick-oven">{errors.wholesale}</p>}
          </div>

          <div>
            <label htmlFor="retail" className="block text-sm font-medium text-espresso">
              Retail price (CAD)
            </label>
            <input
              id="retail"
              type="number"
              step="0.01"
              value={retail}
              onChange={(e) => setRetail(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            {errors.retail && <p className="mt-1 text-xs text-brick-oven">{errors.retail}</p>}
          </div>

          <div>
            <label htmlFor="loavesPerMix" className="block text-sm font-medium text-espresso">
              Loaves per mix
            </label>
            <input
              id="loavesPerMix"
              type="number"
              value={loavesPerMix}
              onChange={(e) => setLoavesPerMix(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            <p className="mt-1 text-xs text-espresso/40">Used to calculate mixes needed from orders</p>
            {errors.loavesPerMix && <p className="mt-1 text-xs text-brick-oven">{errors.loavesPerMix}</p>}
          </div>

          <div>
            <label htmlFor="bagType" className="block text-sm font-medium text-espresso">
              Bag type
            </label>
            <select
              id="bagType"
              value={bagType}
              onChange={(e) => setBagType(e.target.value as 'regular' | 'mini')}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            >
              <option value="regular">Regular</option>
              <option value="mini">Mini</option>
            </select>
          </div>

          {submitError && <p className="text-xs text-brick-oven">{submitError}</p>}

          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-12 w-full rounded-lg bg-brick-oven text-white disabled:opacity-60"
          >
            {isSubmitting ? 'Saving...' : 'Save changes'}
          </button>
        </form>
      </div>
    </>
  )
}

export default ProductEditDrawer
