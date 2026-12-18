// lib/surveySetting.ts
// Liga/desliga a pesquisa de fixação ao final da lista de presença:
//   - por sala individual de DDS ("Meeting"."fixationSurvey");
//   - por cronograma do DDS Semanal ("DdsSchedule"."fixationSurvey"), valendo para todos os temas dele.
//
// As colunas são criadas aqui com SQL idempotente, sem passar pelo schema do Prisma (mesmo padrão
// da selfie por empresa): assim nenhuma consulta existente quebra antes de a coluna existir.
// Na sala, NULL = padrão: ligada em DDS, desligada em Treinamento/Campanha/Comunicado (o organizador
// pode ligar em qualquer sala). No cronograma, padrão LIGADA.

import prisma from '@/lib/prisma';

export const SURVEY_COLUMN_STATEMENTS = [
  'ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "fixationSurvey" BOOLEAN',
  'ALTER TABLE "DdsSchedule" ADD COLUMN IF NOT EXISTS "fixationSurvey" BOOLEAN NOT NULL DEFAULT true'
];

let ready: Promise<boolean> | null = null;

async function apply(): Promise<boolean> {
  const rows = await prisma.$queryRawUnsafe<{ n: number }[]>(
    `SELECT COUNT(*)::int AS n FROM information_schema.columns
      WHERE table_schema = current_schema() AND column_name = 'fixationSurvey'
        AND table_name IN ('Meeting', 'DdsSchedule')`
  );
  if (Number(rows[0]?.n) < 2) {
    for (const sql of SURVEY_COLUMN_STATEMENTS) await prisma.$executeRawUnsafe(sql);
  }
  // Versão anterior: coluna da sala NOT NULL DEFAULT true. Passa a aceitar NULL (= padrão pela
  // classificação). Um "true" gravado era só o padrão antigo; as salas desligadas (false) ficam.
  const meetingCol = await prisma.$queryRawUnsafe<{ nullable: string }[]>(
    `SELECT is_nullable AS nullable FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'Meeting' AND column_name = 'fixationSurvey'`
  );
  if (meetingCol[0]?.nullable === 'NO') {
    await prisma.$transaction([
      prisma.$executeRawUnsafe('ALTER TABLE "Meeting" ALTER COLUMN "fixationSurvey" DROP NOT NULL'),
      prisma.$executeRawUnsafe('ALTER TABLE "Meeting" ALTER COLUMN "fixationSurvey" DROP DEFAULT'),
      prisma.$executeRawUnsafe('UPDATE "Meeting" SET "fixationSurvey" = NULL WHERE "fixationSurvey" = true')
    ]);
  }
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
      `SELECT (COALESCE(m."fixationSurvey", m."classification" IS NULL OR m."classification" = 'DDS')
               AND COALESCE(s."fixationSurvey", true)) AS enabled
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

async function readFlags(table: 'Meeting' | 'DdsSchedule', ids: string[]): Promise<Record<string, boolean | null>> {
  const result: Record<string, boolean | null> = {};
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length || !(await ensureSurveyColumns())) return result;
  try {
    const rows = await prisma.$queryRawUnsafe<{ id: string; enabled: boolean | null }[]>(
      `SELECT "id", "fixationSurvey" AS enabled FROM "${table}" WHERE "id" = ANY($1::text[])`,
      unique
    );
    for (const row of rows) result[row.id] = row.enabled;
  } catch (error) {
    console.error('Falha ao ler a opção da pesquisa de fixação:', error);
  }
  return result;
}

/** Escolha gravada na sala (null = padrão pela classificação). */
export const meetingSurveyFlags = (ids: string[]) => readFlags('Meeting', ids);
/** Opção de cada cronograma do DDS Semanal. Ausente = ligada. */
export async function scheduleSurveyFlags(ids: string[]): Promise<Record<string, boolean>> {
  const raw = await readFlags('DdsSchedule', ids);
  const result: Record<string, boolean> = {};
  for (const [id, value] of Object.entries(raw)) result[id] = value ?? true;
  return result;
}

/** Padrão da pesquisa numa sala sem escolha própria: ligada só em DDS. */
export const surveyDefaultFor = (classification: string | null | undefined) => !classification || classification === 'DDS';

/** Opção da sala já resolvida (escolha da sala ou padrão pela classificação). */
export async function meetingSurveyEnabled(meetingId: string, classification: string | null | undefined): Promise<boolean> {
  const flags = await meetingSurveyFlags([meetingId]);
  return flags[meetingId] ?? surveyDefaultFor(classification);
}

async function writeFlag(table: 'Meeting' | 'DdsSchedule', id: string, enabled: boolean) {
  if (!(await ensureSurveyColumns())) throw new Error('Opção da pesquisa indisponível no momento.');
  await prisma.$executeRawUnsafe(`UPDATE "${table}" SET "fixationSurvey" = $1 WHERE "id" = $2`, enabled, id);
}

export const setMeetingSurvey = (meetingId: string, enabled: boolean) => writeFlag('Meeting', meetingId, enabled);
export const setScheduleSurvey = (scheduleId: string, enabled: boolean) => writeFlag('DdsSchedule', scheduleId, enabled);

/** Acrescenta `fixationSurvey` (escolha da sala ou padrão pela classificação) a cada DDS de uma lista. */
export async function withMeetingSurveyFlag<T extends { id: string; classification?: string | null }>(meetings: T[]): Promise<(T & { fixationSurvey: boolean })[]> {
  const flags = await meetingSurveyFlags(meetings.map(m => m.id));
  return meetings.map(m => ({ ...m, fixationSurvey: flags[m.id] ?? surveyDefaultFor(m.classification) }));
}
