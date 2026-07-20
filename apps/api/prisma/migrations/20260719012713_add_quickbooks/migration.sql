-- AlterTable Bakery
ALTER TABLE "Bakery"
  ADD COLUMN "qbAccessToken" TEXT,
  ADD COLUMN "qbRefreshToken" TEXT,
  ADD COLUMN "qbRealmId" TEXT,
  ADD COLUMN "qbTokenExpiresAt" TIMESTAMP(3),
  ADD COLUMN "qbConnectedAt" TIMESTAMP(3),
  ADD COLUMN "qbIsConnected" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable Client
ALTER TABLE "Client"
  ADD COLUMN "qbCustomerId" TEXT,
  ADD COLUMN "qbCustomerSyncedAt" TIMESTAMP(3);

-- AlterTable Order
ALTER TABLE "Order"
  ADD COLUMN "qbInvoiceId" TEXT,
  ADD COLUMN "qbInvoiceNumber" TEXT,
  ADD COLUMN "qbInvoiceSyncedAt" TIMESTAMP(3),
  ADD COLUMN "qbPaymentStatus" TEXT,
  ADD COLUMN "qbPaymentSyncedAt" TIMESTAMP(3);

-- CreateTable QuickBooksLog
CREATE TABLE "QuickBooksLog" (
  "id" TEXT NOT NULL,
  "bakeryId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "entityType" TEXT NOT NULL,
  "entityId" TEXT,
  "status" TEXT NOT NULL,
  "request" JSONB,
  "response" JSONB,
  "error" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "QuickBooksLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable PayrollExport
CREATE TABLE "PayrollExport" (
  "id" TEXT NOT NULL,
  "bakeryId" TEXT NOT NULL,
  "periodStart" TIMESTAMP(3) NOT NULL,
  "periodEnd" TIMESTAMP(3) NOT NULL,
  "exportedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "exportedById" TEXT NOT NULL,
  "totalHours" DOUBLE PRECISION NOT NULL,
  "totalCost" DOUBLE PRECISION NOT NULL,
  "staffCount" INTEGER NOT NULL,
  "fileContent" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'exported',
  CONSTRAINT "PayrollExport_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "QuickBooksLog" ADD CONSTRAINT "QuickBooksLog_bakeryId_fkey" FOREIGN KEY ("bakeryId") REFERENCES "Bakery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayrollExport" ADD CONSTRAINT "PayrollExport_bakeryId_fkey" FOREIGN KEY ("bakeryId") REFERENCES "Bakery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
