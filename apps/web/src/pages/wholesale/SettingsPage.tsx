import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { MoreHorizontal } from 'lucide-react'
import type {
  BakeryProfile,
  InvitedUserResult,
  MixIngredient,
  OperatingCostCategory,
  PayrollExportRecord,
  PayrollExportSummary,
  Product,
  QuickBooksConnection,
  RecurringCost,
  ShiftTemplate,
  TeamMember,
  UpdateBakeryProfileDTO,
  UserRole,
} from '@bakeryops/shared'
import AppLayout from '../../components/layout/AppLayout'
import Toast from '../../components/ui/Toast'
import ProductEditDrawer from '../../components/settings/ProductEditDrawer'
import InviteUserDrawer from '../../components/settings/InviteUserDrawer'
import InviteCredentialsModal from '../../components/settings/InviteCredentialsModal'
import ShiftTemplateDrawer from '../../components/settings/ShiftTemplateDrawer'
import AddToRecipeDrawer from '../../components/settings/AddToRecipeDrawer'
import RecurringCostDrawer from '../../components/settings/RecurringCostDrawer'
import { formatShiftRange } from '../../utils/shift'
import { useAuth } from '../../context/AuthContext'
import { apiClient, AUTH_TOKEN_STORAGE_KEY } from '../../lib/api'
import { notificationsLib } from '../../lib/notifications'
import { formatCurrency } from '../../utils/currency'
import { initialsOf } from '../../utils/initials'

type TabKey = 'bakery' | 'products' | 'recipe' | 'team' | 'shifts' | 'costs' | 'integrations'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'bakery', label: 'Bakery' },
  { key: 'products', label: 'Products' },
  { key: 'recipe', label: 'Mix recipe' },
  { key: 'team', label: 'Team' },
  { key: 'shifts', label: 'Shifts' },
  { key: 'costs', label: 'Costs' },
  { key: 'integrations', label: 'Integrations' },
]

const CURRENCIES = ['CAD', 'USD', 'GBP', 'EUR']

// Shift templates store naive "HH:MM"; this is the zone those times mean, and
// what the server converts from. Atlantic Canada first since that's where the
// bakery is — the list is a convenience, not a constraint (the API validates
// any IANA zone, and an unlisted stored value is preserved in the select).
const TIMEZONES = [
  'America/Moncton',
  'America/Halifax',
  'America/Toronto',
  'America/St_Johns',
  'America/Vancouver',
  'UTC',
]

const COST_CATEGORY_LABELS: Record<OperatingCostCategory, string> = {
  labour: 'Labour',
  delivery: 'Delivery',
  rent: 'Rent',
  utilities: 'Utilities',
  insurance: 'Insurance',
  software: 'Software',
  bank_charges: 'Bank charges',
  other: 'Other',
}

function titleCase(value: string): string {
  return value.charAt(0) + value.slice(1).toLowerCase()
}

