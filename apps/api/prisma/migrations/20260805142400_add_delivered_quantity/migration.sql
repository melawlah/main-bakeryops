-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "deliveredAmount" DOUBLE PRECISION,
ADD COLUMN     "hasDeliveryVariance" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "deliveredAt" TIMESTAMP(3),
ADD COLUMN     "deliveredById" TEXT,
ADD COLUMN     "deliveredQuantity" INTEGER,
ADD COLUMN     "deliveredTotal" DOUBLE PRECISION;
