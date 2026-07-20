-- AlterTable
ALTER TABLE "Ingredient" ADD COLUMN     "trackStock" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "bagType" TEXT NOT NULL DEFAULT 'regular',
ADD COLUMN     "loavesPerMix" DOUBLE PRECISION NOT NULL DEFAULT 24;

-- CreateTable
CREATE TABLE "MixIngredient" (
    "id" TEXT NOT NULL,
    "bakeryId" TEXT NOT NULL,
    "ingredientId" TEXT NOT NULL,
    "quantityPerMix" DOUBLE PRECISION NOT NULL,
    "unit" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MixIngredient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionWeek" (
    "id" TEXT NOT NULL,
    "bakeryId" TEXT NOT NULL,
    "weekOf" TIMESTAMP(3) NOT NULL,
    "totalMixesNeeded" INTEGER NOT NULL,
    "productionDays" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductionWeek_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionDay" (
    "id" TEXT NOT NULL,
    "productionWeekId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "mixesAssigned" INTEGER NOT NULL,
    "premixCount" INTEGER,
    "premixRecordedById" TEXT,
    "premixRecordedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ProductionDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionRun" (
    "id" TEXT NOT NULL,
    "productionDayId" TEXT NOT NULL,
    "bakeryId" TEXT NOT NULL,
    "confirmedById" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "mixesCompleted" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'IN_PROGRESS',

    CONSTRAINT "ProductionRun_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "MixIngredient" ADD CONSTRAINT "MixIngredient_bakeryId_fkey" FOREIGN KEY ("bakeryId") REFERENCES "Bakery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MixIngredient" ADD CONSTRAINT "MixIngredient_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "Ingredient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionWeek" ADD CONSTRAINT "ProductionWeek_bakeryId_fkey" FOREIGN KEY ("bakeryId") REFERENCES "Bakery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionDay" ADD CONSTRAINT "ProductionDay_productionWeekId_fkey" FOREIGN KEY ("productionWeekId") REFERENCES "ProductionWeek"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionRun" ADD CONSTRAINT "ProductionRun_productionDayId_fkey" FOREIGN KEY ("productionDayId") REFERENCES "ProductionDay"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionRun" ADD CONSTRAINT "ProductionRun_bakeryId_fkey" FOREIGN KEY ("bakeryId") REFERENCES "Bakery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
