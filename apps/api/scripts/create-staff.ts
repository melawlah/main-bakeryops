/**
 * Create the five real Wazobia staff accounts and remove the seeded
 * placeholder accounts (`<name>@wazobiabakery.com`).
 *
 * Idempotent: an account that already exists is skipped, not overwritten, so
 * this is safe to re-run.
 *
 * Because `StaffAssignment.userId` / `StaffUnavailability.userId` are plain
 * strings rather than foreign keys (see CLAUDE.md), deleting a user does NOT
 * cascade — it would leave rows pointing at a user id that no longer exists,
 * which the schedule grid would render as a broken slot. So the placeholder
 * cleanup also removes those users' own scheduling rows.
 *
 * Usage (DATABASE_URL must point at the target database):
 *   DATABASE_URL="postgresql://..." npx tsx scripts/create-staff.ts
 *
 * Add --dry-run to report what would change without writing.
 */
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

const BCRYPT_ROUNDS = 12
const TEMP_PASSWORD = process.env.STAFF_PASSWORD ?? 'WazobiaTest2026!'
const DRY_RUN = process.argv.includes('--dry-run')

const STAFF = [
  { name: 'Franklin', email: 'franklin.forson@gmail.com' },
  { name: 'Farida', email: 'fareedahokejimi@gmail.com' },
  { name: 'Kosi', email: 'onyiukekosiso@gmail.com' },
  { name: 'Precious', email: 'podusole@gmail.com' },
  { name: 'Jade', email: 'dinyojade@gmail.com' },
]

const PLACEHOLDER_EMAILS = [
  'franklin@wazobiabakery.com',
  'farida@wazobiabakery.com',
  'kosi@wazobiabakery.com',
  'precious@wazobiabakery.com',
]

async function main() {
  if (DRY_RUN) console.log('DRY RUN — no writes will be made\n')

  const bakery = await prisma.bakery.findFirst({ where: { name: 'Wazobia Bakery' } })
  if (!bakery) throw new Error('Bakery "Wazobia Bakery" not found — aborting')
  console.log(`Bakery: ${bakery.name} (${bakery.id})\n`)

  const hashedPassword = await bcrypt.hash(TEMP_PASSWORD, BCRYPT_ROUNDS)

  console.log('— Creating staff accounts —')
  for (const member of STAFF) {
    const existing = await prisma.user.findUnique({ where: { email: member.email } })
    if (existing) {
      console.log(`  skip (exists): ${member.email}`)
      continue
    }
    if (DRY_RUN) {
      console.log(`  would create: ${member.name} — ${member.email}`)
      continue
    }
    const user = await prisma.user.create({
      data: {
        name: member.name,
        email: member.email,
        password: hashedPassword,
        role: 'STAFF',
        portalVariant: 'wholesale',
        bakeryId: bakery.id,
        isActive: true,
      },
    })
    console.log(`  created: ${user.name} — ${user.email}`)
  }

  console.log('\n— Removing placeholder accounts —')
  for (const email of PLACEHOLDER_EMAILS) {
    const placeholder = await prisma.user.findUnique({ where: { email } })
    if (!placeholder) {
      console.log(`  skip (absent): ${email}`)
      continue
    }

    // Count the scheduling rows that would be orphaned by the delete.
    const [assignments, unavailability, availabilityRequests, clockEvents] = await Promise.all([
      prisma.staffAssignment.count({ where: { userId: placeholder.id } }),
      prisma.staffUnavailability.count({ where: { userId: placeholder.id } }),
      prisma.availabilityRequest.count({ where: { userId: placeholder.id } }),
      prisma.clockEvent.count({ where: { userId: placeholder.id } }),
    ])

    if (DRY_RUN) {
      console.log(
        `  would delete: ${email} (+ ${assignments} assignment(s), ` +
          `${unavailability} unavailability, ${availabilityRequests} availability request(s), ` +
          `${clockEvents} clock event(s))`,
      )
      continue
    }

    await prisma.$transaction([
      prisma.staffAssignment.deleteMany({ where: { userId: placeholder.id } }),
      prisma.staffUnavailability.deleteMany({ where: { userId: placeholder.id } }),
      prisma.availabilityRequest.deleteMany({ where: { userId: placeholder.id } }),
      prisma.clockEvent.deleteMany({ where: { userId: placeholder.id } }),
      prisma.user.delete({ where: { id: placeholder.id } }),
    ])
    console.log(
      `  deleted: ${email} (+ ${assignments} assignment(s), ${unavailability} unavailability, ` +
        `${availabilityRequests} availability request(s), ${clockEvents} clock event(s))`,
    )
  }

  console.log('\n— Final staff roster —')
  const users = await prisma.user.findMany({
    where: { bakeryId: bakery.id },
    select: { name: true, email: true, role: true, isActive: true },
    orderBy: [{ role: 'desc' }, { email: 'asc' }],
  })
  for (const u of users) {
    console.log(`  ${u.role.padEnd(5)} ${u.isActive ? 'active  ' : 'inactive'} ${u.name} — ${u.email}`)
  }

  console.log('\nDone')
}

main()
  .catch((err) => {
    console.error('FAILED:', err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
