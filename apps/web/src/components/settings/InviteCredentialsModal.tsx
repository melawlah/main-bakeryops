import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import type { InvitedUserResult } from '@bakeryops/shared'

// Shown straight after an invite succeeds. Resend's test sender only delivers
// to the account's own verified address, so the owner cannot rely on the email
// arriving — these credentials are displayed (and copyable as a ready-to-send
// WhatsApp message) regardless of delivery.
interface InviteCredentialsModalProps {
  result: InvitedUserResult | null
  loginUrl: string
  onClose: () => void
}

function credentialsMessage(result: InvitedUserResult, loginUrl: string): string {
  return [
    `Hi ${result.name}, here are your BakeryOps login details:`,
    `🔗 URL: ${loginUrl}`,
    `📧 Email: ${result.email}`,
    `🔑 Password: ${result.temporaryPassword}`,
    'Please change your password after your first login.',
  ].join('\n')
}

function InviteCredentialsModal({ result, loginUrl, onClose }: InviteCredentialsModalProps) {
  const [copied, setCopied] = useState(false)

  if (!result) return null

  async function handleCopy() {
    const text = credentialsMessage(result!, loginUrl)
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard can be blocked (insecure origin / denied permission). The
      // credentials stay on screen and selectable, so this is recoverable.
      setCopied(false)
    }
  }

  return (
    <>
      <div className="fixed inset-0 z-[60] bg-espresso/30" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="inviteCredsTitle"
        className="fixed left-1/2 top-1/2 z-[70] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-flour-white p-6 shadow-xl"
      >
        <h2 id="inviteCredsTitle" className="flex items-center gap-2 font-display text-xl text-espresso">
          Account created
          <Check className="h-5 w-5 text-green-600" />
        </h2>

        <p className="mt-2 text-sm text-espresso/60">
          Share these details with {result.name} via WhatsApp:
        </p>

        <dl className="mt-4 space-y-2 rounded-xl border border-espresso/15 bg-white p-4 text-sm">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <dt className="text-espresso/50">Login URL:</dt>
            <dd className="min-w-0 break-all font-medium text-espresso">{loginUrl}</dd>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <dt className="text-espresso/50">Email:</dt>
            <dd className="min-w-0 break-all font-medium text-espresso">{result.email}</dd>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <dt className="text-espresso/50">Password:</dt>
            <dd className="min-w-0 break-all font-mono font-medium text-espresso">{result.temporaryPassword}</dd>
          </div>
        </dl>

        <p className="mt-3 text-xs text-espresso/40">
          {result.emailDelivered
            ? 'An invite email was also sent to them.'
            : "The invite email could not be sent, so pass these details on directly."}{' '}
          This password is shown only once — copy it before closing.
        </p>

        <div className="mt-5 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleCopy}
            className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white"
          >
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? 'Copied' : 'Copy login details'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-12 rounded-lg border border-espresso/20 px-5 text-sm text-espresso/70 hover:border-espresso/40 hover:text-espresso"
          >
            Done
          </button>
        </div>
      </div>
    </>
  )
}

export default InviteCredentialsModal
