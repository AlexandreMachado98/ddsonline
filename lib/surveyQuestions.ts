// lib/surveyQuestions.ts
// Regras do servidor para a pesquisa de fixação: qual é o "DDS anterior" de quem está assinando
// e quais opções aparecem na pergunta 1. Usado na assinatura (/api/presenca), onde a pesquisa
// ativa passa a ser obrigatória, e na rota antiga /api/pesquisa.

import prisma from '@/lib/prisma';
import { buildRecallOptions, POSITIVE_OPTIONS } from '@/lib/ddsFeedback';

/** Só DDS entram na pesquisa (comunicados, treinamentos e campanhas não viram "tema anterior"). */
export const ddsOnly = { OR: [{ classification: 'DDS' }, { classification: null }] };

/** DDS da mesma empresa (ou do mesmo organizador, sem empresa). */
export function surveyScope(companyId: string | null, organizerId: string | null) {
  if (companyId) return { OR: [{ companyId }, { companyId: null, organizer: { companyId } }] };
  return { organizerId: organizerId || '__nenhum__' };
}

export interface PreviousDds { id: string; topic: string }

/** DDS anterior da pessoa: pela matrícula; sem matrícula (visitante), pelo nome. */
async function previousForPerson(
  person: { name: string; registration: string; before: Date; excludeAttendanceId?: string },
  meetingId: string, scope: object
): Promise<PreviousDds | null> {
  const who = person.registration
    ? { registration: person.registration }
    : { name: { equals: person.name.trim(), mode: 'insensitive' as const }, OR: [{ registration: null }, { registration: '' }] };
  const found = await prisma.attendance.findFirst({
    where: {
      ...who,
      ...(person.excludeAttendanceId ? { id: { not: person.excludeAttendanceId } } : {}),
      createdAt: { lt: person.before },
      meetingId: { not: meetingId },
      meeting: { AND: [ddsOnly, scope] }
    },
    orderBy: { createdAt: 'desc' },
    select: { meeting: { select: { id: true, topic: true } } }
  });
  return found?.meeting || null;
}

/**
 * Sem DDS anterior assinado (primeira vez, visitante ou matrícula nova): usa o DDS
 * realizado antes deste no mesmo local (fazenda/unidade) ou, se não houver, na empresa.
 */
async function previousForGroup(meeting: { id: string; farm: string; createdAt: Date }, scope: object): Promise<PreviousDds | null> {
  const base = { id: { not: meeting.id }, createdAt: { lt: meeting.createdAt } };
  const select = { id: true, topic: true };
  return (await prisma.meeting.findFirst({
    where: { AND: [ddsOnly, scope, base, { farm: meeting.farm }] }, orderBy: { createdAt: 'desc' }, select
  })) || (await prisma.meeting.findFirst({
    where: { AND: [ddsOnly, scope, base] }, orderBy: { createdAt: 'desc' }, select
  }));
}

/** O DDS sobre o qual a pessoa responde. null = não há DDS anterior (primeiro DDS registrado). */
export async function findPreviousDds(
  meeting: { id: string; farm: string; createdAt: Date },
  person: { name: string; registration: string; before: Date; excludeAttendanceId?: string },
  scope: object
): Promise<PreviousDds | null> {
  return (await previousForPerson(person, meeting.id, scope)) || (await previousForGroup(meeting, scope));
}

/** Perguntas prontas para a tela: opções da pergunta 1 e da pergunta 3. */
export async function surveyQuestions(previous: PreviousDds, meetingId: string, scope: object) {
  const others = await prisma.meeting.findMany({
    where: { AND: [ddsOnly, scope, { id: { notIn: [previous.id, meetingId] } }] },
    orderBy: { createdAt: 'desc' },
    take: 60,
    select: { topic: true }
  });
  return { options: buildRecallOptions(previous.topic, others.map(o => o.topic)), positives: [...POSITIVE_OPTIONS] };
}
