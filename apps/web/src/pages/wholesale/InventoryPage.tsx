import { useEffect, useState } from 'react'
import { AlertTriangle, Package } from 'lucide-react'
import type { Ingredient, IngredientInPacks, InventoryOverview } from '@bakeryops/shared'
import AppLayout from '../../components/layout/AppLayout'
import IngredientDrawer from '../../components/inventory/IngredientDrawer'
import Toast from '../../components/ui/Toast'
import { apiClient } from '../../lib/api'
import { formatPackCount, formatPackLine, pluralizePackUnit, roundPacks } from '../../utils/packs'

// Bar fill based on packs, capped at 100%. Same reference as before (2× the
// reorder point reads as "comfortably full").
function packFillPercent(item: IngredientInPacks): number {
  const ref = item.packsAtThreshold > 0 ? item.packsAtThreshold * 2 : Math.max(item.packsOnHand, 1)
  return Math.min(100, Math.round((item.packsOnHand / ref) * 100))
}

function barColor(item: IngredientInPacks): string {
  if (item.isLow) return 'bg-brick-oven'
  if (item.isGettingLow) return 'bg-golden-crust'
  return 'bg-green-600'
}

function statusLabel(item: IngredientInPacks): { text: string; className: string } {
  if (item.isLow) return { text: 'restock now', className: 'text-brick-oven' }
  if (item.isGettingLow) return { text: 'getting low', className: 'text-golden-crust' }
  return { text: 'healthy', className: 'text-green-600' }
}

