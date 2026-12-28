-- Assinatura de comunicado copiada da assinatura do tema do DDS Semanal (ciência antes do tema)
CREATE TABLE IF NOT EXISTS "DdsNoticeAcknowledgment" (
    "attendanceId" TEXT NOT NULL,
    "themeMeetingId" TEXT,
    "themeTopic" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DdsNoticeAcknowledgment_pkey" PRIMARY KEY ("attendanceId")
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsNoticeAcknowledgment_attendanceId_fkey') THEN
    ALTER TABLE "DdsNoticeAcknowledgment" ADD CONSTRAINT "DdsNoticeAcknowledgment_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "Attendance"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