// Push + WhatsApp notification controls (shown on the Bakery tab).
function NotificationsSettings({ onToast }: { onToast: (m: string) => void }) {
  const [subscribed, setSubscribed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const supported = notificationsLib.supported()

  useEffect(() => {
    notificationsLib.isSubscribed().then(setSubscribed)
  }, [])

  async function enable() {
    setBusy(true)
    setBlocked(false)
    try {
      const ok = await notificationsLib.subscribe()
      if (ok) {
        setSubscribed(true)
        onToast('Notifications enabled')
      } else {
        setBlocked(true)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="border-t border-espresso/10 pt-6">
      <h2 className="text-base font-medium text-espresso">Notifications</h2>

      <div className="mt-4">
        <div className="text-sm font-medium text-espresso">Push notifications</div>
        <p className="mt-0.5 text-xs text-espresso/50">
          Receive alerts on this device even when the app is closed
        </p>
        {!supported ? (
          <p className="mt-2 text-xs text-espresso/40">This browser doesn't support push notifications.</p>
        ) : subscribed ? (
          <p className="mt-2 text-sm text-espresso/60">Notifications enabled ✓</p>
        ) : (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={enable}
              className="mt-2 min-h-11 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white disabled:opacity-60"
            >
              {busy ? 'Enabling...' : 'Enable push notifications'}
            </button>
            {blocked && (
              <p className="mt-2 text-xs text-brick-oven">Notifications blocked — check your browser settings</p>
            )}
          </>
        )}
      </div>

      <div className="mt-6">
        <div className="text-sm font-medium text-espresso">WhatsApp alerts</div>
        <p className="mt-0.5 text-xs text-espresso/50">Critical alerts sent to your personal WhatsApp</p>
        <p className="mt-2 text-sm text-espresso/60">Status: Active (configured via environment)</p>
      </div>
    </div>
  )
}

// --- Tab 1: Bakery profile ---
function BakeryTab({ onToast }: { onToast: (m: string) => void }) {
  const [profile, setProfile] = useState<BakeryProfile | null>(null)
  const [name, setName] = useState('')
  const [currency, setCurrency] = useState('CAD')
  const [timezone, setTimezone] = useState('America/Moncton')
  const [labourRate, setLabourRate] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  useEffect(() => {
    apiClient.get<BakeryProfile>('/api/bakery/profile').then((p) => {
      setProfile(p)
      setName(p.name)
      setCurrency(p.defaultCurrency)
      setTimezone(p.timezone)
      setLabourRate(String(p.labourRatePerHour))
    })
  }, [])

  async function save(event: React.FormEvent) {
    event.preventDefault()
    const rate = Number(labourRate)
    if (labourRate.trim() === '' || Number.isNaN(rate) || rate < 0) {
      onToast('Labour rate must be a number ≥ 0')
      return
    }
    setIsSaving(true)
    try {
      const dto: UpdateBakeryProfileDTO = { name: name.trim(), defaultCurrency: currency, timezone }
      await apiClient.patch<BakeryProfile>('/api/bakery/profile', dto)
      // Labour rate has its own owner-only endpoint.
      const updated = await apiClient.patch<BakeryProfile>('/api/bakery/labour-rate', { labourRatePerHour: rate })
      setProfile(updated)
      onToast('Bakery updated')
    } catch {
      onToast('Could not save. Try again.')
    } finally {
      setIsSaving(false)
    }
  }

  if (!profile) return <div className="h-40 animate-pulse rounded-xl bg-warm-dough" />

  return (
    <div className="flex max-w-md flex-col gap-8">
      <form onSubmit={save} className="flex flex-col gap-5">
      <div>
        <label htmlFor="bakeryName" className="block text-sm font-medium text-espresso">
          Bakery name
        </label>
        <input
          id="bakeryName"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
        />
      </div>
      <div>
        <label htmlFor="currency" className="block text-sm font-medium text-espresso">
          Default currency
        </label>
        <select
          id="currency"
          value={currency}
          onChange={(e) => setCurrency(e.target.value)}
          className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
        >
          {CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="timezone" className="block text-sm font-medium text-espresso">
          Timezone
        </label>
        <select
          id="timezone"
          value={timezone}
          onChange={(e) => setTimezone(e.target.value)}
          className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
        >
          {/* Include whatever is stored, even if it's outside this short list,
              so saving the form can never silently change it. */}
          {(TIMEZONES.includes(timezone) ? TIMEZONES : [timezone, ...TIMEZONES]).map((tz) => (
            <option key={tz} value={tz}>
              {tz}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-espresso/40">
          Shift times are entered as this bakery's local clock and converted from it — Atlantic Canada
          shifts between ADT (UTC-3) in summer and AST (UTC-4) in winter automatically.
        </p>
      </div>
      <div>
        <label htmlFor="labourRate" className="block text-sm font-medium text-espresso">
          Labour rate (per hour)
        </label>
        <div className="mt-1.5 flex items-center gap-2">
          <div className="flex flex-1 items-center rounded-xl border border-espresso/15 bg-flour-white px-4 focus-within:border-brick-oven/50">
            <span className="text-espresso/50">$</span>
            <input
              id="labourRate"
              type="number"
              step="any"
              min="0"
              value={labourRate}
              onChange={(e) => setLabourRate(e.target.value)}
              className="min-h-12 w-full bg-transparent pl-2 text-espresso outline-none"
            />
          </div>
          <span className="text-sm text-espresso/50">{currency}/hr</span>
        </div>
        <p className="mt-1 text-xs text-espresso/40">
          Used to calculate weekly labour costs from staff clock records
        </p>
      </div>
      <button
          type="submit"
          disabled={isSaving || name.trim().length === 0}
          className="min-h-12 w-full rounded-lg bg-brick-oven text-sm font-medium text-white disabled:opacity-60"
        >
          {isSaving ? 'Saving...' : 'Save changes'}
        </button>
      </form>

      <NotificationsSettings onToast={onToast} />
    </div>
  )
}

// --- Tab 2: Products ---
function ProductsTab({ onToast }: { onToast: (m: string) => void }) {
  const [products, setProducts] = useState<Product[] | null>(null)
  const [editing, setEditing] = useState<Product | null>(null)

  async function load() {
    const p = await apiClient.get<Product[]>('/api/products')
    setProducts(p)
  }
  useEffect(() => {
    load()
  }, [])

  function priceLabel(product: Product, variant: 'wholesale' | 'retail'): string {
    const price = product.prices.find((pr) => pr.variant === variant)
    return price ? formatCurrency(price.unitPrice, price.currency) : '—'
  }

  if (!products) {
    return (
      <div className="flex flex-col gap-3">
        <div className="h-24 animate-pulse rounded-xl bg-warm-dough" />
        <div className="h-24 animate-pulse rounded-xl bg-warm-dough" />
      </div>
    )
  }

  return (
    <div>
      {products.map((product) => (
        <div key={product.id} className="mb-3 rounded-xl border border-espresso/10 bg-white p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="font-medium text-espresso">{product.name}</div>
              <div className="mt-1 text-sm text-espresso/60">
                Wholesale: {priceLabel(product, 'wholesale')} · Retail: {priceLabel(product, 'retail')}
              </div>
              <div className="mt-0.5 text-sm text-espresso/60">
                Loaves per mix: {product.loavesPerMix} · Bag type: {titleCase(product.bagType)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setEditing(product)}
              className="shrink-0 text-sm font-medium text-brick-oven hover:text-brick-oven/80"
            >
              Edit
            </button>
          </div>
        </div>
      ))}

      <ProductEditDrawer
        product={editing}
        onClose={() => setEditing(null)}
        onSaved={(message) => {
          setEditing(null)
          load()
          onToast(message)
        }}
      />
    </div>
  )
}

// --- Tab 3: Mix recipe ---
function RecipeTab({ onToast }: { onToast: (m: string) => void }) {
  const [items, setItems] = useState<MixIngredient[] | null>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [isSaving, setIsSaving] = useState(false)
  const [addDrawerOpen, setAddDrawerOpen] = useState(false)

  async function load() {
    const mi = await apiClient.get<MixIngredient[]>('/api/production/mix-ingredients')
    setItems(mi)
  }
  useEffect(() => {
    load()
  }, [])

  function startEdit() {
    if (!items) return
    const next: Record<string, string> = {}
    for (const mi of items) next[mi.id] = String(mi.quantityPerMix)
    setDraft(next)
    setEditing(true)
  }

  async function save() {
    if (!items) return
    setIsSaving(true)
    try {
      const updates = items.map((mi) => ({
        ingredientId: mi.ingredientId,
        quantityPerMix: Number(draft[mi.id]),
        unit: mi.unit,
      }))
      // Guard against a non-numeric edit slipping through.
      if (updates.some((u) => Number.isNaN(u.quantityPerMix) || u.quantityPerMix < 0)) {
        onToast('Quantities must be numbers ≥ 0')
        setIsSaving(false)
        return
      }
      await apiClient.patch<MixIngredient[]>('/api/production/mix-ingredients', { updates })
      await load()
      setEditing(false)
      onToast('Mix recipe updated')
    } catch {
      onToast('Could not save the recipe. Try again.')
    } finally {
      setIsSaving(false)
    }
  }

  const ingredients = useMemo(() => (items ?? []).filter((mi) => mi.ingredient.category !== 'packaging'), [items])
  const packaging = useMemo(() => (items ?? []).filter((mi) => mi.ingredient.category === 'packaging'), [items])

  if (!items) return <div className="h-64 animate-pulse rounded-xl bg-warm-dough" />

  function row(mi: MixIngredient) {
    return (
      <div key={mi.id} className="flex items-center justify-between border-b border-espresso/5 py-2 text-sm">
        <span className="text-espresso">{mi.ingredient.name}</span>
        {editing ? (
          <div className="flex items-center gap-2">
            <input
              type="number"
              step="any"
              value={draft[mi.id] ?? ''}
              onChange={(e) => setDraft((d) => ({ ...d, [mi.id]: e.target.value }))}
              className="min-h-9 w-24 rounded-lg border border-espresso/15 bg-flour-white px-2 text-right text-espresso outline-none focus:border-brick-oven/50"
            />
            <span className="w-14 text-espresso/50">{mi.unit === 'count' ? 'per mix' : `${mi.unit} per mix`}</span>
          </div>
        ) : (
          <span className="text-espresso/70">
            {mi.quantityPerMix} {mi.unit === 'count' ? 'per mix' : `${mi.unit} per mix`}
          </span>
        )}
      </div>
    )
  }

  return (
    <div className="max-w-lg">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-medium text-espresso">Mix recipe</h2>
          <p className="mt-0.5 text-sm text-espresso/50">One mix produces ~24 standard loaves</p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {!editing && (
            <button
              type="button"
              onClick={startEdit}
              className="text-sm font-medium text-brick-oven hover:text-brick-oven/80"
            >
              Edit recipe
            </button>
          )}
          <button
            type="button"
            onClick={() => setAddDrawerOpen(true)}
            className="rounded-lg bg-brick-oven px-4 py-2 text-sm font-medium text-white"
          >
            + Add to recipe
          </button>
        </div>
      </div>

      <div className="mt-4">{ingredients.map(row)}</div>

      <div className="mt-6 text-xs font-medium uppercase tracking-wider text-espresso/50">Packaging per mix</div>
      <div className="mt-2">{packaging.map(row)}</div>

      {editing && (
        <div className="mt-6 flex items-center gap-3">
          <button
            type="button"
            disabled={isSaving}
            onClick={save}
            className="min-h-11 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white disabled:opacity-60"
          >
            {isSaving ? 'Saving...' : 'Save recipe'}
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => setEditing(false)}
            className="text-sm text-espresso/50 hover:text-espresso"
          >
            Cancel
          </button>
        </div>
      )}

      <AddToRecipeDrawer
        open={addDrawerOpen}
        existingIngredientIds={(items ?? []).map((mi) => mi.ingredientId)}
        onClose={() => setAddDrawerOpen(false)}
        onAdded={(message) => {
          setAddDrawerOpen(false)
          load()
          onToast(message)
        }}
      />
    </div>
  )
}

// --- Tab 4: Team ---
const ROLE_OPTIONS: UserRole[] = ['OWNER', 'ADMIN', 'STAFF', 'DRIVER']

function TeamTab({ onToast }: { onToast: (m: string) => void }) {
  const { user, isOwner } = useAuth()
  const [members, setMembers] = useState<TeamMember[] | null>(null)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [roleEditFor, setRoleEditFor] = useState<string | null>(null)
  const [editFor, setEditFor] = useState<string | null>(null)
  const [nameInput, setNameInput] = useState('')
  const [emailInput, setEmailInput] = useState('')
  const [waInput, setWaInput] = useState('')
  const [confirmDeactivate, setConfirmDeactivate] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Set once an invite succeeds — drives the credentials modal.
  const [invited, setInvited] = useState<InvitedUserResult | null>(null)
  // Where the invitee should sign in. window.location.origin is the app the
  // owner is already using, so it is correct in dev and in production without
  // another env var.
  const loginUrl = `${window.location.origin}/login`

  async function load() {
    const list = await apiClient.get<TeamMember[]>('/api/auth/users')
    setMembers(list.filter((m) => m.isActive))
  }
  useEffect(() => {
    load()
  }, [])

  async function changeRole(userId: string, role: UserRole) {
    setBusy(true)
    try {
      await apiClient.patch(`/api/auth/users/${userId}/role`, { role })
      await load()
      setRoleEditFor(null)
      setMenuFor(null)
      onToast('Role updated')
    } catch {
      onToast('Could not update role. Try again.')
    } finally {
      setBusy(false)
    }
  }

  async function deactivate(userId: string) {
    setBusy(true)
    try {
      await apiClient.patch(`/api/auth/users/${userId}/deactivate`, {})
      await load()
      setConfirmDeactivate(null)
      setMenuFor(null)
      onToast('User deactivated')
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not deactivate. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

  async function saveDetails(userId: string) {
    const name = nameInput.trim()
    const email = emailInput.trim()
    if (!name) {
      onToast('Name cannot be empty.')
      return
    }
    if (!EMAIL_RE.test(email)) {
      onToast('Enter a valid email address.')
      return
    }
    setBusy(true)
    try {
      await apiClient.patch(`/api/auth/users/${userId}`, {
        name,
        email,
        whatsappNumber: waInput.trim() || null,
      })
      await load()
      setEditFor(null)
      setMenuFor(null)
      onToast('User updated')
    } catch (err) {
      // Surfaces the server message (e.g. the email-already-in-use 409).
      onToast(err instanceof Error ? err.message : 'Could not update details. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!members) {
    return (
      <div className="flex flex-col gap-3">
        <div className="h-14 animate-pulse rounded-xl bg-warm-dough" />
        <div className="h-14 animate-pulse rounded-xl bg-warm-dough" />
      </div>
    )
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-end">
        {isOwner && (
          <button
            type="button"
            onClick={() => setInviteOpen(true)}
            className="min-h-11 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white"
          >
            + Invite
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2">
        {members.map((member) => {
          const isSelf = member.id === user?.id
          return (
            <div key={member.id} className="rounded-xl border border-espresso/10 bg-white p-4">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-warm-dough text-xs font-medium text-espresso">
                  {initialsOf(member.preferredName ?? member.name)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-espresso">{member.name}</div>
                  <div className="truncate text-xs text-espresso/40">{member.email}</div>
                  <div className="truncate text-xs text-espresso/40">
                    {member.whatsappNumber ? `WhatsApp: ${member.whatsappNumber}` : 'No WhatsApp number'}
                  </div>
                </div>
                <span className="shrink-0 rounded-full bg-warm-dough px-2 py-0.5 text-xs text-espresso/60">
                  {titleCase(member.role)}
                </span>
                {isOwner && (
                  <button
                    type="button"
                    aria-label="Member actions"
                    onClick={() => setMenuFor(menuFor === member.id ? null : member.id)}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-espresso/40 hover:text-espresso"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                )}
              </div>

              {isOwner &&
                menuFor === member.id &&
                roleEditFor !== member.id &&
                editFor !== member.id &&
                confirmDeactivate !== member.id && (
                  <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-espresso/5 pt-3">
                    <button
                      type="button"
                      onClick={() => setRoleEditFor(member.id)}
                      className="text-sm text-brick-oven hover:text-brick-oven/80"
                    >
                      Change role
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNameInput(member.name)
                        setEmailInput(member.email)
                        setWaInput(member.whatsappNumber ?? '')
                        setEditFor(member.id)
                      }}
                      className="text-sm text-brick-oven hover:text-brick-oven/80"
                    >
                      Edit details
                    </button>
                    {!isSelf && (
                      <button
                        type="button"
                        onClick={() => setConfirmDeactivate(member.id)}
                        className="text-sm text-espresso/50 hover:text-espresso"
                      >
                        Deactivate user
                      </button>
                    )}
                  </div>
                )}

              {editFor === member.id && (
                <div className="mt-3 flex flex-col gap-3 border-t border-espresso/5 pt-3">
                  <div>
                    <label className="block text-xs font-medium text-espresso/60">Name</label>
                    <input
                      type="text"
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      placeholder="Full name"
                      className="mt-1 min-h-10 w-full rounded-lg border border-espresso/15 bg-flour-white px-3 text-sm text-espresso outline-none focus:border-brick-oven/50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-espresso/60">Email</label>
                    <input
                      type="email"
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="name@example.com"
                      className="mt-1 min-h-10 w-full rounded-lg border border-espresso/15 bg-flour-white px-3 text-sm text-espresso outline-none focus:border-brick-oven/50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-espresso/60">WhatsApp number</label>
                    <input
                      type="tel"
                      value={waInput}
                      onChange={(e) => setWaInput(e.target.value)}
                      placeholder="+1506……"
                      className="mt-1 min-h-10 w-full rounded-lg border border-espresso/15 bg-flour-white px-3 text-sm text-espresso outline-none focus:border-brick-oven/50"
                    />
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => saveDetails(member.id)}
                      className="rounded-lg bg-brick-oven px-3 py-1.5 text-sm text-white disabled:opacity-60"
                    >
                      {busy ? 'Saving...' : 'Save'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditFor(null)
                        setMenuFor(null)
                      }}
                      className="text-sm text-espresso/50 hover:text-espresso"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {roleEditFor === member.id && (
                <div className="mt-3 flex items-center gap-2 border-t border-espresso/5 pt-3">
                  <select
                    defaultValue={member.role}
                    disabled={busy}
                    onChange={(e) => changeRole(member.id, e.target.value as UserRole)}
                    className="min-h-10 rounded-lg border border-espresso/15 bg-flour-white px-3 text-sm text-espresso outline-none focus:border-brick-oven/50"
                  >
                    {ROLE_OPTIONS.map((r) => (
                      <option key={r} value={r}>
                        {titleCase(r)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      setRoleEditFor(null)
                      setMenuFor(null)
                    }}
                    className="text-sm text-espresso/50 hover:text-espresso"
                  >
                    Cancel
                  </button>
                </div>
              )}

              {confirmDeactivate === member.id && (
                <div className="mt-3 rounded-lg border border-brick-oven/20 bg-brick-oven/5 p-3">
                  <p className="text-sm text-espresso">Deactivate {member.name}? They'll lose access immediately.</p>
                  <div className="mt-2 flex items-center gap-3">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => deactivate(member.id)}
                      className="rounded-lg bg-brick-oven px-3 py-1.5 text-sm text-white disabled:opacity-60"
                    >
                      {busy ? 'Deactivating...' : 'Yes, deactivate'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmDeactivate(null)}
                      className="text-sm text-espresso/50 hover:text-espresso"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>

      <InviteUserDrawer
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        onInvited={(result) => {
          setInviteOpen(false)
          load()
          // Show the credentials rather than a toast — the owner needs to read
          // the temporary password off the screen to pass it on.
          setInvited(result)
        }}
      />

      <InviteCredentialsModal result={invited} loginUrl={loginUrl} onClose={() => setInvited(null)} />
    </div>
  )
}

// --- Tab 5: Shifts ---
function ShiftsTab({ onToast }: { onToast: (m: string) => void }) {
  const [shifts, setShifts] = useState<ShiftTemplate[] | null>(null)
  // null drawerTarget + drawerOpen === add mode; a ShiftTemplate === edit.
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerTarget, setDrawerTarget] = useState<ShiftTemplate | null>(null)

  async function load() {
    const s = await apiClient.get<ShiftTemplate[]>('/api/staff/shifts')
    setShifts(s)
  }
  useEffect(() => {
    load()
  }, [])

  if (!shifts) {
    return (
      <div className="flex flex-col gap-3">
        <div className="h-24 animate-pulse rounded-xl bg-warm-dough" />
        <div className="h-24 animate-pulse rounded-xl bg-warm-dough" />
      </div>
    )
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-end">
        <button
          type="button"
          onClick={() => {
            setDrawerTarget(null)
            setDrawerOpen(true)
          }}
          className="min-h-11 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white"
        >
          + Add shift
        </button>
      </div>

      {shifts.map((shift) => (
        <div key={shift.id} className="mb-3 rounded-xl border border-espresso/10 bg-white p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="font-medium text-espresso">{shift.name}</div>
              <div className="mt-1 text-sm text-espresso/60">{formatShiftRange(shift)}</div>
            </div>
            <button
              type="button"
              onClick={() => {
                setDrawerTarget(shift)
                setDrawerOpen(true)
              }}
              className="shrink-0 text-sm font-medium text-brick-oven hover:text-brick-oven/80"
            >
              Edit
            </button>
          </div>
        </div>
      ))}

      <ShiftTemplateDrawer
        open={drawerOpen}
        shift={drawerTarget}
        onClose={() => setDrawerOpen(false)}
        onSaved={(message) => {
          setDrawerOpen(false)
          load()
          onToast(message)
        }}
      />
    </div>
  )
}

// --- Tab 6: Costs (recurring operating costs) ---
function CostsTab({ onToast }: { onToast: (m: string) => void }) {
  const [costs, setCosts] = useState<RecurringCost[] | null>(null)
  // null drawerTarget + drawerOpen === add mode; a RecurringCost === edit.
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerTarget, setDrawerTarget] = useState<RecurringCost | null>(null)

  async function load() {
    const c = await apiClient.get<RecurringCost[]>('/api/costs/recurring')
    setCosts(c)
  }
  useEffect(() => {
    load()
  }, [])

  const weeklyTotal = useMemo(() => (costs ?? []).reduce((acc, c) => acc + c.defaultAmount, 0), [costs])

  if (!costs) {
    return (
      <div className="flex flex-col gap-3">
        <div className="h-20 animate-pulse rounded-xl bg-warm-dough" />
        <div className="h-20 animate-pulse rounded-xl bg-warm-dough" />
      </div>
    )
  }

  return (
    <div>
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 className="font-medium text-espresso">Recurring costs</h2>
          <p className="mt-0.5 text-sm text-espresso/50">
            Added to every week's P&amp;L automatically · {formatCurrency(weeklyTotal, 'CAD')} / week
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setDrawerTarget(null)
            setDrawerOpen(true)
          }}
          className="min-h-11 shrink-0 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white"
        >
          + Add recurring cost
        </button>
      </div>

      {costs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-espresso/15 p-8 text-center text-sm text-espresso/40">
          No recurring costs yet. Add rent, insurance, utilities and other weekly fixed costs here.
        </div>
      ) : (
        costs.map((cost) => (
          <div key={cost.id} className="mb-3 rounded-xl border border-espresso/10 bg-white p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="font-medium text-espresso">{cost.description}</div>
                <div className="mt-1 text-sm text-espresso/60">
                  {COST_CATEGORY_LABELS[cost.category]} · {formatCurrency(cost.defaultAmount, cost.currency)} / week
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDrawerTarget(cost)
                  setDrawerOpen(true)
                }}
                className="shrink-0 text-sm font-medium text-brick-oven hover:text-brick-oven/80"
              >
                Edit
              </button>
            </div>
          </div>
        ))
      )}

      <RecurringCostDrawer
        open={drawerOpen}
        cost={drawerTarget}
        onClose={() => setDrawerOpen(false)}
        onSaved={(message) => {
          setDrawerOpen(false)
          load()
          onToast(message)
        }}
      />
    </div>
  )
}

// --- Tab 7: Integrations (QuickBooks + payroll export) ---
function IntegrationsTab({ onToast }: { onToast: (m: string) => void }) {
  const [conn, setConn] = useState<QuickBooksConnection | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)

  // Payroll export state.
  const [periodStart, setPeriodStart] = useState('')
  const [periodEnd, setPeriodEnd] = useState('')
  const [exporting, setExporting] = useState(false)
  const [exports, setExports] = useState<PayrollExportRecord[] | null>(null)
  const [showExports, setShowExports] = useState(false)

  async function loadStatus() {
    try {
      setConn(await apiClient.get<QuickBooksConnection>('/api/quickbooks/status'))
    } catch {
      setConn({ isConnected: false })
    }
  }
  async function loadExports() {
    try {
      setExports(await apiClient.get<PayrollExportRecord[]>('/api/quickbooks/payroll/exports'))
    } catch {
      setExports([])
    }
  }

  useEffect(() => {
    loadStatus()
    loadExports()
  }, [])

  async function connect() {
    setConnecting(true)
    try {
      const { url } = await apiClient.get<{ url: string }>('/api/quickbooks/connect')
      window.location.href = url
    } catch {
      onToast('Could not start QuickBooks connection')
      setConnecting(false)
    }
  }

  async function disconnect() {
    try {
      await apiClient.post('/api/quickbooks/disconnect', {})
      setConfirmDisconnect(false)
      await loadStatus()
      onToast('QuickBooks disconnected')
    } catch {
      onToast('Could not disconnect. Try again.')
    }
  }

  async function syncAll() {
    setSyncing(true)
    try {
      const results = await apiClient.post<Array<{ success: boolean }>>('/api/quickbooks/sync-all', {})
      const ok = results.filter((r) => r.success).length
      onToast(`Synced ${ok} of ${results.length} invoice${results.length === 1 ? '' : 's'}`)
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not sync payments')
    } finally {
      setSyncing(false)
    }
  }

  function triggerDownload(filename: string, content: string) {
    const blob = new Blob([content], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }

  async function exportPayroll() {
    if (!periodStart || !periodEnd) {
      onToast('Pick a start and end date')
      return
    }
    setExporting(true)
    try {
      const summary = await apiClient.get<PayrollExportSummary>(
        `/api/quickbooks/payroll/export?periodStart=${periodStart}&periodEnd=${periodEnd}`,
      )
      triggerDownload(`payroll-${periodStart}-to-${periodEnd}.csv`, summary.csvContent)
      onToast(
        `Exported ${summary.staffCount} staff · ${summary.totalHours} hrs · ${formatCurrency(summary.totalCost, 'CAD')} total`,
      )
      loadExports()
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not export payroll')
    } finally {
      setExporting(false)
    }
  }

  async function downloadPast(rec: PayrollExportRecord) {
    try {
      const res = await fetch(`${import.meta.env.VITE_API_URL ?? 'http://localhost:4000'}/api/quickbooks/payroll/exports/${rec.id}/download`, {
        headers: { Authorization: `Bearer ${localStorage.getItem(AUTH_TOKEN_STORAGE_KEY) ?? ''}` },
      })
      if (!res.ok) throw new Error('Download failed')
      triggerDownload(`payroll-${rec.id}.csv`, await res.text())
    } catch {
      onToast('Could not download that export')
    }
  }

  function dateLabel(value: Date): string {
    return new Date(value).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  }

  return (
    <div className="flex max-w-lg flex-col gap-8">
      {/* QuickBooks */}
      <div>
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-espresso text-sm font-semibold text-flour-white">
            QB
          </div>
          <h2 className="text-base font-medium text-espresso">QuickBooks Online</h2>
        </div>

        {conn === null ? (
          <div className="mt-4 h-24 animate-pulse rounded-xl bg-warm-dough" />
        ) : conn.isConnected ? (
          <div className="mt-4 rounded-xl border border-espresso/10 bg-white p-4">
            <div className="text-sm text-espresso">
              Status: <span className="font-medium">Connected ✓</span>
            </div>
            {conn.connectedAt && (
              <div className="mt-1 text-xs text-espresso/50">Connected: {dateLabel(conn.connectedAt)}</div>
            )}
            {conn.realmId && <div className="text-xs text-espresso/50">Account realm: {conn.realmId}</div>}

            <ul className="mt-3 flex flex-col gap-1 text-xs text-espresso/60">
              <li>✓ Auto-invoice on order fulfillment</li>
              <li>✓ Invoice emailed to client automatically</li>
              <li>✓ Payment status sync</li>
            </ul>

            <div className="mt-4 flex items-center gap-3">
              <button
                type="button"
                onClick={syncAll}
                disabled={syncing}
                className="rounded-lg border border-espresso/20 px-3 py-2 text-sm text-espresso hover:bg-espresso/5 disabled:opacity-60"
              >
                {syncing ? 'Syncing...' : 'Sync all payments ↻'}
              </button>
              {confirmDisconnect ? (
                <span className="flex items-center gap-2 text-sm">
                  <span className="text-espresso/60">Disconnect? Existing invoices are unaffected.</span>
                  <button type="button" onClick={disconnect} className="font-medium text-brick-oven">
                    Yes
                  </button>
                  <button type="button" onClick={() => setConfirmDisconnect(false)} className="text-espresso/50">
                    No
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDisconnect(true)}
                  className="text-sm text-espresso/50 hover:text-espresso"
                >
                  Disconnect
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-4 rounded-xl border border-espresso/10 bg-white p-4">
            <div className="text-sm text-espresso">
              Status: <span className="text-espresso/50">Not connected</span>
            </div>
            <p className="mt-2 text-sm text-espresso/60">
              Connect your QuickBooks Online account to automatically generate and send invoices when orders are
              fulfilled.
            </p>
            <button
              type="button"
              onClick={connect}
              disabled={connecting}
              className="mt-3 min-h-11 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white disabled:opacity-60"
            >
              {connecting ? 'Redirecting...' : 'Connect QuickBooks →'}
            </button>
          </div>
        )}
      </div>

      {/* Payroll export */}
      <div className="border-t border-espresso/10 pt-6">
        <h2 className="text-base font-medium text-espresso">Payroll export</h2>
        <p className="mt-1 text-sm text-espresso/50">
          Export staff hours to QuickBooks Payroll. Hours are calculated from clock in/out records.
        </p>

        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-xs text-espresso/50">From</label>
            <input
              type="date"
              value={periodStart}
              onChange={(e) => setPeriodStart(e.target.value)}
              className="rounded-lg border border-espresso/15 bg-flour-white px-3 py-2 text-sm text-espresso outline-none focus:border-brick-oven/50"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-espresso/50">To</label>
            <input
              type="date"
              value={periodEnd}
              onChange={(e) => setPeriodEnd(e.target.value)}
              className="rounded-lg border border-espresso/15 bg-flour-white px-3 py-2 text-sm text-espresso outline-none focus:border-brick-oven/50"
            />
          </div>
          <button
            type="button"
            onClick={exportPayroll}
            disabled={exporting}
            className="min-h-11 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white disabled:opacity-60"
          >
            {exporting ? 'Exporting...' : 'Export payroll CSV →'}
          </button>
        </div>

        {/* Previous exports */}
        <div className="mt-4">
          <button
            type="button"
            onClick={() => setShowExports((v) => !v)}
            className="text-sm font-medium text-espresso/60 hover:text-espresso"
          >
            Previous exports {showExports ? '▴' : '▾'}
          </button>
          {showExports && (
            <div className="mt-2 flex flex-col gap-2">
              {exports === null ? (
                <div className="h-10 animate-pulse rounded bg-warm-dough" />
              ) : exports.length === 0 ? (
                <p className="text-sm text-espresso/40">No exports yet.</p>
              ) : (
                exports.map((rec) => (
                  <div
                    key={rec.id}
                    className="flex items-center justify-between rounded-lg border border-espresso/10 bg-white px-3 py-2 text-sm"
                  >
                    <span className="text-espresso/70">
                      {dateLabel(rec.exportedAt)} · {rec.staffCount} staff · {rec.totalHours} hrs ·{' '}
                      {formatCurrency(rec.totalCost, 'CAD')}
                    </span>
                    <button
                      type="button"
                      onClick={() => downloadPast(rec)}
                      className="shrink-0 text-xs font-medium text-brick-oven hover:text-brick-oven/80"
                    >
                      Download
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function SettingsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const initialTab = TABS.some((t) => t.key === searchParams.get('tab'))
    ? (searchParams.get('tab') as TabKey)
    : 'bakery'
  const [tab, setTab] = useState<TabKey>(initialTab)
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  // Surface the QuickBooks OAuth callback result (?qb=connected|error).
  useEffect(() => {
    const qb = searchParams.get('qb')
    if (qb === 'connected') setToastMessage('QuickBooks connected')
    else if (qb === 'error') setToastMessage('QuickBooks connection failed — try again')
    if (qb) {
      const next = new URLSearchParams(searchParams)
      next.delete('qb')
      setSearchParams(next, { replace: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <AppLayout>
      <div className="max-w-3xl p-6 md:p-8">
        <h1 className="text-2xl font-medium text-espresso">Settings</h1>

        <div className="mt-6 flex gap-6 overflow-x-auto border-b border-espresso/10">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`shrink-0 whitespace-nowrap border-b-2 pb-3 text-sm ${
                tab === t.key
                  ? 'border-brick-oven font-medium text-espresso'
                  : 'border-transparent text-espresso/40 hover:text-espresso/70'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="mt-6">
          {tab === 'bakery' && <BakeryTab onToast={setToastMessage} />}
          {tab === 'products' && <ProductsTab onToast={setToastMessage} />}
          {tab === 'recipe' && <RecipeTab onToast={setToastMessage} />}
          {tab === 'team' && <TeamTab onToast={setToastMessage} />}
          {tab === 'shifts' && <ShiftsTab onToast={setToastMessage} />}
          {tab === 'costs' && <CostsTab onToast={setToastMessage} />}
          {tab === 'integrations' && <IntegrationsTab onToast={setToastMessage} />}
        </div>
      </div>

      <Toast message={toastMessage} onDismiss={() => setToastMessage(null)} />
    </AppLayout>
  )
}

export default SettingsPage
