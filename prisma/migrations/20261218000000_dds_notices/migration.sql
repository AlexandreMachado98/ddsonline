-- DDS Semanal: comunicados (aviso, notícia ou treinamento) exibidos junto com o tema do dia. Idempotente.
CREATE TABLE IF NOT EXISTS "DdsNotice" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'AVISO',
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "opensAt" TIMESTAMP(3) NOT NULL,
    "closesAt" TIMESTAMP(3) NOT NULL,
    "companyId" TEXT,
    "organizerId" TEXT NOT NULL,
    "meetingId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DdsNotice_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DdsNoticeSchedule" (
    "noticeId" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    CONSTRAINT "DdsNoticeSchedule_pkey" PRIMARY KEY ("noticeId", "scheduleId")
);

CREATE TABLE IF NOT EXISTS "DdsNoticeAttachment" (
    "id" TEXT NOT NULL,
    "noticeId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "displayName" TEXT,
    "description" TEXT,
    "mimeType" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "fileData" TEXT NOT NULL,
    "pageCount" INTEGER DEFAULT 1,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DdsNoticeAttachment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "DdsNotice_meetingId_key" ON "DdsNotice"("meetingId");
CREATE INDEX IF NOT EXISTS "DdsNotice_organizerId_idx" ON "DdsNotice"("organizerId");
CREATE INDEX IF NOT EXISTS "DdsNotice_companyId_idx" ON "DdsNotice"("companyId");
CREATE INDEX IF NOT EXISTS "DdsNotice_opensAt_idx" ON "DdsNotice"("opensAt");
CREATE INDEX IF NOT EXISTS "DdsNoticeSchedule_scheduleId_idx" ON "DdsNoticeSchedule"("scheduleId");
CREATE INDEX IF NOT EXISTS "DdsNoticeAttachment_noticeId_order_idx" ON "DdsNoticeAttachment"("noticeId", "order");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsNotice_companyId_fkey') THEN
    ALTER TABLE "DdsNotice" ADD CONSTRAINT "DdsNotice_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsNotice_organizerId_fkey') THEN
    ALTER TABLE "DdsNotice" ADD CONSTRAINT "DdsNotice_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsNotice_meetingId_fkey') THEN
    ALTER TABLE "DdsNotice" ADD CONSTRAINT "DdsNotice_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsNoticeSchedule_noticeId_fkey') THEN
    ALTER TABLE "DdsNoticeSchedule" ADD CONSTRAINT "DdsNoticeSchedule_noticeId_fkey" FOREIGN KEY ("noticeId") REFERENCES "DdsNotice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsNoticeSchedule_scheduleId_fkey') THEN
    ALTER TABLE "DdsNoticeSchedule" ADD CONSTRAINT "DdsNoticeSchedule_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "DdsSchedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsNoticeAttachment_noticeId_fkey') THEN
    ALTER TABLE "DdsNoticeAttachment" ADD CONSTRAINT "DdsNoticeAttachment_noticeId_fkey" FOREIGN KEY ("noticeId") REFERENCES "DdsNotice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
