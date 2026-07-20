// TODO: Replace every use of this with req.user.bakeryId once real auth
// exists. Centralized here (rather than duplicated per module) so the
// swap to real auth is a one-file change. Matches the fixed id assigned
// to the single seeded bakery in prisma/seed.ts (Wazobia Bakery).
export const SEEDED_BAKERY_ID = 'seed-bakery-wazobia'
