import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { apiClient } from '../lib/api'

function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setIsSubmitting(true)

    try {
      await apiClient.post('/api/auth/forgot-password', { email })
    } catch {
      // Ignored — the success message is shown regardless of the response,
      // matching the backend's own "never reveal whether the email
      // exists" behavior (see auth.routes.ts).
    } finally {
      setIsSubmitting(false)
      setSubmitted(true)
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center bg-flour-white px-5 py-12 font-sans md:py-20">
      <h1 className="font-display text-3xl text-espresso">bakeryops</h1>

      <div className="mt-10 w-full max-w-sm">
        {submitted ? (
          <p className="text-center text-espresso">
            If that email exists you will receive a reset link shortly.
          </p>
        ) : (
          <form onSubmit={handleSubmit}>
            <p className="text-center text-sm text-espresso/70">
              Enter your email and we'll send you a link to reset your password.
            </p>

            <label htmlFor="email" className="mt-6 block text-sm font-medium text-espresso">
              Email
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />

            <button
              type="submit"
              disabled={isSubmitting}
              className="mt-6 min-h-12 w-full rounded-xl bg-brick-oven text-white font-medium disabled:opacity-60"
            >
              {isSubmitting ? 'Sending...' : 'Send reset link'}
            </button>
          </form>
        )}

        <Link to="/login" className="mt-6 block text-center text-sm text-espresso/50 hover:text-espresso">
          Back to login
        </Link>
      </div>
    </main>
  )
}

export default ForgotPasswordPage