function QuickStockForm({
  ingredient,
  onCancel,
  onSaved,
}: {
  ingredient: Ingredient
  onCancel: () => void
  onSaved: (message: string) => void
}) {
  const [packs, setPacks] = useState(String(roundPacks(ingredient.currentStock / ingredient.packSize, ingredient.unit)))
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const numeric = Number(packs)
  const valid = packs.trim().length > 0 && !Number.isNaN(numeric) && numeric >= 0
  const totalKg = valid ? numeric * ingredient.packSize : 0

  async function handleSave() {
    if (!valid) {
      setError('Enter a number ≥ 0')
      return
    }
    setError(null)
    setIsSubmitting(true)
    try {
      await apiClient.patch(`/api/inventory/${ingredient.id}/stock`, { packsCount: numeric })
      onSaved('Stock updated')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div onClick={(e) => e.stopPropagation()} className="mt-3 rounded-lg bg-warm-dough p-3">
      <div className="text-sm text-espresso">
        How many {ingredient.packSize}
        {ingredient.unit === 'count' ? '' : ingredient.unit} {pluralizePackUnit(ingredient.packUnit, 2)} do you have?
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          type="number"
          step="any"
          value={packs}
          onChange={(e) => setPacks(e.target.value)}
          autoFocus
          className="min-h-10 w-24 rounded-lg border border-espresso/15 bg-flour-white px-3 text-sm text-espresso outline-none focus:border-brick-oven/50"
        />
        <span className="text-sm text-espresso/50">
          {pluralizePackUnit(ingredient.packUnit, numeric || 0)} ={' '}
          <span className="text-espresso">
            {Math.round(totalKg)}
            {ingredient.unit === 'count' ? '' : ingredient.unit} total
          </span>
        </span>
        <button
          type="button"
          disabled={isSubmitting}
          onClick={handleSave}
          className="min-h-10 rounded-lg bg-brick-oven px-3 text-xs font-medium text-white disabled:opacity-60"
        >
          {isSubmitting ? 'Saving...' : 'Save'}
        </button>
        <button type="button" onClick={onCancel} className="text-xs text-espresso/40 hover:text-espresso/60">
          Cancel
        </button>
      </div>
      {error && <p className="mt-1 text-xs text-brick-oven">{error}</p>}
    </div>
  )
}

function IngredientRow({
  item,
  onEdit,
  onStockSaved,
}: {
  item: IngredientInPacks
  onEdit: () => void
  onStockSaved: (message: string) => void
}) {
  const [quickEditOpen, setQuickEditOpen] = useState(false)
  const ing = item.ingredient
  const status = statusLabel(item)

  return (
    <div className="mb-3 rounded-xl border border-espresso/10 bg-white p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-espresso">{ing.name}</div>
          <div className="mt-0.5 text-xs text-espresso/50">{formatPackLine(item.packsOnHand, ing)}</div>
        </div>
        <button
          type="button"
          onClick={onEdit}
          className="shrink-0 text-xs font-medium text-brick-oven hover:text-brick-oven/80"
        >
          Edit
        </button>
      </div>

      <div className="mt-3 flex items-center gap-3">
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-warm-dough">
          <div className={`h-full rounded-full ${barColor(item)}`} style={{ width: `${packFillPercent(item)}%` }} />
        </div>
        <span className={`shrink-0 text-xs ${status.className}`}>{status.text}</span>
      </div>

      <div className="mt-2 flex items-center justify-between">
        <span className="text-xs text-espresso/40">Reorder at {formatPackCount(item.packsAtThreshold, ing)}</span>
        {!quickEditOpen && (
          <button
            type="button"
            onClick={() => setQuickEditOpen(true)}
            className="text-xs font-medium text-brick-oven hover:text-brick-oven/80"
          >
            Update stock
          </button>
        )}
      </div>

      {quickEditOpen && (
        <QuickStockForm
          ingredient={ing}
          onCancel={() => setQuickEditOpen(false)}
          onSaved={(message) => {
            setQuickEditOpen(false)
            onStockSaved(message)
          }}
        />
      )}
    </div>
  )
}

function SkeletonRow() {
  return <div className="mb-3 h-24 animate-pulse rounded-xl bg-warm-dough" />
}

function InventorySection({
  title,
  items,
  isLoading,
  onEdit,
  onStockSaved,
}: {
  title: string
  items: IngredientInPacks[]
  isLoading: boolean
  onEdit: (ingredient: Ingredient) => void
  onStockSaved: (message: string) => void
}) {
  return (
    <div className="mt-8">
      <h2 className="text-sm font-medium uppercase tracking-wider text-espresso/50">{title}</h2>
      <div className="mt-3">
        {isLoading ? (
          <>
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <Package className="h-7 w-7 text-espresso/20" />
            <p className="text-sm text-espresso/50">No {title.toLowerCase()} yet</p>
          </div>
        ) : (
          items.map((item) => (
            <IngredientRow
              key={item.ingredient.id}
              item={item}
              onEdit={() => onEdit(item.ingredient)}
              onStockSaved={onStockSaved}
            />
          ))
        )}
      </div>
    </div>
  )
}

function InventoryPage() {
  const [overview, setOverview] = useState<InventoryOverview | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [hasError, setHasError] = useState(false)

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerTarget, setDrawerTarget] = useState<Ingredient | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  async function load() {
    setIsLoading(true)
    setHasError(false)
    try {
      const data = await apiClient.get<InventoryOverview>('/api/inventory')
      setOverview(data)
    } catch {
      setHasError(true)
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  function handleSaved(message: string) {
    setDrawerOpen(false)
    setDrawerTarget(null)
    load()
    setToastMessage(message)
  }

  const lowStockCount = overview?.lowStockCount ?? 0
  const itemCount = (overview?.ingredients.length ?? 0) + (overview?.packaging.length ?? 0)

  return (
    <AppLayout>
      <div className="p-6 md:p-8">
        {hasError && (
          <div className="mb-6 rounded-lg border border-brick-oven/20 bg-brick-oven/10 p-3 text-sm text-espresso">
            Couldn't load inventory. Pull down to refresh.
          </div>
        )}

        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-medium text-espresso">Inventory</h1>
            <p className="mt-1 text-sm text-espresso/50">
              {isLoading
                ? 'Loading...'
                : lowStockCount > 0
                  ? `${itemCount} items — ${lowStockCount} need restocking`
                  : `${itemCount} items tracked`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setDrawerTarget(null)
              setDrawerOpen(true)
            }}
            className="min-h-12 shrink-0 rounded-lg bg-brick-oven px-4 py-2 text-sm font-medium text-white"
          >
            + Add item
          </button>
        </div>

        {lowStockCount > 0 && (
          <div className="mt-6 rounded-lg border border-brick-oven/20 bg-brick-oven/10 p-3 text-sm text-espresso">
            <div className="flex items-center gap-2 font-medium text-brick-oven">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {lowStockCount} item{lowStockCount === 1 ? '' : 's'} need restocking
            </div>
            <ul className="mt-2 flex flex-col gap-1">
              {overview?.lowStockItems.map((item) => (
                <li key={item.ingredient.id} className="text-espresso/70">
                  {item.ingredient.name} — {formatPackCount(item.packsOnHand, item.ingredient)} remaining (reorder at{' '}
                  {formatPackCount(item.packsAtThreshold, item.ingredient)})
                </li>
              ))}
            </ul>
          </div>
        )}

        <InventorySection
          title="Ingredients"
          items={overview?.ingredients ?? []}
          isLoading={isLoading}
          onEdit={(ingredient) => {
            setDrawerTarget(ingredient)
            setDrawerOpen(true)
          }}
          onStockSaved={handleSaved}
        />

        <InventorySection
          title="Packaging"
          items={overview?.packaging ?? []}
          isLoading={isLoading}
          onEdit={(ingredient) => {
            setDrawerTarget(ingredient)
            setDrawerOpen(true)
          }}
          onStockSaved={handleSaved}
        />
      </div>

      <IngredientDrawer
        open={drawerOpen}
        ingredient={drawerTarget}
        onClose={() => setDrawerOpen(false)}
        onSaved={handleSaved}
        onArchived={handleSaved}
      />
      <Toast message={toastMessage} onDismiss={() => setToastMessage(null)} />
    </AppLayout>
  )
}

export default InventoryPage
