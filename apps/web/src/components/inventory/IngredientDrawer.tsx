import { useEffect, useState } from 'react'
import type { CreateIngredientDTO, Ingredient, IngredientCategory } from '@bakeryops/shared'
import { apiClient } from '../../lib/api'
import { formatPackLine, roundPacks } from '../../utils/packs'

interface IngredientDrawerProps {
  open: boolean
  ingredient: Ingredient | null
  onClose: () => void
  onSaved: (message: string) => void
  onArchived: (message: string) => void
}

const CATEGORY_OPTIONS: { value: IngredientCategory; label: string }[] = [
  { value: 'ingredient', label: 'Ingredient' },
  { value: 'packaging', label: 'Packaging' },
]

const UNIT_OPTIONS = ['kg', 'L', 'count'] as const
const OTHER = 'other'
const PACK_UNIT_OPTIONS = ['bag', 'crate', 'pack', 'bucket'] as const

function IngredientDrawer({ open, ingredient, onClose, onSaved, onArchived }: IngredientDrawerProps) {
  const isEdit = ingredient !== null

  const [name, setName] = useState('')
  const [category, setCategory] = useState<IngredientCategory>('ingredient')
  const [unitSelect, setUnitSelect] = useState<string>('kg')
  const [customUnit, setCustomUnit] = useState('')
  const [packSize, setPackSize] = useState('1')
  const [packUnitSelect, setPackUnitSelect] = useState<string>('bag')
  const [customPackUnit, setCustomPackUnit] = useState('')
  // Both entered in PACKS; converted to base units on submit.
  const [stockPacks, setStockPacks] = useState('')
  const [thresholdPacks, setThresholdPacks] = useState('')
  // Cost per base unit (kg/count) in CAD — edit mode only; drives P&L COGS.
  const [unitCost, setUnitCost] = useState('')
  const [notes, setNotes] = useState('')

  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const [showArchiveConfirm, setShowArchiveConfirm] = useState(false)
  const [isArchiving, setIsArchiving] = useState(false)
  const [archiveError, setArchiveError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setName(ingredient?.name ?? '')
    setCategory(ingredient?.category ?? 'ingredient')
    if (ingredient && !(UNIT_OPTIONS as readonly string[]).includes(ingredient.unit)) {
      setUnitSelect(OTHER)
      setCustomUnit(ingredient.unit)
    } else {
      setUnitSelect(ingredient?.unit ?? 'kg')
      setCustomUnit('')
    }
    setPackSize(ingredient ? String(ingredient.packSize) : '1')
    if (ingredient && !(PACK_UNIT_OPTIONS as readonly string[]).includes(ingredient.packUnit)) {
      setPackUnitSelect(OTHER)
      setCustomPackUnit(ingredient.packUnit)
    } else {
      setPackUnitSelect(ingredient?.packUnit ?? 'bag')
      setCustomPackUnit('')
    }
    // Base units → packs for editing.
    if (ingredient) {
      setStockPacks(String(roundPacks(ingredient.currentStock / ingredient.packSize, ingredient.unit)))
      setThresholdPacks(String(roundPacks(ingredient.lowStockThreshold / ingredient.packSize, ingredient.unit)))
    } else {
      setStockPacks('')
      setThresholdPacks('')
    }
    setUnitCost(ingredient?.unitCost != null ? String(ingredient.unitCost) : '')
    setNotes(ingredient?.notes ?? '')
    setErrors({})
    setSubmitError(null)
    setShowArchiveConfirm(false)
    setArchiveError(null)
  }, [open, ingredient])

  const baseUnit = unitSelect === OTHER ? customUnit : unitSelect
  const packUnit = packUnitSelect === OTHER ? customPackUnit : packUnitSelect
  const packSizeNum = Number(packSize)
  const stockPacksNum = Number(stockPacks)
  const thresholdPacksNum = Number(thresholdPacks)
  const packSizeValid = packSize.trim().length > 0 && !Number.isNaN(packSizeNum) && packSizeNum > 0
  const thresholdKg = packSizeValid && !Number.isNaN(thresholdPacksNum) ? thresholdPacksNum * packSizeNum : 0

  function validate(): Record<string, string> {
    const next: Record<string, string> = {}
    if (name.trim().length === 0) next.name = 'Name is required'
    if (unitSelect === OTHER && customUnit.trim().length === 0) next.unit = 'Enter a unit'
    if (!packSizeValid) next.packSize = 'Must be a number > 0'
    if (packUnitSelect === OTHER && customPackUnit.trim().length === 0) next.packUnit = 'Enter a pack unit'
    if (stockPacks.trim().length === 0 || Number.isNaN(stockPacksNum) || stockPacksNum < 0) {
      next.stockPacks = 'Must be a number ≥ 0'
    }
    if (thresholdPacks.trim().length === 0 || Number.isNaN(thresholdPacksNum) || thresholdPacksNum < 0) {
      next.thresholdPacks = 'Must be a number ≥ 0'
    } else if (!Number.isNaN(stockPacksNum) && thresholdPacksNum >= stockPacksNum) {
      next.thresholdPacks = 'Must be less than current stock'
    }
    if (unitCost.trim() !== '' && (Number.isNaN(Number(unitCost)) || Number(unitCost) < 0)) {
      next.unitCost = 'Must be a number ≥ 0'
    }
    return next
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    const next = validate()
    setErrors(next)
    setSubmitError(null)
    if (Object.keys(next).length > 0) return

    // Stored in base units; the UI works in packs.
    const payload: CreateIngredientDTO = {
      name: name.trim(),
      category,
      unit: baseUnit,
      packSize: packSizeNum,
      packUnit: packUnit.trim(),
      currentStock: stockPacksNum * packSizeNum,
      lowStockThreshold: thresholdPacksNum * packSizeNum,
      notes: notes.trim() ? notes.trim() : undefined,
    }

    setIsSubmitting(true)
    try {
      if (isEdit) {
        // unit cost is edit-only; an empty field clears it (null).
        const unitCostValue = unitCost.trim() === '' ? null : Number(unitCost)
        await apiClient.patch(`/api/inventory/${ingredient.id}`, { ...payload, unitCost: unitCostValue })
        onSaved('Item updated')
      } else {
        await apiClient.post('/api/inventory', payload)
        onSaved('Item added')
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleArchive() {
    if (!ingredient) return
    setIsArchiving(true)
    setArchiveError(null)
    try {
      await apiClient.delete(`/api/inventory/${ingredient.id}`)
      onArchived('Item archived')
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setIsArchiving(false)
    }
  }

  const previewIng = { packSize: packSizeNum || 1, unit: baseUnit || 'kg', packUnit: packUnit || 'unit' }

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
          <h2 className="font-display text-xl text-espresso">{isEdit ? 'Edit item' : 'Add item'}</h2>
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
            <label htmlFor="ingredientName" className="block text-sm font-medium text-espresso">
              Name
            </label>
            <input
              id="ingredientName"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            {errors.name && <p className="mt-1 text-xs text-brick-oven">{errors.name}</p>}
          </div>

          <div>
            <label htmlFor="ingredientCategory" className="block text-sm font-medium text-espresso">
              Category
            </label>
            <select
              id="ingredientCategory"
              value={category}
              onChange={(e) => setCategory(e.target.value as IngredientCategory)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            >
              {CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="ingredientUnit" className="block text-sm font-medium text-espresso">
              Base unit
            </label>
            <select
              id="ingredientUnit"
              value={unitSelect}
              onChange={(e) => setUnitSelect(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            >
              {UNIT_OPTIONS.map((unit) => (
                <option key={unit} value={unit}>
                  {unit}
                </option>
              ))}
              <option value={OTHER}>Other</option>
            </select>
            {unitSelect === OTHER && (
              <input
                type="text"
                value={customUnit}
                onChange={(e) => setCustomUnit(e.target.value)}
                placeholder="e.g. L"
                className="mt-2 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
              />
            )}
            {errors.unit && <p className="mt-1 text-xs text-brick-oven">{errors.unit}</p>}
          </div>

          {/* Pack size + unit */}
          <div className="flex gap-4">
            <div className="flex-1">
              <label htmlFor="packSize" className="block text-sm font-medium text-espresso">
                Pack size
              </label>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  id="packSize"
                  type="number"
                  step="any"
                  value={packSize}
                  onChange={(e) => setPackSize(e.target.value)}
                  className="min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
                />
                <span className="text-sm text-espresso/50">
                  {baseUnit === 'count' ? '' : baseUnit} per {packUnit || 'pack'}
                </span>
              </div>
              {errors.packSize && <p className="mt-1 text-xs text-brick-oven">{errors.packSize}</p>}
            </div>
            <div className="w-32">
              <label htmlFor="packUnit" className="block text-sm font-medium text-espresso">
                Pack unit
              </label>
              <select
                id="packUnit"
                value={packUnitSelect}
                onChange={(e) => setPackUnitSelect(e.target.value)}
                className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-3 text-espresso outline-none focus:border-brick-oven/50"
              >
                {PACK_UNIT_OPTIONS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
                <option value={OTHER}>other</option>
              </select>
              {packUnitSelect === OTHER && (
                <input
                  type="text"
                  value={customPackUnit}
                  onChange={(e) => setCustomPackUnit(e.target.value)}
                  placeholder="e.g. box"
                  className="mt-2 min-h-11 w-full rounded-xl border border-espresso/15 bg-flour-white px-3 text-espresso outline-none focus:border-brick-oven/50"
                />
              )}
              {errors.packUnit && <p className="mt-1 text-xs text-brick-oven">{errors.packUnit}</p>}
            </div>
          </div>

          <div>
            <label htmlFor="stockPacks" className="block text-sm font-medium text-espresso">
              Current stock ({packUnit || 'packs'})
            </label>
            <input
              id="stockPacks"
              type="number"
              step="any"
              value={stockPacks}
              onChange={(e) => setStockPacks(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            {packSizeValid && stockPacks.trim() !== '' && !Number.isNaN(stockPacksNum) && (
              <p className="mt-1 text-xs text-espresso/40">{formatPackLine(stockPacksNum, previewIng)}</p>
            )}
            {errors.stockPacks && <p className="mt-1 text-xs text-brick-oven">{errors.stockPacks}</p>}
          </div>

          <div>
            <label htmlFor="thresholdPacks" className="block text-sm font-medium text-espresso">
              Reorder threshold ({packUnit || 'packs'})
            </label>
            <input
              id="thresholdPacks"
              type="number"
              step="any"
              value={thresholdPacks}
              onChange={(e) => setThresholdPacks(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            {packSizeValid && thresholdPacks.trim() !== '' && !Number.isNaN(thresholdPacksNum) && (
              <p className="mt-1 text-xs text-espresso/40">
                = {Math.round(thresholdKg)}
                {baseUnit === 'count' ? '' : baseUnit}
              </p>
            )}
            {errors.thresholdPacks && <p className="mt-1 text-xs text-brick-oven">{errors.thresholdPacks}</p>}
          </div>

          {isEdit && (
            <div>
              <label htmlFor="unitCost" className="block text-sm font-medium text-espresso">
                Unit cost (CAD)
              </label>
              <div className="mt-1.5 flex items-center gap-2">
                <div className="flex flex-1 items-center rounded-xl border border-espresso/15 bg-flour-white px-4 focus-within:border-brick-oven/50">
                  <span className="text-espresso/50">$</span>
                  <input
                    id="unitCost"
                    type="number"
                    step="any"
                    min="0"
                    value={unitCost}
                    onChange={(e) => setUnitCost(e.target.value)}
                    placeholder="0.00"
                    className="min-h-12 w-full bg-transparent pl-2 text-espresso outline-none"
                  />
                </div>
                <span className="text-sm text-espresso/50">per {baseUnit === 'count' ? 'unit' : baseUnit}</span>
              </div>
              <p className="mt-1 text-xs text-espresso/40">Used to calculate cost of goods in weekly reports</p>
              {errors.unitCost && <p className="mt-1 text-xs text-brick-oven">{errors.unitCost}</p>}
            </div>
          )}

          <div>
            <label htmlFor="ingredientNotes" className="block text-sm font-medium text-espresso">
              Notes
            </label>
            <textarea
              id="ingredientNotes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Any notes about this item"
              className="mt-1.5 w-full rounded-xl border border-espresso/15 bg-flour-white p-3 text-sm text-espresso outline-none focus:border-brick-oven/50"
            />
          </div>

          {submitError && <p className="text-xs text-brick-oven">{submitError}</p>}

          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-12 w-full rounded-lg bg-brick-oven text-white disabled:opacity-60"
          >
            {isSubmitting ? (isEdit ? 'Saving...' : 'Adding...') : isEdit ? 'Save changes' : 'Add item'}
          </button>
        </form>

        {isEdit && (
          <div className="mt-8 border-t border-espresso/10 pt-6">
            {archiveError && <p className="mb-3 text-xs text-brick-oven">{archiveError}</p>}
            {showArchiveConfirm ? (
              <div className="rounded-xl border border-brick-oven/20 bg-brick-oven/5 p-4">
                <p className="text-sm text-espresso">
                  Are you sure you want to archive {ingredient?.name}? It won't appear in inventory anymore.
                </p>
                <div className="mt-3 flex items-center gap-3">
                  <button
                    type="button"
                    disabled={isArchiving}
                    onClick={handleArchive}
                    className="rounded-lg bg-brick-oven px-4 py-2 text-sm text-white disabled:opacity-60"
                  >
                    {isArchiving ? 'Archiving...' : 'Yes, archive'}
                  </button>
                  <button
                    type="button"
                    disabled={isArchiving}
                    onClick={() => setShowArchiveConfirm(false)}
                    className="text-sm text-espresso/50 hover:text-espresso"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowArchiveConfirm(true)}
                className="text-sm text-espresso/40 hover:text-espresso/60"
              >
                Archive item
              </button>
            )}
          </div>
        )}
      </div>
    </>
  )
}

export default IngredientDrawer
