import { useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { apiClient } from '../lib/api'

function isValidPassword(password: string): boolean {
  return password.length >= 8 && /[A-Z]/.test(password) && /[0-9]/.test(password)
}

function ResetPasswordPage() {
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') ?? ''
  const navigate = useNavigate()

  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFieldError(null)
    setServerError(null)

    if (newPassword !== confirmPassword) {
      setFieldError('Passwords do not match.')
      return
    }
    if (!isValidPassword(newPassword)) {
      setFieldError('Password must be at least 8 characters and include one uppercase letter and one number.')
      return
    }

    setIsSubmitting(true)
    try {
      await apiClient.post('/api/auth/reset-password', { token, newPassword })
      navigate('/login', { state: { message: 'Password updated — sign in with your new password.' } })
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center bg-flour-white px-5 py-12 font-sans md:py-20">
      <h1 className="font-display text-3xl text-espresso">bakeryops</h1>

      <form onSubmit={handleSubmit} className="mt-10 w-full max-w-sm">
        <p className="text-center text-sm text-espresso/70">Choose a new password.</p>

        <div className="mt-6">
          <label htmlFor="newPassword" className="block text-sm font-medium text-espresso">
            New password
          </label>
          <input
            id="newPassword"
            type="password"
            autoComplete="new-password"
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
          />
        </div>

        <div className="mt-4">
          <label htmlFor="confirmPassword" className="block text-sm font-medium text-espresso">
            Confirm new password
          </label>
          <input
            id="confirmPassword"
            type="password"
            autoComplete="new-password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
          />
        </div>

        {(fieldError || serverError) && (
          <p className="mt-4 text-sm text-brick-oven" role="alert">
            {fieldError ?? serverError}
          </p>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className="mt-6 min-h-12 w-full rounded-xl bg-brick-oven text-white font-medium disabled:opacity-60"
        >
          {isSubmitting ? 'Updating...' : 'Update password'}
        </button>
      </form>
    </main>
  )
}

export default ResetPasswordPage
