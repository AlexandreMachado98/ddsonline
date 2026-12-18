// lib/selfiePolicy.ts
// Selfie de presença opcional por empresa (configurada no DDS Master).
//
// A coluna "Company"."requireSelfie" é criada aqui com SQL idempotente, sem passar pelo
// schema do Prisma, porque o banco é compartilhado com o DDS Master:
//   - empresas que já existiam ficam com a selfie LIGADA (comportamento de antes);
//   - empresas criadas depois disso começam com a selfie DESLIGADA.
// O DDS Master executa as mesmas duas instruções antes de ler ou gravar a opção.

import prisma from '@/lib/prisma';

export const SELFIE_COLUMN_STATEMENTS = [
  'ALTER TABLE "Company" ADD COLUMN IF NOT EXISTS "requireSelfie" BOOLEAN NOT NULL DEFAULT true',
  'ALTER TABLE "Company" ALTER COLUMN "requireSelfie" SET DEFAULT false'
];

let ready: Promise<boolean> | null = null;

async function apply(): Promise<boolean> {
  const rows = await prisma.$queryRawUnsafe<{ d: string | null }[]>(
    `SELECT column_default AS d FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'Company' AND column_name = 'requireSelfie'`
  );
  // Coluna já criada e com o padrão final: nada a fazer (evita travar a tabela à toa).
  if (rows[0] && String(rows[0].d) === 'false') return true;
  for (const sql of SELFIE_COLUMN_STATEMENTS) await prisma.$executeRawUnsafe(sql);
  return true;
}

/** Garante a coluna. Nunca lança erro; em falha, tenta de novo na próxima chamada. */
export function ensureSelfieColumn(): Promise<boolean> {
  if (!ready) {
    ready = apply().catch(error => {
      console.error('Não foi possível preparar a opção de selfie por empresa:', error);
      ready = null;
      return false;
    });
  }
  return ready;
}

/**
 * A empresa exige selfie na presença? Sem empresa identificada, ou se o banco não
 * responder, mantém o comportamento antigo (selfie exigida).
 */
export async function companyRequiresSelfie(companyId: string | null | undefined): Promise<boolean> {
  if (!companyId) return true;
  if (!(await ensureSelfieColumn())) return true;
  try {
    const rows = await prisma.$queryRawUnsafe<{ requireSelfie: boolean }[]>(
      'SELECT "requireSelfie" FROM "Company" WHERE "id" = $1', companyId
    );
    return rows[0]?.requireSelfie ?? true;
  } catch (error) {
    console.error('Falha ao ler a opção de selfie da empresa:', error);
    return true;
  }
}

/** Mesma consulta para várias empresas de uma vez (painel com vários DDS ao vivo). */
export async function requireSelfieByCompany(companyIds: (string | null | undefined)[]): Promise<Map<string, boolean>> {
  const ids = Array.from(new Set(companyIds.filter((id): id is string => Boolean(id))));
  const result = new Map<string, boolean>();
  if (ids.length === 0 || !(await ensureSelfieColumn())) return result;
  try {
    const rows = await prisma.$queryRawUnsafe<{ id: string; requireSelfie: boolean }[]>(
      'SELECT "id", "requireSelfie" FROM "Company" WHERE "id" = ANY($1::text[])', ids
    );
    for (const row of rows) result.set(row.id, row.requireSelfie);
  } catch (error) {
    console.error('Falha ao ler a opção de selfie das empresas:', error);
  }
  return result;
}

// ---------------------------------------------------------------- selfie por sala de DDS
// Cada sala pode sobrepor a regra da empresa: "Meeting"."requireSelfie" = true (foto obrigatória),
// false (só assinatura) ou NULL (segue a empresa, como antes). Coluna criada fora do schema do Prisma.

const MEETING_SELFIE_STATEMENT = 'ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "requireSelfie" BOOLEAN';

let meetingReady: Promise<boolean> | null = null;

async function applyMeeting(): Promise<boolean> {
  const rows = await prisma.$queryRawUnsafe<{ n: number }[]>(
    `SELECT COUNT(*)::int AS n FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'Meeting' AND column_name = 'requireSelfie'`
  );
  if (Number(rows[0]?.n) > 0) return true;
  await prisma.$executeRawUnsafe(MEETING_SELFIE_STATEMENT);
  return true;
}

/** Garante a coluna da sala. Nunca lança erro; em falha, tenta de novo na próxima chamada. */
export function ensureMeetingSelfieColumn(): Promise<boolean> {
  if (!meetingReady) {
    meetingReady = applyMeeting().catch(error => {
      console.error('Não foi possível preparar a opção de foto por sala:', error);
      meetingReady = null;
      return false;
    });
  }
  return meetingReady;
}

/** Escolha de cada sala (true/false); salas que seguem a empresa ficam fora do mapa. */
export async function meetingSelfieOverrides(meetingIds: string[]): Promise<Map<string, boolean>> {
  const ids = Array.from(new Set(meetingIds.filter(Boolean)));
  const result = new Map<string, boolean>();
  if (ids.length === 0 || !(await ensureMeetingSelfieColumn())) return result;
  try {
    const rows = await prisma.$queryRawUnsafe<{ id: string; requireSelfie: boolean | null }[]>(
      'SELECT "id", "requireSelfie" FROM "Meeting" WHERE "id" = ANY($1::text[]) AND "requireSelfie" IS NOT NULL', ids
    );
    for (const row of rows) if (row.requireSelfie !== null) result.set(row.id, row.requireSelfie);
  } catch (error) {
    console.error('Falha ao ler a opção de foto das salas:', error);
  }
  return result;
}

/** A sala exige foto? Escolha da sala; sem escolha, a regra da empresa. */
export async function meetingRequiresSelfie(meetingId: string, companyId: string | null | undefined): Promise<boolean> {
  const overrides = await meetingSelfieOverrides([meetingId]);
  const own = overrides.get(meetingId);
  return own ?? companyRequiresSelfie(companyId);
}

/** Grava a escolha da sala (null = volta a seguir a empresa). */
export async function setMeetingSelfie(meetingId: string, value: boolean | null): Promise<void> {
  if (!(await ensureMeetingSelfieColumn())) throw new Error('Opção de foto indisponível no momento.');
  await prisma.$executeRawUnsafe('UPDATE "Meeting" SET "requireSelfie" = $1 WHERE "id" = $2', value, meetingId);
}
