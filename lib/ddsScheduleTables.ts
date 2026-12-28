// lib/ddsScheduleTables.ts
// Cria as tabelas do DDS Semanal se ainda não existirem (mesmo SQL da migração
// 20261116000000_dds_weekly_schedule). Roda uma vez por instância do servidor.

import prisma from '@/lib/prisma';

const STATEMENTS: string[] = [
  "CREATE TABLE IF NOT EXISTS \"DdsSchedule\" (\n    \"id\" TEXT NOT NULL,\n    \"slug\" TEXT NOT NULL,\n    \"name\" TEXT NOT NULL,\n    \"farm\" TEXT NOT NULL,\n    \"active\" BOOLEAN NOT NULL DEFAULT true,\n    \"companyId\" TEXT,\n    \"organizerId\" TEXT NOT NULL,\n    \"createdAt\" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,\n    \"updatedAt\" TIMESTAMP(3) NOT NULL,\n\n    CONSTRAINT \"DdsSchedule_pkey\" PRIMARY KEY (\"id\")\n)",
  "CREATE TABLE IF NOT EXISTS \"DdsScheduleWeek\" (\n    \"id\" TEXT NOT NULL,\n    \"scheduleId\" TEXT NOT NULL,\n    \"startsAt\" TIMESTAMP(3) NOT NULL,\n    \"endsAt\" TIMESTAMP(3) NOT NULL,\n    \"createdAt\" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,\n    \"updatedAt\" TIMESTAMP(3) NOT NULL,\n\n    CONSTRAINT \"DdsScheduleWeek_pkey\" PRIMARY KEY (\"id\")\n)",
  "CREATE TABLE IF NOT EXISTS \"DdsScheduleTheme\" (\n    \"id\" TEXT NOT NULL,\n    \"weekId\" TEXT NOT NULL,\n    \"order\" INTEGER NOT NULL,\n    \"topic\" TEXT NOT NULL,\n    \"objective\" TEXT,\n    \"programmaticContent\" TEXT,\n    \"durationHours\" INTEGER NOT NULL DEFAULT 24,\n    \"opensAt\" TIMESTAMP(3) NOT NULL,\n    \"closesAt\" TIMESTAMP(3) NOT NULL,\n    \"reopenUntil\" TIMESTAMP(3),\n    \"meetingId\" TEXT,\n    \"createdAt\" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,\n    \"updatedAt\" TIMESTAMP(3) NOT NULL,\n\n    CONSTRAINT \"DdsScheduleTheme_pkey\" PRIMARY KEY (\"id\")\n)",
  "CREATE UNIQUE INDEX IF NOT EXISTS \"DdsSchedule_slug_key\" ON \"DdsSchedule\"(\"slug\")",
  "CREATE INDEX IF NOT EXISTS \"DdsSchedule_organizerId_idx\" ON \"DdsSchedule\"(\"organizerId\")",
  "CREATE INDEX IF NOT EXISTS \"DdsSchedule_companyId_idx\" ON \"DdsSchedule\"(\"companyId\")",
  "CREATE INDEX IF NOT EXISTS \"DdsScheduleWeek_scheduleId_startsAt_idx\" ON \"DdsScheduleWeek\"(\"scheduleId\", \"startsAt\")",
  "CREATE UNIQUE INDEX IF NOT EXISTS \"DdsScheduleTheme_meetingId_key\" ON \"DdsScheduleTheme\"(\"meetingId\")",
  "CREATE INDEX IF NOT EXISTS \"DdsScheduleTheme_opensAt_idx\" ON \"DdsScheduleTheme\"(\"opensAt\")",
  "CREATE UNIQUE INDEX IF NOT EXISTS \"DdsScheduleTheme_weekId_order_key\" ON \"DdsScheduleTheme\"(\"weekId\", \"order\")",
  "DO $$ BEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsSchedule_companyId_fkey') THEN\n    ALTER TABLE \"DdsSchedule\" ADD CONSTRAINT \"DdsSchedule_companyId_fkey\" FOREIGN KEY (\"companyId\") REFERENCES \"Company\"(\"id\") ON DELETE CASCADE ON UPDATE CASCADE;\n  END IF;\nEND $$",
  "DO $$ BEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsSchedule_organizerId_fkey') THEN\n    ALTER TABLE \"DdsSchedule\" ADD CONSTRAINT \"DdsSchedule_organizerId_fkey\" FOREIGN KEY (\"organizerId\") REFERENCES \"User\"(\"id\") ON DELETE RESTRICT ON UPDATE CASCADE;\n  END IF;\nEND $$",
  "DO $$ BEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsScheduleWeek_scheduleId_fkey') THEN\n    ALTER TABLE \"DdsScheduleWeek\" ADD CONSTRAINT \"DdsScheduleWeek_scheduleId_fkey\" FOREIGN KEY (\"scheduleId\") REFERENCES \"DdsSchedule\"(\"id\") ON DELETE CASCADE ON UPDATE CASCADE;\n  END IF;\nEND $$",
  "DO $$ BEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsScheduleTheme_weekId_fkey') THEN\n    ALTER TABLE \"DdsScheduleTheme\" ADD CONSTRAINT \"DdsScheduleTheme_weekId_fkey\" FOREIGN KEY (\"weekId\") REFERENCES \"DdsScheduleWeek\"(\"id\") ON DELETE CASCADE ON UPDATE CASCADE;\n  END IF;\nEND $$",
  "DO $$ BEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsScheduleTheme_meetingId_fkey') THEN\n    ALTER TABLE \"DdsScheduleTheme\" ADD CONSTRAINT \"DdsScheduleTheme_meetingId_fkey\" FOREIGN KEY (\"meetingId\") REFERENCES \"Meeting\"(\"id\") ON DELETE SET NULL ON UPDATE CASCADE;\n  END IF;\nEND $$"
];

