-- AlterTable
ALTER TABLE "Schedule" ADD COLUMN "additionalDates" TIMESTAMP(3)[] DEFAULT ARRAY[]::TIMESTAMP(3)[];
