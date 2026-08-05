-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "reversalAt" TIMESTAMP(3),
ADD COLUMN     "reversalById" TEXT,
ADD COLUMN     "reversalReason" TEXT;
