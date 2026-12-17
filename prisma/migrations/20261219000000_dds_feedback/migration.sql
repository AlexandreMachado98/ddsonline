-- Pesquisa de fixação do DDS (respondida depois da assinatura, sobre o DDS anterior). Idempotente.
CREATE TABLE IF NOT EXISTS "DdsFeedback" (
    "id" TEXT NOT NULL,
    "attendanceId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "previousMeetingId" TEXT,
    "previousTopic" TEXT NOT NULL,
    "companyId" TEXT,
    "registration" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "recallChoice" TEXT NOT NULL,
    "recallCorrect" BOOLEAN NOT NULL,
    "description" TEXT NOT NULL,
    "positives" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DdsFeedback_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "DdsFeedback_attendanceId_key" ON "DdsFeedback"("attendanceId");
CREATE INDEX IF NOT EXISTS "DdsFeedback_meetingId_idx" ON "DdsFeedback"("meetingId");
CREATE INDEX IF NOT EXISTS "DdsFeedback_previousMeetingId_idx" ON "DdsFeedback"("previousMeetingId");
CREATE INDEX IF NOT EXISTS "DdsFeedback_companyId_createdAt_idx" ON "DdsFeedback"("companyId", "createdAt");
CREATE INDEX IF NOT EXISTS "DdsFeedback_registration_idx" ON "DdsFeedback"("registration");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsFeedback_attendanceId_fkey') THEN
    ALTER TABLE "DdsFeedback" ADD CONSTRAINT "DdsFeedback_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "Attendance"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsFeedback_meetingId_fkey') THEN
    ALTER TABLE "DdsFeedback" ADD CONSTRAINT "DdsFeedback_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsFeedback_previousMeetingId_fkey') THEN
    ALTER TABLE "DdsFeedback" ADD CONSTRAINT "DdsFeedback_previousMeetingId_fkey" FOREIGN KEY ("previousMeetingId") REFERENCES "Meeting"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
