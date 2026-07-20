import { useEffect, useMemo, useState } from 'react'
import type { Ingredient, InventoryOverview, MixIngredient } from '@bakeryops/shared'
import { apiClient } from '../../lib/api'

interface AddToRecipeDrawerProps {
  open: boolean
  // Ingredient ids already in the recipe — filtered out of the picker.
  existingIngredientIds: string[]
  onClose: () => void
  onAdded: (message: string) => void
}

function AddToRecipeDrawer({ open, existingIngredientIds, onClose, onAdded }: AddToRecipeDrawerProps) {
  const [inventory, setInventory] = useState<Ingredient[]>([])
  const [ingredientId, setIngredientId] = useState('')
  const [quantity, setQuantity] = useState('')
  const [unit, setUnit] = useState('')
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    if (!open) return
    setIngredientId('')
    setQuantity('')
    setUnit('')
    setSubmitError(null)
    apiClient.get<InventoryOverview>('/api/inventory').then((inv) => {
      setInventory([...inv.ingredients, ...inv.packaging].map((x) => x.ingredient))
    })
  }, [open])

  const addable = useMemo(() => {
    const inRecipe = new Set(existingIngredientIds)
    return inventory.filter((i) => !inRecipe.has(i.id))
  }, [inventory, existingIngredientIds])

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    setSubmitError(null)
    const qty = Number(quantity)
    if (!ingredientId || quantity.trim().length === 0 || Number.isNaN(qty) || qty < 0 || unit.trim().length === 0) {
      setSubmitError('Pick an ingredient and enter a valid quantity and unit.')
      return
    }
    setIsSubmitting(true)
    try {
      await apiClient.post<MixIngredient[]>('/api/production/mix-ingredients/add', {
        ingredientId,
        quantityPerMix: qty,
        unit: unit.trim(),
      })
      onAdded('Added to recipe')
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
          <h2 className="font-display text-xl text-espresso">Add ingredient to recipe</h2>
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
            <label htmlFor="recipeIngredient" className="block text-sm font-medium text-espresso">
              Ingredient
            </label>
            <select
              id="recipeIngredient"
              value={ingredientId}
              onChange={(e) => {
                setIngredientId(e.target.value)
                const ing = addable.find((i) => i.id === e.target.value)
                setUnit(ing?.unit ?? '')
              }}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            >
              <option value="">Select ingredient…</option>
              {addable.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
            {addable.length === 0 && (
              <p className="mt-1 text-xs text-espresso/40">Every active inventory item is already in the recipe.</p>
            )}
          </div>

          <div>
            <label htmlFor="recipeQty" className="block text-sm font-medium text-espresso">
              Quantity per mix
            </label>
            <input
              id="recipeQty"
              type="number"
              step="any"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
          </div>

          <div>
            <label htmlFor="recipeUnit" className="block text-sm font-medium text-espresso">
              Unit
            </label>
            <input
              id="recipeUnit"
              type="text"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              placeholder="auto-filled from ingredient"
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
          </div>

          {submitError && <p className="text-xs text-brick-oven">{submitError}</p>}

          <button
            type="submit"
            disabled={isSubmitting || addable.length === 0}
            className="min-h-12 w-full rounded-lg bg-brick-oven text-white disabled:opacity-60"
          >
            {isSubmitting ? 'Adding...' : 'Add to recipe'}
          </button>
        </form>
      </div>
    </>
  )
}

export default AddToRecipeDrawer
