// lib/meetingEditLog.ts
// Histórico das edições feitas pelo Editor de listas de presença (Configurações).
// Tabela própria, criada sozinha pelo app em bancos antigos (sem mexer em Meeting).

import prisma from '@/lib/prisma';

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS "MeetingEditLog" (
    "id" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "userId" TEXT,
    "userName" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "snapshot" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MeetingEditLog_pkey" PRIMARY KEY ("id")
  )`,
  `ALTER TABLE "MeetingEditLog" ADD COLUMN IF NOT EXISTS "snapshot" JSONB`,
  `CREATE INDEX IF NOT EXISTS "MeetingEditLog_meetingId_createdAt_idx" ON "MeetingEditLog"("meetingId", "createdAt")`,
  `DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MeetingEditLog_meetingId_fkey') THEN
    ALTER TABLE "MeetingEditLog" ADD CONSTRAINT "MeetingEditLog_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$`,
  `ALTER TABLE "MeetingEditLog" ADD COLUMN IF NOT EXISTS "reason" TEXT`,
  `ALTER TABLE "MeetingEditLog" ADD COLUMN IF NOT EXISTS "confirmToken" TEXT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "MeetingEditLog_confirmToken_key" ON "MeetingEditLog"("confirmToken")`,
  `CREATE TABLE IF NOT EXISTS "MeetingReconfirmation" (
    "id" TEXT NOT NULL,
    "editLogId" TEXT NOT NULL,
    "attendanceId" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MeetingReconfirmation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "MeetingReconfirmation_editLogId_fkey" FOREIGN KEY ("editLogId") REFERENCES "MeetingEditLog"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MeetingReconfirmation_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "Attendance"("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "MeetingReconfirmation_editLogId_attendanceId_key" ON "MeetingReconfirmation"("editLogId", "attendanceId")`,
  `CREATE INDEX IF NOT EXISTS "MeetingReconfirmation_attendanceId_idx" ON "MeetingReconfirmation"("attendanceId")`
];

let ready: Promise<boolean> | null = null;

/** Garante a tabela. Nunca lança erro; em falha, tenta de novo na próxima chamada. */
export function ensureMeetingEditLogTable(): Promise<boolean> {
  if (!ready) {
    ready = (async () => {
      for (const sql of STATEMENTS) await prisma.$executeRawUnsafe(sql);
      return true;
    })().catch(error => {
      console.error('Tabela de histórico de edições indisponível:', error instanceof Error ? error.name : 'erro');
      ready = null;
      return false;
    });
  }
  return ready;
}

/** Campos de texto que o editor altera, com o rótulo mostrado no histórico. */
export const EDITABLE_FIELDS = {
  topic: 'Tema',
  farm: 'Local / unidade',
  classification: 'Classificação',
  instructorName: 'Instrutor',
  objective: 'Objetivo',
  programmaticContent: 'Conteúdo programático',
  createdAt: 'Início',
  endedAt: 'Encerramento'
} as const;
export type EditableField = keyof typeof EDITABLE_FIELDS;

/**
 * Cópia da lista como estava antes de uma edição (a 1ª é a original). As assinaturas
 * não entram: são as mesmas da lista e não mudam com o editor.
 */
export type ListSnapshot = {
  topic: string; farm: string; classification: string | null; instructorName: string | null;
  objective: string | null; programmaticContent: string | null;
  createdAt: string; endedAt: string | null; documentHash: string | null;
  attachments: { fileName: string; displayName: string | null; description: string | null; mimeType: string; fileSize: number; fileData: string; pageCount: number | null; order: number }[];
};

export type FieldChange = { field: EditableField | 'attachments'; label: string; before: string | null; after: string | null };
