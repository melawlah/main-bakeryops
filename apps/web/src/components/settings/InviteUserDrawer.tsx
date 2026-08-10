import { useEffect, useState } from 'react'
import type { InvitedUserResult, PortalVariant, UserRole } from '@bakeryops/shared'
import { apiClient } from '../../lib/api'

interface InviteUserDrawerProps {
  open: boolean
  onClose: () => void
  // Receives the created member plus their temporary password, so the parent
  // can show the credentials for hand-off — email delivery is best-effort.
  onInvited: (result: InvitedUserResult) => void
}

const ROLE_OPTIONS: { value: UserRole; label: string }[] = [
  { value: 'STAFF', label: 'Staff' },
  // Delivery-only: today's confirmed orders, no money, no other pages.
  { value: 'DRIVER', label: 'Driver' },
  { value: 'ADMIN', label: 'Admin' },
  { value: 'OWNER', label: 'Owner' },
]

const PORTAL_OPTIONS: { value: PortalVariant; label: string }[] = [
  { value: 'wholesale', label: 'Wholesale' },
  { value: 'retail', label: 'Retail' },
]

function InviteUserDrawer({ open, onClose, onInvited }: InviteUserDrawerProps) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [whatsappNumber, setWhatsappNumber] = useState('')
  const [role, setRole] = useState<UserRole>('STAFF')
  const [portalVariant, setPortalVariant] = useState<PortalVariant>('wholesale')

  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    if (!open) return
    setName('')
    setEmail('')
    setWhatsappNumber('')
    setRole('STAFF')
    setPortalVariant('wholesale')
    setErrors({})
    setSubmitError(null)
  }, [open])

  function validate(): Record<string, string> {
    const next: Record<string, string> = {}
    if (name.trim().length === 0) next.name = 'Name is required'
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = 'Enter a valid email'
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
      const result = await apiClient.post<InvitedUserResult>('/api/auth/invite', {
        name: name.trim(),
        email: email.trim().toLowerCase(),
        role,
        portalVariant,
        whatsappNumber: whatsappNumber.trim() || undefined,
      })
      onInvited(result)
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
          <h2 className="font-display text-xl text-espresso">Invite team member</h2>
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
            <label htmlFor="inviteName" className="block text-sm font-medium text-espresso">
              Name
            </label>
            <input
              id="inviteName"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            {errors.name && <p className="mt-1 text-xs text-brick-oven">{errors.name}</p>}
          </div>

          <div>
            <label htmlFor="inviteEmail" className="block text-sm font-medium text-espresso">
              Email
            </label>
            <input
              id="inviteEmail"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            {errors.email && <p className="mt-1 text-xs text-brick-oven">{errors.email}</p>}
          </div>

          <div>
            <label htmlFor="inviteWhatsapp" className="block text-sm font-medium text-espresso">
              WhatsApp number (optional)
            </label>
            <input
              id="inviteWhatsapp"
              type="tel"
              value={whatsappNumber}
              onChange={(e) => setWhatsappNumber(e.target.value)}
              placeholder="+1506……"
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            <p className="mt-1 text-xs text-espresso/40">Used for shift reminders and availability requests</p>
          </div>

          <div>
            <label htmlFor="inviteRole" className="block text-sm font-medium text-espresso">
              Role
            </label>
            <select
              id="inviteRole"
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            >
              {ROLE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="invitePortal" className="block text-sm font-medium text-espresso">
              Portal access
            </label>
            <select
              id="invitePortal"
              value={portalVariant}
              onChange={(e) => setPortalVariant(e.target.value as PortalVariant)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            >
              {PORTAL_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          {submitError && <p className="text-xs text-brick-oven">{submitError}</p>}

          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-12 w-full rounded-lg bg-brick-oven text-white disabled:opacity-60"
          >
            {isSubmitting ? 'Sending...' : 'Send invite'}
          </button>
        </form>
      </div>
    </>
  )
}

export default InviteUserDrawer
