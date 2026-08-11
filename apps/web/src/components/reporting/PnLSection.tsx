import { useCallback, useEffect, useState } from 'react'
import { Plus, RotateCw } from 'lucide-react'
import type {
  CostOfGoodsLineItem,
  OperatingCostCategory,
  OperatingCostLineItem,
  WeeklyLabourCost,
  CogsSource,
} from '@bakeryops/shared'
import { apiClient } from '../../lib/api'
import { formatCurrency } from '../../utils/currency'

// Fixed-cost categories (everything that isn't labour or delivery).
const FIXED_CATEGORIES: OperatingCostCategory[] = ['rent', 'utilities', 'insurance', 'software', 'bank_charges', 'other']

const CATEGORY_LABELS: Record<OperatingCostCategory, string> = {
  labour: 'Labour',
  delivery: 'Delivery',
  rent: 'Rent',
  utilities: 'Utilities',
  insurance: 'Insurance',
  software: 'Software',
  bank_charges: 'Bank charges',
  other: 'Other',
}

// Sum helper shared with the P&L summary and the parent's headline cards.
export function sumOperatingCosts(costs: OperatingCostLineItem[]): number {
  return costs.reduce((acc, c) => acc + c.amount, 0)
}

interface FormState {
  section: 'delivery' | 'fixed' | 'labour'
  editingId: string | null
  description: string
  amount: string
  category: OperatingCostCategory
}

interface PnLSectionProps {
  revenue: number
  costOfGoods: number
  cogsIsActual: boolean
  cogsSource?: CogsSource
  costOfGoodsLineItems: CostOfGoodsLineItem[]
  operatingCosts: OperatingCostLineItem[]
  setOperatingCosts: React.Dispatch<React.SetStateAction<OperatingCostLineItem[]>>
  weekIso: string
  currency: string
  onToast: (message: string) => void
}

