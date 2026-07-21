import { forwardRef, useState, type InputHTMLAttributes } from 'react'
import { Eye, EyeOff } from 'lucide-react'

type PasswordInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  // Layout classes for the wrapper (e.g. spacing like `mt-1.5`). Kept separate
  // from `className` so the wrapper — which the eye button is positioned
  // against — carries the margin, keeping the icon vertically centred on the
  // input rather than on the input-plus-margin box.
  wrapperClassName?: string
}

/**
 * A password field with a right-aligned eye button that toggles the input
 * between hidden (type="password") and visible (type="text"). Matches the
 * app's standard input styling; forwards all other input props through.
 */
const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(function PasswordInput(
  { wrapperClassName, className, ...props },
  ref,
) {
  const [visible, setVisible] = useState(false)

  return (
    <div className={`relative ${wrapperClassName ?? ''}`}>
      <input
        {...props}
        ref={ref}
        type={visible ? 'text' : 'password'}
        // pr-12 reserves room so long values never run under the eye button.
        className={`min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white pl-4 pr-12 text-espresso outline-none focus:border-brick-oven/50 ${className ?? ''}`}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        title={visible ? 'Hide password' : 'Show password'}
        // Not a tab stop — it's a convenience control, not part of the form flow.
        tabIndex={-1}
        className="absolute inset-y-0 right-0 flex items-center px-3.5 text-espresso/40 transition-colors hover:text-espresso/70"
      >
        {visible ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
      </button>
    </div>
  )
})

export default PasswordInput
