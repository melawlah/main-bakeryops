import { useEffect, useState } from 'react'
import type { OperatingCostCategory, RecurringCost } from '@bakeryops/shared'
import { apiClient } from '../../lib/api'

interface RecurringCostDrawerProps {
  open: boolean
  // null cost + open === "add mode"; a RecurringCost === "edit mode".
  cost: RecurringCost | null
  onClose: () => void
  onSaved: (message: string) => void
}

// Every operating-cost category can recur (the P&L groups them into
// Labour / Delivery / Fixed costs downstream).
const CATEGORY_OPTIONS: { value: OperatingCostCategory; label: string }[] = [
  { value: 'labour', label: 'Labour' },
  { value: 'delivery', label: 'Delivery' },
  { value: 'rent', label: 'Rent' },
  { value: 'utilities', label: 'Utilities' },
  { value: 'insurance', label: 'Insurance' },
  { value: 'software', label: 'Software' },
  { value: 'bank_charges', label: 'Bank charges' },
  { value: 'other', label: 'Other' },
]

function RecurringCostDrawer({ open, cost, onClose, onSaved }: RecurringCostDrawerProps) {
  const isEdit = cost !== null

  const [category, setCategory] = useState<OperatingCostCategory>('rent')
  const [description, setDescription] = useState('')
  const [defaultAmount, setDefaultAmount] = useState('')

  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [showDeactivateConfirm, setShowDeactivateConfirm] = useState(false)
  const [isDeactivating, setIsDeactivating] = useState(false)

  useEffect(() => {
    if (!open) return
    setCategory(cost?.category ?? 'rent')
    setDescription(cost?.description ?? '')
    setDefaultAmount(cost ? String(cost.defaultAmount) : '')
    setErrors({})
    setSubmitError(null)
    setShowDeactivateConfirm(false)
  }, [open, cost])

  function validate(): Record<string, string> {
    const next: Record<string, string> = {}
    if (description.trim().length === 0) next.description = 'Description is required'
    const amount = Number(defaultAmount)
    if (defaultAmount.trim().length === 0 || Number.isNaN(amount) || amount <= 0) {
      next.defaultAmount = 'Must be a number > 0'
    }
    return next
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    const next = validate()
    setErrors(next)
    setSubmitError(null)
    if (Object.keys(next).length > 0) return

    setIsSubmitting(true)
    try {
      if (isEdit) {
        await apiClient.patch(`/api/costs/recurring/${cost.id}`, {
          category,
          description: description.trim(),
          defaultAmount: Number(defaultAmount),
        })
        onSaved('Recurring cost updated')
      } else {
        await apiClient.post('/api/costs/recurring', {
          category,
          description: description.trim(),
          defaultAmount: Number(defaultAmount),
        })
        onSaved('Recurring cost added')
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleDeactivate() {
    if (!cost) return
    setIsDeactivating(true)
    try {
      await apiClient.delete(`/api/costs/recurring/${cost.id}`)
      onSaved('Recurring cost removed')
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setIsDeactivating(false)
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
          <h2 className="font-display text-xl text-espresso">{isEdit ? 'Edit recurring cost' : 'Add recurring cost'}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center text-espresso/40 hover:text-espresso"
          >
            ×
          </button>
        </div>

        <p className="mt-2 text-sm text-espresso/50">
          Recurring costs are added to each week's P&amp;L automatically. You can still adjust or remove them on any
          individual week's report.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-5">
          <div>
            <label htmlFor="recurringCategory" className="block text-sm font-medium text-espresso">
              Category
            </label>
            <select
              id="recurringCategory"
              value={category}
              onChange={(e) => setCategory(e.target.value as OperatingCostCategory)}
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
            <label htmlFor="recurringDescription" className="block text-sm font-medium text-espresso">
              Description
            </label>
            <input
              id="recurringDescription"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Bakery rent"
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            {errors.description && <p className="mt-1 text-xs text-brick-oven">{errors.description}</p>}
          </div>

          <div>
            <label htmlFor="recurringAmount" className="block text-sm font-medium text-espresso">
              Weekly amount (CAD)
            </label>
            <div className="mt-1.5 flex items-center rounded-xl border border-espresso/15 bg-flour-white px-4 focus-within:border-brick-oven/50">
              <span className="text-espresso/50">$</span>
              <input
                id="recurringAmount"
                type="number"
                step="any"
                min="0"
                value={defaultAmount}
                onChange={(e) => setDefaultAmount(e.target.value)}
                placeholder="0.00"
                className="min-h-12 w-full bg-transparent pl-2 text-espresso outline-none"
              />
            </div>
            {errors.defaultAmount && <p className="mt-1 text-xs text-brick-oven">{errors.defaultAmount}</p>}
          </div>

          {submitError && <p className="text-xs text-brick-oven">{submitError}</p>}

          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-12 w-full rounded-lg bg-brick-oven text-white disabled:opacity-60"
          >
            {isSubmitting ? 'Saving...' : isEdit ? 'Save changes' : 'Add recurring cost'}
          </button>
        </form>

        {isEdit && (
          <div className="mt-8 border-t border-espresso/10 pt-6">
            {showDeactivateConfirm ? (
              <div className="rounded-xl border border-brick-oven/20 bg-brick-oven/5 p-4">
                <p className="text-sm text-espresso">
                  Remove this recurring cost? It won't be added to future weeks (past weeks keep any already-added
                  lines).
                </p>
                <div className="mt-3 flex items-center gap-3">
                  <button
                    type="button"
                    disabled={isDeactivating}
                    onClick={handleDeactivate}
                    className="rounded-lg bg-brick-oven px-4 py-2 text-sm text-white disabled:opacity-60"
                  >
                    {isDeactivating ? 'Removing...' : 'Yes, remove'}
                  </button>
                  <button
                    type="button"
                    disabled={isDeactivating}
                    onClick={() => setShowDeactivateConfirm(false)}
                    className="text-sm text-espresso/50 hover:text-espresso"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowDeactivateConfirm(true)}
                className="text-sm text-espresso/40 hover:text-espresso/60"
              >
                Remove recurring cost
              </button>
            )}
          </div>
        )}
      </div>
    </>
  )
}

export default RecurringCostDrawer