let ready: Promise<boolean> | null = null;

// Estruturas adicionadas depois da criação das tabelas (migrações posteriores). Todas idempotentes.
const COLUMN_STATEMENTS: string[] = [
  'ALTER TABLE "DdsScheduleTheme" ADD COLUMN IF NOT EXISTS "quizSourceId" TEXT', // 20261117000000_dds_weekly_quiz
  // 20261118000000_dds_weekly_theme_attachments
  "CREATE TABLE IF NOT EXISTS \"DdsScheduleThemeAttachment\" (\n    \"id\" TEXT NOT NULL,\n    \"themeId\" TEXT NOT NULL,\n    \"fileName\" TEXT NOT NULL,\n    \"displayName\" TEXT,\n    \"description\" TEXT,\n    \"mimeType\" TEXT NOT NULL,\n    \"fileSize\" INTEGER NOT NULL,\n    \"fileData\" TEXT NOT NULL,\n    \"pageCount\" INTEGER DEFAULT 1,\n    \"order\" INTEGER NOT NULL DEFAULT 0,\n    \"createdAt\" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,\n    CONSTRAINT \"DdsScheduleThemeAttachment_pkey\" PRIMARY KEY (\"id\")\n)",
  "CREATE INDEX IF NOT EXISTS \"DdsScheduleThemeAttachment_themeId_order_idx\" ON \"DdsScheduleThemeAttachment\"(\"themeId\", \"order\")",
  "DO $$ BEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsScheduleThemeAttachment_themeId_fkey') THEN\n    ALTER TABLE \"DdsScheduleThemeAttachment\" ADD CONSTRAINT \"DdsScheduleThemeAttachment_themeId_fkey\" FOREIGN KEY (\"themeId\") REFERENCES \"DdsScheduleTheme\"(\"id\") ON DELETE CASCADE ON UPDATE CASCADE;\n  END IF;\nEND $$",
  // 20261218000000_dds_notices (comunicados)
  "CREATE TABLE IF NOT EXISTS \"DdsNotice\" (\n    \"id\" TEXT NOT NULL,\n    \"kind\" TEXT NOT NULL DEFAULT 'AVISO',\n    \"title\" TEXT NOT NULL,\n    \"message\" TEXT NOT NULL,\n    \"opensAt\" TIMESTAMP(3) NOT NULL,\n    \"closesAt\" TIMESTAMP(3) NOT NULL,\n    \"companyId\" TEXT,\n    \"organizerId\" TEXT NOT NULL,\n    \"meetingId\" TEXT,\n    \"createdAt\" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,\n    \"updatedAt\" TIMESTAMP(3) NOT NULL,\n    CONSTRAINT \"DdsNotice_pkey\" PRIMARY KEY (\"id\")\n)",
  "CREATE TABLE IF NOT EXISTS \"DdsNoticeSchedule\" (\n    \"noticeId\" TEXT NOT NULL,\n    \"scheduleId\" TEXT NOT NULL,\n    CONSTRAINT \"DdsNoticeSchedule_pkey\" PRIMARY KEY (\"noticeId\", \"scheduleId\")\n)",
  "CREATE TABLE IF NOT EXISTS \"DdsNoticeAttachment\" (\n    \"id\" TEXT NOT NULL,\n    \"noticeId\" TEXT NOT NULL,\n    \"fileName\" TEXT NOT NULL,\n    \"displayName\" TEXT,\n    \"description\" TEXT,\n    \"mimeType\" TEXT NOT NULL,\n    \"fileSize\" INTEGER NOT NULL,\n    \"fileData\" TEXT NOT NULL,\n    \"pageCount\" INTEGER DEFAULT 1,\n    \"order\" INTEGER NOT NULL DEFAULT 0,\n    \"createdAt\" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,\n    CONSTRAINT \"DdsNoticeAttachment_pkey\" PRIMARY KEY (\"id\")\n)",
  "CREATE UNIQUE INDEX IF NOT EXISTS \"DdsNotice_meetingId_key\" ON \"DdsNotice\"(\"meetingId\")",
  "CREATE INDEX IF NOT EXISTS \"DdsNotice_organizerId_idx\" ON \"DdsNotice\"(\"organizerId\")",
  "CREATE INDEX IF NOT EXISTS \"DdsNotice_companyId_idx\" ON \"DdsNotice\"(\"companyId\")",
  "CREATE INDEX IF NOT EXISTS \"DdsNotice_opensAt_idx\" ON \"DdsNotice\"(\"opensAt\")",
  "CREATE INDEX IF NOT EXISTS \"DdsNoticeSchedule_scheduleId_idx\" ON \"DdsNoticeSchedule\"(\"scheduleId\")",
  "CREATE INDEX IF NOT EXISTS \"DdsNoticeAttachment_noticeId_order_idx\" ON \"DdsNoticeAttachment\"(\"noticeId\", \"order\")",
  "DO $$ BEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsNotice_companyId_fkey') THEN\n    ALTER TABLE \"DdsNotice\" ADD CONSTRAINT \"DdsNotice_companyId_fkey\" FOREIGN KEY (\"companyId\") REFERENCES \"Company\"(\"id\") ON DELETE CASCADE ON UPDATE CASCADE;\n  END IF;\nEND $$",
  "DO $$ BEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsNotice_organizerId_fkey') THEN\n    ALTER TABLE \"DdsNotice\" ADD CONSTRAINT \"DdsNotice_organizerId_fkey\" FOREIGN KEY (\"organizerId\") REFERENCES \"User\"(\"id\") ON DELETE RESTRICT ON UPDATE CASCADE;\n  END IF;\nEND $$",
  "DO $$ BEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsNotice_meetingId_fkey') THEN\n    ALTER TABLE \"DdsNotice\" ADD CONSTRAINT \"DdsNotice_meetingId_fkey\" FOREIGN KEY (\"meetingId\") REFERENCES \"Meeting\"(\"id\") ON DELETE SET NULL ON UPDATE CASCADE;\n  END IF;\nEND $$",
  "DO $$ BEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsNoticeSchedule_noticeId_fkey') THEN\n    ALTER TABLE \"DdsNoticeSchedule\" ADD CONSTRAINT \"DdsNoticeSchedule_noticeId_fkey\" FOREIGN KEY (\"noticeId\") REFERENCES \"DdsNotice\"(\"id\") ON DELETE CASCADE ON UPDATE CASCADE;\n  END IF;\nEND $$",
  "DO $$ BEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsNoticeSchedule_scheduleId_fkey') THEN\n    ALTER TABLE \"DdsNoticeSchedule\" ADD CONSTRAINT \"DdsNoticeSchedule_scheduleId_fkey\" FOREIGN KEY (\"scheduleId\") REFERENCES \"DdsSchedule\"(\"id\") ON DELETE CASCADE ON UPDATE CASCADE;\n  END IF;\nEND $$",
  "DO $$ BEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsNoticeAttachment_noticeId_fkey') THEN\n    ALTER TABLE \"DdsNoticeAttachment\" ADD CONSTRAINT \"DdsNoticeAttachment_noticeId_fkey\" FOREIGN KEY (\"noticeId\") REFERENCES \"DdsNotice\"(\"id\") ON DELETE CASCADE ON UPDATE CASCADE;\n  END IF;\nEND $$",
  // 20261219000000_dds_feedback (pesquisa de fixação)
  "CREATE TABLE IF NOT EXISTS \"DdsFeedback\" (\n    \"id\" TEXT NOT NULL,\n    \"attendanceId\" TEXT NOT NULL,\n    \"meetingId\" TEXT NOT NULL,\n    \"previousMeetingId\" TEXT,\n    \"previousTopic\" TEXT NOT NULL,\n    \"companyId\" TEXT,\n    \"registration\" TEXT NOT NULL,\n    \"name\" TEXT NOT NULL,\n    \"recallChoice\" TEXT NOT NULL,\n    \"recallCorrect\" BOOLEAN NOT NULL,\n    \"description\" TEXT NOT NULL,\n    \"positives\" TEXT[],\n    \"createdAt\" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,\n    CONSTRAINT \"DdsFeedback_pkey\" PRIMARY KEY (\"id\")\n)",
  "CREATE UNIQUE INDEX IF NOT EXISTS \"DdsFeedback_attendanceId_key\" ON \"DdsFeedback\"(\"attendanceId\")",
  "CREATE INDEX IF NOT EXISTS \"DdsFeedback_meetingId_idx\" ON \"DdsFeedback\"(\"meetingId\")",
  "CREATE INDEX IF NOT EXISTS \"DdsFeedback_previousMeetingId_idx\" ON \"DdsFeedback\"(\"previousMeetingId\")",
  "CREATE INDEX IF NOT EXISTS \"DdsFeedback_companyId_createdAt_idx\" ON \"DdsFeedback\"(\"companyId\", \"createdAt\")",
  "CREATE INDEX IF NOT EXISTS \"DdsFeedback_registration_idx\" ON \"DdsFeedback\"(\"registration\")",
  "DO $$ BEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsFeedback_attendanceId_fkey') THEN\n    ALTER TABLE \"DdsFeedback\" ADD CONSTRAINT \"DdsFeedback_attendanceId_fkey\" FOREIGN KEY (\"attendanceId\") REFERENCES \"Attendance\"(\"id\") ON DELETE CASCADE ON UPDATE CASCADE;\n  END IF;\nEND $$",
  "DO $$ BEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsFeedback_meetingId_fkey') THEN\n    ALTER TABLE \"DdsFeedback\" ADD CONSTRAINT \"DdsFeedback_meetingId_fkey\" FOREIGN KEY (\"meetingId\") REFERENCES \"Meeting\"(\"id\") ON DELETE CASCADE ON UPDATE CASCADE;\n  END IF;\nEND $$",
  "DO $$ BEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsFeedback_previousMeetingId_fkey') THEN\n    ALTER TABLE \"DdsFeedback\" ADD CONSTRAINT \"DdsFeedback_previousMeetingId_fkey\" FOREIGN KEY (\"previousMeetingId\") REFERENCES \"Meeting\"(\"id\") ON DELETE SET NULL ON UPDATE CASCADE;\n  END IF;\nEND $$",
  // 20261223000000_dds_notice_highlight (alerta piscante)
  'ALTER TABLE "DdsNotice" ADD COLUMN IF NOT EXISTS "highlight" BOOLEAN',
  // 20261224000000_dds_theme_highlight (alerta piscante nos temas)
  'ALTER TABLE "DdsScheduleTheme" ADD COLUMN IF NOT EXISTS "highlight" BOOLEAN NOT NULL DEFAULT false',
  // 20261228000000_dds_notice_acknowledgment (assinatura do comunicado vinda da ciência antes do tema)
  "CREATE TABLE IF NOT EXISTS \"DdsNoticeAcknowledgment\" (\n    \"attendanceId\" TEXT NOT NULL,\n    \"themeMeetingId\" TEXT,\n    \"themeTopic\" TEXT NOT NULL,\n    \"createdAt\" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,\n    CONSTRAINT \"DdsNoticeAcknowledgment_pkey\" PRIMARY KEY (\"attendanceId\")\n)",
  "DO $$ BEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DdsNoticeAcknowledgment_attendanceId_fkey') THEN\n    ALTER TABLE \"DdsNoticeAcknowledgment\" ADD CONSTRAINT \"DdsNoticeAcknowledgment_attendanceId_fkey\" FOREIGN KEY (\"attendanceId\") REFERENCES \"Attendance\"(\"id\") ON DELETE CASCADE ON UPDATE CASCADE;\n  END IF;\nEND $$"
];

async function apply(): Promise<boolean> {
  const rows = await prisma.$queryRawUnsafe<{ n: number }[]>(
    `SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_schema = current_schema() AND table_name IN ('DdsSchedule','DdsScheduleWeek','DdsScheduleTheme')`
  );
  if (rows[0]?.n !== 3) {
    await prisma.$transaction(STATEMENTS.map(sql => prisma.$executeRawUnsafe(sql)));
    console.info('Tabelas do DDS Semanal criadas automaticamente.');
  }
  await prisma.$transaction(COLUMN_STATEMENTS.map(sql => prisma.$executeRawUnsafe(sql)));
  return true;
}

/** Garante as tabelas do DDS Semanal. Nunca lança erro; em falha, tenta de novo na próxima chamada. */
export function ensureDdsScheduleTables(): Promise<boolean> {
  if (!ready) {
    ready = apply().catch(error => {
      console.error('Não foi possível criar as tabelas do DDS Semanal automaticamente:', error);
      ready = null;
      return false;
    });
  }
  return ready;
}
