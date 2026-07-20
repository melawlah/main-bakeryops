/**
 * One-shot database setup helper: applies pending migrations, regenerates the
 * Prisma client, and — for local / first-time setup ONLY — optionally seeds
 * test data. Run via `npm run db:setup` from `apps/api`.
 *
 * ─────────────────────────────────────────────────────────────────────────
 *  PRODUCTION NEVER SEEDS.
 * ─────────────────────────────────────────────────────────────────────────
 * `prisma/seed.ts` creates TEST data (a demo bakery, sample clients, staff,
 * ingredients, recurring costs, etc.). Real production data is entered through
 * the app UI. This script therefore:
 *   - ALWAYS refuses to seed when NODE_ENV=production, and
 *   - otherwise only seeds when explicitly asked via SEED_DATABASE=true.
 *
 * Railway applies migrations at release time with `prisma migrate deploy`
 * (see apps/api/Procfile and nixpacks.toml) and never runs the seed path.
 */
import { execSync } from 'node:child_process'

function run(cmd: string): void {
  console.log(`[db:setup] $ ${cmd}`)
  execSync(cmd, { stdio: 'inherit' })
}

const nodeEnv = process.env.NODE_ENV ?? 'development'
const wantSeed = process.env.SEED_DATABASE === 'true'

console.log(`[db:setup] environment: ${nodeEnv}`)

// 1. Apply all pending migrations (idempotent; safe in every environment).
run('prisma migrate deploy --schema=prisma/schema.prisma')

// 2. Ensure the generated Prisma client matches the schema.
run('prisma generate --schema=prisma/schema.prisma')

// 3. Seed — non-production only, and only when explicitly requested.
if (nodeEnv === 'production') {
  console.log(
    '[db:setup] NODE_ENV=production — skipping seed. Production data is entered via the app UI, never seeded.',
  )
} else if (!wantSeed) {
  console.log(
    '[db:setup] SEED_DATABASE is not "true" — skipping seed. Set SEED_DATABASE=true to load test data locally.',
  )
} else {
  run('tsx prisma/seed.ts')
}

console.log('[db:setup] done.')
