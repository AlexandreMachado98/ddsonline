// lib/userSignature.ts
// Assinatura do responsável (organizador/instrutor) guardada no perfil, para sair
// automaticamente na declaração da lista de presença em PDF. Fica numa tabela própria,
// criada sozinha pelo app em bancos antigos (sem mexer na tabela de usuários).

import prisma from '@/lib/prisma';

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS "UserSignature" (
    "userId" TEXT NOT NULL,
    "image" TEXT NOT NULL,
    "autoSign" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UserSignature_pkey" PRIMARY KEY ("userId")
  )`,
  `DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'UserSignature_userId_fkey') THEN
    ALTER TABLE "UserSignature" ADD CONSTRAINT "UserSignature_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$`
];

let ready: Promise<boolean> | null = null;

/** Garante a tabela. Nunca lança erro; em falha, tenta de novo na próxima chamada. */
export function ensureUserSignatureTable(): Promise<boolean> {
  if (!ready) {
    ready = (async () => {
      for (const sql of STATEMENTS) await prisma.$executeRawUnsafe(sql);
      return true;
    })().catch(error => {
      console.error('Tabela de assinatura do responsável indisponível:', error instanceof Error ? error.name : 'erro');
      ready = null;
      return false;
    });
  }
  return ready;
}

export async function getUserSignature(userId: string) {
  if (!(await ensureUserSignatureTable())) return null;
  return prisma.userSignature.findUnique({ where: { userId } });
}

const normalizeName = (v: string | null | undefined) =>
  (v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Assinatura que vai na declaração do PDF da reunião: a do organizador, se ele ligou a
 * assinatura automática e se o instrutor informado é ele mesmo (ou não foi informado).
 */
export async function signatureForMeeting(meeting: { organizerId: string | null; instructorName: string | null }, organizerName: string | null | undefined) {
  if (!meeting.organizerId) return null;
  if (meeting.instructorName && normalizeName(meeting.instructorName) !== normalizeName(organizerName)) return null;
  try {
    const sig = await getUserSignature(meeting.organizerId);
    return sig && sig.autoSign && sig.image ? sig.image : null;
  } catch {
    return null;
  }
}