function PnLSection({
  revenue,
  costOfGoods,
  cogsIsActual,
  cogsSource,
  costOfGoodsLineItems,
  operatingCosts,
  setOperatingCosts,
  weekIso,
  currency,
  onToast,
}: PnLSectionProps) {
  const [form, setForm] = useState<FormState | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [labour, setLabour] = useState<WeeklyLabourCost | null>(null)

  const labourItems = operatingCosts.filter((c) => c.category === 'labour')
  const deliveryItems = operatingCosts.filter((c) => c.category === 'delivery')
  const fixedItems = operatingCosts.filter((c) => FIXED_CATEGORIES.includes(c.category))

  const labourTotal = sumOperatingCosts(labourItems)
  const deliveryTotal = sumOperatingCosts(deliveryItems)
  const fixedTotal = sumOperatingCosts(fixedItems)

  const grossProfit = revenue - costOfGoods
  const grossMargin = revenue > 0 ? (grossProfit / revenue) * 100 : 0
  const totalOperating = labourTotal + deliveryTotal + fixedTotal
  const netProfit = grossProfit - totalOperating
  const netMargin = revenue > 0 ? (netProfit / revenue) * 100 : 0

  const loadLabour = useCallback(async () => {
    try {
      const res = await apiClient.get<WeeklyLabourCost>(`/api/reporting/labour?weekOf=${weekIso}`)
      setLabour(res)
    } catch {
      /* non-fatal — breakdown is informational */
    }
  }, [weekIso])

  useEffect(() => {
    loadLabour()
  }, [loadLabour])

  const labourManuallyAdjusted =
    labour !== null && labour.totalCost > 0 && Math.abs(labourTotal - labour.totalCost) > 0.01

  function openAdd(section: 'delivery' | 'fixed') {
    setFormError(null)
    setForm({
      section,
      editingId: null,
      description: '',
      amount: '',
      category: section === 'delivery' ? 'delivery' : 'rent',
    })
  }

  function openEdit(section: 'delivery' | 'fixed', item: OperatingCostLineItem) {
    setFormError(null)
    setForm({ section, editingId: item.id, description: item.description, amount: String(item.amount), category: item.category })
  }

  function openLabourOverride() {
    setFormError(null)
    const existing = labourItems[0]
    setForm({
      section: 'labour',
      editingId: existing?.id ?? null,
      description: existing?.description ?? 'Weekly staff (manual)',
      amount: existing ? String(existing.amount) : labour ? String(labour.totalCost) : '',
      category: 'labour',
    })
  }

  function closeForm() {
    setForm(null)
    setFormError(null)
  }

  async function submitForm() {
    if (!form) return
    const amountNum = Number(form.amount)
    if (form.description.trim().length === 0) {
      setFormError('Enter a description')
      return
    }
    if (Number.isNaN(amountNum) || amountNum <= 0) {
      setFormError('Amount must be greater than 0')
      return
    }
    setIsSaving(true)
    setFormError(null)
    try {
      if (form.editingId) {
        const updated = await apiClient.patch<OperatingCostLineItem & { id: string }>(`/api/costs/${form.editingId}`, {
          category: form.category,
          description: form.description.trim(),
          amount: amountNum,
        })
        setOperatingCosts((prev) =>
          prev.map((c) =>
            c.id === form.editingId
              ? { ...c, category: updated.category, description: updated.description, amount: updated.amount }
              : c,
          ),
        )
        onToast('Cost updated')
      } else {
        const created = await apiClient.post<{
          id: string
          category: OperatingCostCategory
          description: string
          amount: number
          isRecurring: boolean
        }>('/api/costs', {
          category: form.category,
          description: form.description.trim(),
          amount: amountNum,
          weekOf: weekIso,
          currency,
        })
        setOperatingCosts((prev) => [
          ...prev,
          {
            id: created.id,
            category: created.category,
            description: created.description,
            amount: created.amount,
            isRecurring: created.isRecurring,
          },
        ])
        onToast('Cost added')
      }
      closeForm()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save. Try again.')
    } finally {
      setIsSaving(false)
    }
  }

  async function remove(item: OperatingCostLineItem) {
    try {
      await apiClient.delete(`/api/costs/${item.id}`)
      setOperatingCosts((prev) => prev.filter((c) => c.id !== item.id))
      onToast('Cost removed')
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not remove the cost.')
    }
  }

  function inlineForm() {
    if (!form) return null
    return (
      <div className="mt-2 rounded-lg border border-espresso/15 bg-warm-dough/40 p-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          {form.section === 'fixed' && (
            <div className="sm:w-40">
              <label className="block text-xs text-espresso/50">Category</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as OperatingCostCategory })}
                className="mt-1 min-h-10 w-full rounded-lg border border-espresso/15 bg-flour-white px-2 text-sm text-espresso outline-none focus:border-brick-oven/50"
              >
                {FIXED_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="flex-1">
            <label className="block text-xs text-espresso/50">Description</label>
            <input
              type="text"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="mt-1 min-h-10 w-full rounded-lg border border-espresso/15 bg-flour-white px-3 text-sm text-espresso outline-none focus:border-brick-oven/50"
            />
          </div>
          <div className="sm:w-32">
            <label className="block text-xs text-espresso/50">Amount</label>
            <div className="mt-1 flex items-center rounded-lg border border-espresso/15 bg-flour-white px-2 focus-within:border-brick-oven/50">
              <span className="text-sm text-espresso/50">$</span>
              <input
                type="number"
                step="any"
                min="0"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                placeholder="0.00"
                className="min-h-10 w-full bg-transparent pl-1 text-sm text-espresso outline-none"
              />
            </div>
          </div>
        </div>
        {formError && <p className="mt-2 text-xs text-brick-oven">{formError}</p>}
        <div className="mt-2 flex items-center gap-3">
          <button
            type="button"
            onClick={submitForm}
            disabled={isSaving}
            className="rounded-lg bg-brick-oven px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60"
          >
            {isSaving ? 'Saving...' : form.editingId ? 'Save' : 'Add'}
          </button>
          <button type="button" onClick={closeForm} className="text-xs text-espresso/50 hover:text-espresso">
            Cancel
          </button>
        </div>
      </div>
    )
  }

  function subHeading(title: string) {
    return <div className="text-xs font-semibold tracking-wide text-espresso/40">{title}</div>
  }

  function opRow(section: 'delivery' | 'fixed', item: OperatingCostLineItem) {
    return (
      <div key={item.id} className="flex items-center justify-between gap-2 py-1 text-sm">
        <span className="flex items-center gap-1.5 text-espresso/70">
          {item.description}
          {section === 'fixed' && <span className="text-espresso/40">· {CATEGORY_LABELS[item.category]}</span>}
          {item.isRecurring && (
            <span title="Recurring cost — auto-added each week" className="text-espresso/40">
              <RotateCw className="h-3 w-3" />
            </span>
          )}
        </span>
        <span className="flex items-center gap-2">
          <span className="text-espresso">{formatCurrency(item.amount, currency)}</span>
          <button type="button" onClick={() => openEdit(section, item)} className="text-xs text-espresso/50 hover:text-espresso">
            Edit
          </button>
          <button
            type="button"
            onClick={() => remove(item)}
            aria-label={`Remove ${item.description}`}
            className="text-espresso/40 hover:text-brick-oven"
          >
            ×
          </button>
        </span>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-espresso/10 bg-white p-4">
      {/* REVENUE */}
      <div>
        {subHeading('REVENUE')}
        <div className="mt-1 flex items-center justify-between text-sm">
          <span className="text-espresso/70">Fulfilled orders</span>
          <span className="font-medium text-espresso">{formatCurrency(revenue, currency)}</span>
        </div>
      </div>

      {/* COST OF GOODS — actual (production ran) or projected (confirmed orders) */}
      <div className="border-t border-espresso/5 pt-3">
        {subHeading(
          cogsIsActual
            ? 'COST OF GOODS — FROM PRODUCTION RUNS'
            : cogsSource === 'fulfilled'
              ? 'COST OF GOODS — ESTIMATED FROM FULFILLED ORDERS'
              : 'COST OF GOODS — ESTIMATED FROM CONFIRMED ORDERS',
        )}
        {costOfGoodsLineItems.length === 0 ? (
          <p className="mt-1 text-sm text-espresso/40">
            {cogsIsActual
              ? 'No production completed this week.'
              : 'No orders this week, or ingredients have no unit cost set.'}
          </p>
        ) : (
          <div className="mt-1 flex flex-col gap-1">
            {costOfGoodsLineItems.map((li) => (
              <div key={li.ingredientName} className="flex items-center justify-between text-sm">
                <span className="text-espresso/70">
                  {li.ingredientName}
                  <span className="text-espresso/40">
                    {' '}
                    · {Math.round(li.quantityUsed * 100) / 100}
                    {li.unit === 'count' ? '' : li.unit} × {formatCurrency(li.unitCost, currency)}
                  </span>
                </span>
                <span className="text-espresso">{formatCurrency(li.totalCost, currency)}</span>
              </div>
            ))}
          </div>
        )}
        <div className="mt-2 flex items-center justify-between border-t border-espresso/5 pt-2 text-sm">
          <span className="font-medium text-espresso/70">{cogsIsActual ? 'Total COGS (actual)' : 'Projected COGS'}</span>
          <span className="font-medium text-espresso">{formatCurrency(costOfGoods, currency)}</span>
        </div>
        {!cogsIsActual && (
          <p className="mt-1 text-xs italic text-espresso/40">
            {cogsSource === 'fulfilled'
              ? 'Estimated from fulfilled orders this week. Add production runs for exact ingredient costs.'
              : 'Estimated from confirmed orders. Updates when orders are fulfilled.'}
          </p>
        )}
        <div className="mt-1 flex items-center justify-between text-sm">
          <span className="text-espresso/50">Gross profit ({grossMargin.toFixed(1)}% margin)</span>
          <span className={grossProfit < 0 ? 'font-medium text-brick-oven' : 'font-medium text-espresso'}>
            {formatCurrency(grossProfit, currency)}
          </span>
        </div>
      </div>

      {/* LABOUR */}
      <div className="border-t border-espresso/5 pt-3">
        {subHeading('LABOUR')}
        {labour && labour.staffBreakdown.length > 0 ? (
          <div className="mt-1 flex flex-col gap-1">
            {labour.staffBreakdown.map((s) => (
              <div key={s.userId} className="flex items-center justify-between text-sm">
                <span className="text-espresso/70">
                  {s.userName}
                  <span className="text-espresso/40">
                    {' '}
                    · {s.hoursWorked} hrs × {formatCurrency(labour.labourRatePerHour, currency)}
                  </span>
                </span>
                <span className="text-espresso">{formatCurrency(s.labourCost, currency)}</span>
              </div>
            ))}
            <div className="mt-1 flex items-center justify-between border-t border-espresso/5 pt-1 text-sm">
              <span className="text-espresso/50">Total · {labour.totalHours} hrs</span>
              <span className="text-espresso">{formatCurrency(labour.totalCost, currency)}</span>
            </div>
          </div>
        ) : (
          <p className="mt-1 text-sm text-espresso/40">No hours clocked this week yet.</p>
        )}
        <p className="mt-2 text-xs text-espresso/40">
          Calculated from clock in/out records{labourManuallyAdjusted ? ' · (manually adjusted)' : ''}
        </p>
        {form?.section === 'labour' ? (
          inlineForm()
        ) : (
          <button type="button" onClick={openLabourOverride} className="mt-2 text-xs text-brick-oven hover:opacity-80">
            Edit amount manually
          </button>
        )}
      </div>

      {/* DELIVERY */}
      <div className="border-t border-espresso/5 pt-3">
        <div className="flex items-center justify-between">
          {subHeading('DELIVERY')}
          <button type="button" onClick={() => openAdd('delivery')} className="flex items-center gap-1 text-xs text-brick-oven hover:opacity-80">
            <Plus className="h-3.5 w-3.5" />
            Add
          </button>
        </div>
        {deliveryItems.length === 0 ? (
          <p className="mt-1 text-sm text-espresso/40">None</p>
        ) : (
          <div className="mt-1">{deliveryItems.map((item) => opRow('delivery', item))}</div>
        )}
        {form?.section === 'delivery' && inlineForm()}
      </div>

      {/* FIXED COSTS */}
      <div className="border-t border-espresso/5 pt-3">
        <div className="flex items-center justify-between">
          {subHeading('FIXED COSTS')}
          <button type="button" onClick={() => openAdd('fixed')} className="flex items-center gap-1 text-xs text-brick-oven hover:opacity-80">
            <Plus className="h-3.5 w-3.5" />
            Add
          </button>
        </div>
        {fixedItems.length === 0 ? (
          <p className="mt-1 text-sm text-espresso/40">None</p>
        ) : (
          <div className="mt-1">{fixedItems.map((item) => opRow('fixed', item))}</div>
        )}
        {form?.section === 'fixed' && inlineForm()}
      </div>

      {/* P&L SUMMARY */}
      <div className="rounded-lg bg-warm-dough p-3">
        {subHeading('P&L SUMMARY')}
        <div className="mt-2 flex flex-col gap-1 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-espresso/60">Revenue</span>
            <span className="text-espresso">{formatCurrency(revenue, currency)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-espresso/60">Cost of goods{cogsIsActual ? '' : ' (projected)'}</span>
            <span className="text-espresso">−{formatCurrency(costOfGoods, currency)}</span>
          </div>
          <div className="flex items-center justify-between border-t border-espresso/10 pt-1 text-espresso/70">
            <span>Gross profit ({grossMargin.toFixed(1)}%)</span>
            <span className={grossProfit < 0 ? 'text-brick-oven' : ''}>{formatCurrency(grossProfit, currency)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-espresso/60">Labour</span>
            <span className="text-espresso">−{formatCurrency(labourTotal, currency)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-espresso/60">Delivery</span>
            <span className="text-espresso">−{formatCurrency(deliveryTotal, currency)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-espresso/60">Fixed costs</span>
            <span className="text-espresso">−{formatCurrency(fixedTotal, currency)}</span>
          </div>
          <div className="mt-1 flex items-center justify-between border-t border-espresso/10 pt-1.5 text-base font-medium">
            <span className="text-espresso">Net profit ({netMargin.toFixed(1)}%)</span>
            <span className={netProfit < 0 ? 'text-brick-oven' : 'text-espresso'}>{formatCurrency(netProfit, currency)}</span>
          </div>
        </div>
      </div>
    </div>
  )
}

export default PnLSection
