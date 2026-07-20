import type { PortalVariant } from '@bakeryops/shared'

interface PortalCardProps {
  variant: PortalVariant
  title: string
  description: string
  icon: React.ComponentType<{ className?: string }>
}

// Full class strings only — Tailwind can't see class names assembled at
// runtime (e.g. `bg-${variant}`), so each variant gets its own complete set.
const variantStyles: Record<
  PortalVariant,
  {
    card: string
    iconContainer: string
    iconColor: string
    title: string
    description: string
    arrow: string
  }
> = {
  retail: {
    card: 'bg-warm-dough border border-espresso/10 hover:border-brick-oven/30 transition-colors duration-200',
    iconContainer: 'bg-brick-oven',
    iconColor: 'text-flour-white',
    title: 'text-espresso text-lg',
    description: 'text-espresso/60 text-sm',
    arrow: 'text-brick-oven',
  },
  wholesale: {
    // Background fix (2026-07-16, part 4): moved from bg-espresso to the
    // new bg-brick-oven-dark token (#B8461F) — a deliberately on-brand
    // middle ground between the original bg-brick-oven (#C8522A, never
    // cleared normal-text AA at any opacity/size tried across three prior
    // sessions) and bg-espresso (#2C1810, AAA but reads as almost a
    // different brand color from the rest of the wholesale palette).
    // White (#FFFFFF) on #B8461F measures 5.34:1 by the standard WCAG
    // relative-luminance formula (verified with a script — the brief's own
    // estimate of 5.2:1 was close but not exact, same pattern as the
    // espresso figure last session). 5.34:1 clears the 4.5:1 AA threshold
    // for normal text at any size or weight, so — unlike every previous
    // background tried on this card — title and description can use full
    // white with no opacity reduction and no large-text-exemption
    // reasoning required. Matches retail's size/weight exactly
    // (text-lg / text-sm).
    card: 'bg-brick-oven-dark border border-transparent hover:opacity-90 transition-opacity duration-200',
    iconContainer: 'bg-white/15',
    iconColor: 'text-white',
    title: 'text-white text-lg',
    description: 'text-white text-sm',
    arrow: 'text-white',
  },
}

function PortalCard({ variant, title, description, icon: Icon }: PortalCardProps) {
  const styles = variantStyles[variant]

  return (
    <article
      className={`flex min-h-12 flex-row items-center gap-4 rounded-2xl p-5 md:h-full md:flex-col md:items-start md:gap-0 md:p-8 ${styles.card}`}
    >
      <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${styles.iconContainer}`}>
        <Icon className={`h-6 w-6 ${styles.iconColor}`} />
      </div>
      <div className="min-w-0 flex-1 md:mt-5 md:w-full md:flex-initial">
        <h2 className={`font-medium ${styles.title}`}>{title}</h2>
        <p className={styles.description}>{description}</p>
      </div>
      <span className={`shrink-0 text-lg md:mt-auto md:self-end md:pt-6 ${styles.arrow}`} aria-hidden="true">
        →
      </span>
    </article>
  )
}

export default PortalCard
