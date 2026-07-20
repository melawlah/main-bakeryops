-- CreateTable StaffUnavailability
CREATE TABLE "StaffUnavailability" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "bakeryId" TEXT NOT NULL,
  "weekOf" TIMESTAMP(3) NOT NULL,
  "reason" TEXT,
  "source" TEXT NOT NULL DEFAULT 'manual',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StaffUnavailability_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StaffUnavailability_userId_weekOf_key" ON "StaffUnavailability"("userId", "weekOf");

-- CreateTable ShiftNotificationJob
CREATE TABLE "ShiftNotificationJob" (
  "id" TEXT NOT NULL,
  "assignmentId" TEXT NOT NULL,
  "bakeryId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "scheduledFor" TIMESTAMP(3) NOT NULL,
  "bullJobId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'scheduled',
  "sentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShiftNotificationJob_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "StaffUnavailability" ADD CONSTRAINT "StaffUnavailability_bakeryId_fkey" FOREIGN KEY ("bakeryId") REFERENCES "Bakery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShiftNotificationJob" ADD CONSTRAINT "ShiftNotificationJob_bakeryId_fkey" FOREIGN KEY ("bakeryId") REFERENCES "Bakery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
