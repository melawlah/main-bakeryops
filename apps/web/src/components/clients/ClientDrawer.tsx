import { useEffect, useState } from 'react'
import type { Client, CreateClientDTO, OrderChannel, OrderFrequency } from '@bakeryops/shared'
import { apiClient } from '../../lib/api'

interface ClientDrawerProps {
  open: boolean
  client: Client | null
  onClose: () => void
  onSaved: (message: string) => void
}

const FREQUENCY_OPTIONS: { value: OrderFrequency; label: string }[] = [
  { value: 'weekly', label: 'Weekly' },
  { value: 'biweekly', label: 'Biweekly' },
  { value: 'adhoc', label: 'Ad hoc' },
]

const CHANNEL_OPTIONS: { value: OrderChannel; label: string }[] = [
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'sms', label: 'SMS' },
  { value: 'email', label: 'Email' },
  { value: 'manual', label: 'Manual entry' },
]

function ClientDrawer({ open, client, onClose, onSaved }: ClientDrawerProps) {
  const isEdit = client !== null

  const [name, setName] = useState('')
  const [orderFrequency, setOrderFrequency] = useState<OrderFrequency>('weekly')
  const [channel, setChannel] = useState<OrderChannel>('whatsapp')
  const [whatsappNumber, setWhatsappNumber] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [notes, setNotes] = useState('')
  const [address, setAddress] = useState('')
  const [city, setCity] = useState('')
  const [deliveryNotes, setDeliveryNotes] = useState('')

  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    if (!open) return
    setName(client?.name ?? '')
    setOrderFrequency(client?.orderFrequency ?? 'weekly')
    setChannel(client?.channel ?? 'whatsapp')
    setWhatsappNumber(client?.whatsappNumber ?? '')
    setPhone(client?.phone ?? '')
    setEmail(client?.email ?? '')
    setNotes(client?.notes ?? '')
    setAddress(client?.address ?? '')
    setCity(client?.city ?? '')
    setDeliveryNotes(client?.deliveryNotes ?? '')
    setErrors({})
    setSubmitError(null)
  }, [open, client])

  function validate(): Record<string, string> {
    const nextErrors: Record<string, string> = {}
    if (name.trim().length === 0) {
      nextErrors.name = 'Client name is required'
    }
    if (channel === 'whatsapp' && whatsappNumber.trim().length === 0) {
      nextErrors.whatsappNumber = 'WhatsApp number is required for this channel'
    }
    if (channel === 'sms' && phone.trim().length === 0) {
      nextErrors.phone = 'Phone number is required for this channel'
    }
    if (channel === 'email' && email.trim().length === 0) {
      nextErrors.email = 'Email is required for this channel'
    }
    return nextErrors
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    const nextErrors = validate()
    setErrors(nextErrors)
    setSubmitError(null)
    if (Object.keys(nextErrors).length > 0) {
      return
    }

    const payload: Omit<CreateClientDTO, 'bakeryId' | 'isActive'> = {
      name: name.trim(),
      orderFrequency,
      channel,
      whatsappNumber: whatsappNumber.trim() ? whatsappNumber.trim() : undefined,
      phone: phone.trim() ? phone.trim() : undefined,
      email: email.trim() ? email.trim() : undefined,
      notes: notes.trim() ? notes.trim() : undefined,
      address: address.trim() ? address.trim() : undefined,
      city: city.trim() ? city.trim() : undefined,
      deliveryNotes: deliveryNotes.trim() ? deliveryNotes.trim() : undefined,
    }

    setIsSubmitting(true)
    try {
      if (isEdit) {
        await apiClient.patch(`/api/clients/${client.id}`, payload)
        onSaved('Client updated')
      } else {
        await apiClient.post('/api/clients', payload)
        onSaved('Client added')
      }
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
          <h2 className="font-display text-xl text-espresso">{isEdit ? 'Edit client' : 'Add client'}</h2>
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
            <label htmlFor="clientName" className="block text-sm font-medium text-espresso">
              Client name
            </label>
            <input
              id="clientName"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            {errors.name && <p className="mt-1 text-xs text-brick-oven">{errors.name}</p>}
          </div>

          <div>
            <label htmlFor="orderFrequency" className="block text-sm font-medium text-espresso">
              Order frequency
            </label>
            <select
              id="orderFrequency"
              value={orderFrequency}
              onChange={(e) => setOrderFrequency(e.target.value as OrderFrequency)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            >
              {FREQUENCY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="channel" className="block text-sm font-medium text-espresso">
              Primary channel
            </label>
            <select
              id="channel"
              value={channel}
              onChange={(e) => setChannel(e.target.value as OrderChannel)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            >
              {CHANNEL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="whatsappNumber" className="block text-sm font-medium text-espresso">
              WhatsApp number
            </label>
            <input
              id="whatsappNumber"
              type="tel"
              value={whatsappNumber}
              onChange={(e) => setWhatsappNumber(e.target.value)}
              placeholder="+1 416 555 0123"
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            {errors.whatsappNumber && <p className="mt-1 text-xs text-brick-oven">{errors.whatsappNumber}</p>}
          </div>

          <div>
            <label htmlFor="phone" className="block text-sm font-medium text-espresso">
              Phone number
            </label>
            <input
              id="phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            {errors.phone && <p className="mt-1 text-xs text-brick-oven">{errors.phone}</p>}
          </div>

          <div>
            <label htmlFor="email" className="block text-sm font-medium text-espresso">
              Email
            </label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            {errors.email && <p className="mt-1 text-xs text-brick-oven">{errors.email}</p>}
          </div>

          <div>
            <label htmlFor="clientNotes" className="block text-sm font-medium text-espresso">
              Notes
            </label>
            <textarea
              id="clientNotes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Any notes about this client"
              className="mt-1.5 w-full rounded-xl border border-espresso/15 bg-flour-white p-3 text-sm text-espresso outline-none focus:border-brick-oven/50"
            />
          </div>

          <div>
            <label htmlFor="clientAddress" className="block text-sm font-medium text-espresso">
              Delivery address
            </label>
            <input
              id="clientAddress"
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="123 Danforth Ave"
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
          </div>

          <div>
            <label htmlFor="clientCity" className="block text-sm font-medium text-espresso">
              City
            </label>
            <input
              id="clientCity"
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="Toronto"
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
          </div>

          <div>
            <label htmlFor="clientDeliveryNotes" className="block text-sm font-medium text-espresso">
              Delivery notes
            </label>
            <textarea
              id="clientDeliveryNotes"
              rows={2}
              value={deliveryNotes}
              onChange={(e) => setDeliveryNotes(e.target.value)}
              placeholder="e.g. Use the back entrance, ask for the kitchen manager"
              className="mt-1.5 w-full rounded-xl border border-espresso/15 bg-flour-white p-3 text-sm text-espresso outline-none focus:border-brick-oven/50"
            />
          </div>

          {submitError && <p className="text-xs text-brick-oven">{submitError}</p>}

          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-12 w-full rounded-lg bg-brick-oven text-white disabled:opacity-60"
          >
            {isSubmitting ? (isEdit ? 'Saving...' : 'Adding...') : isEdit ? 'Save changes' : 'Add client'}
          </button>
        </form>
      </div>
    </>
  )
}

export default ClientDrawer
