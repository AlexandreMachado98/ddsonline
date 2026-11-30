// lib/quizEventMode.ts
// "Modo evento" do questionário: identificação simplificada (apenas nome completo e empresa),
// sem matrícula, sem consulta ao cadastro de colaboradores, sem foto e sem assinatura.
// Pensado para eventos abertos (SIPAT, palestras, gincanas) com público de várias empresas.
//
// A coluna "eventMode" é lida/gravada por SQL direto e NÃO faz parte do schema do Prisma
// de propósito: assim nenhuma outra consulta de questionário depende dela, e ela é criada
// automaticamente (IF NOT EXISTS) na primeira vez que for usada.

import prisma from '@/lib/prisma';

let ready: Promise<boolean> | null = null;

export function ensureQuizEventModeColumn(): Promise<boolean> {
  if (!ready) {
    ready = prisma.$executeRawUnsafe(`ALTER TABLE "Quiz" ADD COLUMN IF NOT EXISTS "eventMode" BOOLEAN NOT NULL DEFAULT false`)
      .then(() => true)
      .catch(error => {
        console.error('Não foi possível criar a coluna "eventMode" do questionário:', error);
        ready = null;
        return false;
      });
  }
  return ready;
}

/** Retorna o conjunto de ids (dentre os informados) que estão em modo evento. Nunca lança erro. */
export async function quizzesInEventMode(ids: string[]): Promise<Set<string>> {
  if (!ids.length || !(await ensureQuizEventModeColumn())) return new Set();
  try {
    const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT "id" FROM "Quiz" WHERE "eventMode" = true AND "id" = ANY($1::text[])`, ids
    );
    return new Set(rows.map(r => r.id));
  } catch (error) {
    console.error('Falha ao consultar o modo evento dos questionários:', error);
    return new Set();
  }
}

export async function isQuizInEventMode(id: string) {
  return (await quizzesInEventMode([id])).has(id);
}

export async function setQuizEventMode(id: string, enabled: boolean) {
  if (!(await ensureQuizEventModeColumn())) throw new Error('Coluna eventMode indisponível.');
  await prisma.$executeRawUnsafe(`UPDATE "Quiz" SET "eventMode" = $1 WHERE "id" = $2`, enabled, id);
}

// Chave do participante de evento: definida junto às regras da competição (módulo sem dependências).
export { eventParticipantKey, normalizeIdentityPart } from '@/lib/competitionQuizLeague';
