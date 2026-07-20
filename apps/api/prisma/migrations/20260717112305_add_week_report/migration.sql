-- CreateTable
CREATE TABLE "WeekReport" (
    "id" TEXT NOT NULL,
    "bakeryId" TEXT NOT NULL,
    "weekOf" TIMESTAMP(3) NOT NULL,
    "revenue" DOUBLE PRECISION NOT NULL,
    "loavesBaked" INTEGER NOT NULL,
    "grossMargin" DOUBLE PRECISION NOT NULL,
    "aiAnalysis" TEXT NOT NULL,
    "reportData" JSONB NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "regeneratedAt" TIMESTAMP(3),

    CONSTRAINT "WeekReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WeekReport_bakeryId_weekOf_key" ON "WeekReport"("bakeryId", "weekOf");

-- AddForeignKey
ALTER TABLE "WeekReport" ADD CONSTRAINT "WeekReport_bakeryId_fkey" FOREIGN KEY ("bakeryId") REFERENCES "Bakery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
