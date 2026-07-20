import type { PortalVariant } from '@bakeryops/shared'

export interface Portal {
  id: string
  variant: PortalVariant
  title: string
  description: string
  href: string
}
