-- Histórico das edições feitas no Editor de listas de presença (Configurações)
CREATE TABLE IF NOT EXISTS "MeetingEditLog" (
    "id" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "userId" TEXT,
    "userName" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MeetingEditLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "MeetingEditLog_meetingId_createdAt_idx" ON "MeetingEditLog"("meetingId", "createdAt");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MeetingEditLog_meetingId_fkey') THEN
    ALTER TABLE "MeetingEditLog" ADD CONSTRAINT "MeetingEditLog_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
