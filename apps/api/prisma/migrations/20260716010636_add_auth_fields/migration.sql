/*
  Warnings:

  - Added the required column `password` to the `User` table without a default value. This is not possible if the table is not empty.

*/
-- prisma/seed.ts (Step 4 of the 2026-07-16 auth brief) is being rewritten
-- to add hashed passwords to both seeded users, so the 2 existing rows
-- (which predate the password field entirely) are cleared here rather
-- than backfilled with a placeholder. Nothing else has a foreign key into
-- User, so this is isolated. Dev-only data.
DELETE FROM "User";

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "password" TEXT NOT NULL,
ADD COLUMN     "passwordResetExpiry" TIMESTAMP(3),
ADD COLUMN     "passwordResetToken" TEXT,
ADD COLUMN     "portalVariant" TEXT NOT NULL DEFAULT 'wholesale';
