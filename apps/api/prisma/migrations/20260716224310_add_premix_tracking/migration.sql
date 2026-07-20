-- AlterTable
ALTER TABLE "Bakery" ADD COLUMN     "premixCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "premixUpdatedAt" TIMESTAMP(3),
ADD COLUMN     "premixUpdatedBy" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "PremixLog" (
    "id" TEXT NOT NULL,
    "bakeryId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "previous" INTEGER NOT NULL,
    "newTotal" INTEGER NOT NULL,
    "notes" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PremixLog_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "PremixLog" ADD CONSTRAINT "PremixLog_bakeryId_fkey" FOREIGN KEY ("bakeryId") REFERENCES "Bakery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
