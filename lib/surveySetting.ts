// lib/surveySetting.ts
// Liga/desliga a pesquisa de fixação ao final da lista de presença:
//   - por sala individual de DDS ("Meeting"."fixationSurvey");
//   - por cronograma do DDS Semanal ("DdsSchedule"."fixationSurvey"), valendo para todos os temas dele.
//
// As colunas são criadas aqui com SQL idempotente, sem passar pelo schema do Prisma (mesmo padrão
// da selfie por empresa): assim nenhuma consulta existente quebra antes de a coluna existir.
// Padrão LIGADA, que é o comportamento de antes desta opção.

import prisma from '@/lib/prisma';

export const SURVEY_COLUMN_STATEMENTS = [
  'ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "fixationSurvey" BOOLEAN NOT NULL DEFAULT true',
  'ALTER TABLE "DdsSchedule" ADD COLUMN IF NOT EXISTS "fixationSurvey" BOOLEAN NOT NULL DEFAULT true'
];

let ready: Promise<boolean> | null = null;

async function apply(): Promise<boolean> {
  const rows = await prisma.$queryRawUnsafe<{ n: number }[]>(
    `SELECT COUNT(*)::int AS n FROM information_schema.columns
      WHERE table_schema = current_schema() AND column_name = 'fixationSurvey'
        AND table_name IN ('Meeting', 'DdsSchedule')`
  );
  if (Number(rows[0]?.n) >= 2) return true; // já existem: não trava as tabelas à toa
  for (const sql of SURVEY_COLUMN_STATEMENTS) await prisma.$executeRawUnsafe(sql);
  return true;
}

/** Garante as colunas. Nunca lança erro; em falha, tenta de novo na próxima chamada. */
export function ensureSurveyColumns(): Promise<boolean> {
  if (!ready) {
    ready = apply().catch(error => {
      console.error('Não foi possível preparar a opção da pesquisa de fixação:', error);
      ready = null;
      return false;
    });
  }
  return ready;
}

/**
 * A pesquisa vale para esta lista? Desligada na sala OU no cronograma do DDS Semanal
 * que gerou a lista = sem pesquisa. Se o banco não responder, mantém ligada.
 */
export async function isSurveyEnabledForMeeting(meetingId: string): Promise<boolean> {
  if (!(await ensureSurveyColumns())) return true;
  try {
    const rows = await prisma.$queryRawUnsafe<{ enabled: boolean }[]>(
      `SELECT (m."fixationSurvey" AND COALESCE(s."fixationSurvey", true)) AS enabled
         FROM "Meeting" m
         LEFT JOIN "DdsScheduleTheme" t ON t."meetingId" = m."id"
         LEFT JOIN "DdsScheduleWeek" w ON w."id" = t."weekId"
         LEFT JOIN "DdsSchedule" s ON s."id" = w."scheduleId"
        WHERE m."id" = $1`,
      meetingId
    );
    return rows[0]?.enabled ?? true;
  } catch (error) {
    console.error('Falha ao ler a opção da pesquisa de fixação:', error);
    return true;
  }
}

async function readFlags(table: 'Meeting' | 'DdsSchedule', ids: string[]): Promise<Record<string, boolean>> {
  const result: Record<string, boolean> = {};
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length || !(await ensureSurveyColumns())) return result;
  try {
    const rows = await prisma.$queryRawUnsafe<{ id: string; enabled: boolean }[]>(
      `SELECT "id", "fixationSurvey" AS enabled FROM "${table}" WHERE "id" = ANY($1::text[])`,
      unique
    );
    for (const row of rows) result[row.id] = row.enabled;
  } catch (error) {
    console.error('Falha ao ler a opção da pesquisa de fixação:', error);
  }
  return result;
}

/** Opção da sala (sem considerar o cronograma), para mostrar no painel. Ausente = ligada. */
export const meetingSurveyFlags = (ids: string[]) => readFlags('Meeting', ids);
/** Opção de cada cronograma do DDS Semanal. Ausente = ligada. */
export const scheduleSurveyFlags = (ids: string[]) => readFlags('DdsSchedule', ids);

async function writeFlag(table: 'Meeting' | 'DdsSchedule', id: string, enabled: boolean) {
  if (!(await ensureSurveyColumns())) throw new Error('Opção da pesquisa indisponível no momento.');
  await prisma.$executeRawUnsafe(`UPDATE "${table}" SET "fixationSurvey" = $1 WHERE "id" = $2`, enabled, id);
}

export const setMeetingSurvey = (meetingId: string, enabled: boolean) => writeFlag('Meeting', meetingId, enabled);
export const setScheduleSurvey = (scheduleId: string, enabled: boolean) => writeFlag('DdsSchedule', scheduleId, enabled);

/** Acrescenta `fixationSurvey` (true/false) a cada DDS de uma lista. */
export async function withMeetingSurveyFlag<T extends { id: string }>(meetings: T[]): Promise<(T & { fixationSurvey: boolean })[]> {
  const flags = await meetingSurveyFlags(meetings.map(m => m.id));
  return meetings.map(m => ({ ...m, fixationSurvey: flags[m.id] ?? true }));
}
