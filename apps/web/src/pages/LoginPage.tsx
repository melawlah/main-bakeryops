import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

function LoginPage() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const successMessage = (location.state as { message?: string } | null)?.message

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [rememberMe, setRememberMe] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setIsSubmitting(true)

    try {
      await login({ email, password, rememberMe })
      // TODO: redirect to the route the user was headed to (or branch on
      // portalVariant) once there's more than one protected route to send
      // them back to.
      navigate('/wholesale')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center bg-flour-white px-5 py-12 font-sans md:py-20">
      <h1 className="font-display text-3xl text-espresso">bakeryops</h1>

      <form onSubmit={handleSubmit} className="mt-10 w-full max-w-sm">
        {successMessage && <p className="mb-4 text-sm text-espresso/70">{successMessage}</p>}

        <div>
          <label htmlFor="email" className="block text-sm font-medium text-espresso">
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
        </div>

        <div className="mt-4">
          <label htmlFor="password" className="block text-sm font-medium text-espresso">
            Password
          </label>
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
          />
        </div>

        <label className="mt-4 flex min-h-12 items-center gap-2 text-sm text-espresso/70">
          <input
            type="checkbox"
            checked={rememberMe}
            onChange={(e) => setRememberMe(e.target.checked)}
            className="h-4 w-4 rounded border-espresso/30 accent-brick-oven"
          />
          Stay signed in for 7 days
        </label>

        {error && (
          <p className="mt-4 text-sm text-brick-oven" role="alert">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className="mt-6 min-h-12 w-full rounded-xl bg-brick-oven text-white font-medium disabled:opacity-60"
        >
          {isSubmitting ? 'Signing in...' : 'Sign in'}
        </button>

        <Link
          to="/forgot-password"
          className="mt-4 block text-center text-sm text-espresso/50 hover:text-espresso"
        >
          Forgot password?
        </Link>
      </form>
    </main>
  )
}

export default LoginPage
