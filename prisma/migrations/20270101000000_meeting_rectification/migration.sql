-- Retificação de listas assinadas: motivo, link e nova assinatura dos participantes
ALTER TABLE "MeetingEditLog" ADD COLUMN IF NOT EXISTS "reason" TEXT;
ALTER TABLE "MeetingEditLog" ADD COLUMN IF NOT EXISTS "confirmToken" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "MeetingEditLog_confirmToken_key" ON "MeetingEditLog"("confirmToken");
CREATE TABLE IF NOT EXISTS "MeetingReconfirmation" (
    "id" TEXT NOT NULL,
    "editLogId" TEXT NOT NULL,
    "attendanceId" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MeetingReconfirmation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "MeetingReconfirmation_editLogId_fkey" FOREIGN KEY ("editLogId") REFERENCES "MeetingEditLog"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MeetingReconfirmation_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "Attendance"("id") ON DELETE CASCADE ON UPDATE CASCADE
  );
CREATE UNIQUE INDEX IF NOT EXISTS "MeetingReconfirmation_editLogId_attendanceId_key" ON "MeetingReconfirmation"("editLogId", "attendanceId");
CREATE INDEX IF NOT EXISTS "MeetingReconfirmation_attendanceId_idx" ON "MeetingReconfirmation"("attendanceId");
