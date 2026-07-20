-- Clean up any existing duplicate recurring operating costs before adding the
-- unique index (keep the earliest row per bakery/template/week). Rows with a
-- NULL recurringCostId (manual + labour lines) are never touched.
DELETE FROM "OperatingCost" a
USING "OperatingCost" b
WHERE a."recurringCostId" IS NOT NULL
  AND a."recurringCostId" = b."recurringCostId"
  AND a."bakeryId" = b."bakeryId"
  AND a."weekOf" = b."weekOf"
  AND a.ctid > b.ctid;

-- CreateIndex: DB-level guarantee against duplicate recurring lines.
CREATE UNIQUE INDEX "OperatingCost_bakeryId_recurringCostId_weekOf_key"
  ON "OperatingCost"("bakeryId", "recurringCostId", "weekOf");
