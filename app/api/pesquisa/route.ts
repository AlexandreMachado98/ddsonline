// app/api/pesquisa/route.ts
// Pesquisa de fixação, respondida logo depois da assinatura do DDS (rota pública).
// A posse da assinatura é provada com o mesmo comprovante usado no questionário
// (quizProof devolvido por /api/presenca; o banco guarda só o hash).
//
// POST { action: 'start',  attendanceId, proof } → perguntas, ou needed: false
// POST { action: 'answer', attendanceId, proof, recallChoice, description, positives }

import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { ensureDdsScheduleTables } from '@/lib/ddsScheduleTables';
import { companyIdForMeeting } from '@/lib/collaborators';
import { isSurveyEnabledForMeeting } from '@/lib/surveySetting';
import { buildRecallOptions, isRecallCorrect, validateFeedback, POSITIVE_OPTIONS } from '@/lib/ddsFeedback';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: noStore });
const notNeeded = () => NextResponse.json({ success: true, needed: false }, { headers: noStore });

/** Só DDS entram na pesquisa (comunicados, treinamentos e campanhas não). */
const ddsOnly = { OR: [{ classification: 'DDS' }, { classification: null }] };

function proofMatches(proof: unknown, storedHash: string | null) {
  if (typeof proof !== 'string' || !/^[0-9a-f]{64}$/.test(proof) || !storedHash) return false;
  const a = Buffer.from(createHash('sha256').update(proof).digest('hex'));
  const b = Buffer.from(storedHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** DDS da mesma empresa (ou do mesmo organizador, sem empresa). */
function scopeWhere(companyId: string | null, organizerId: string | null) {
  if (companyId) return { OR: [{ companyId }, { companyId: null, organizer: { companyId } }] };
  return { organizerId: organizerId || '__nenhum__' };
}

/** DDS anterior da pessoa: pela matrícula; sem matrícula (visitante), pelo nome. */
async function previousForPerson(attendance: { id: string; name: string; createdAt: Date }, registration: string, meetingId: string, scope: object) {
  const person = registration
    ? { registration }
    : { name: { equals: attendance.name.trim(), mode: 'insensitive' as const }, OR: [{ registration: null }, { registration: '' }] };
  const found = await prisma.attendance.findFirst({
    where: {
      ...person, id: { not: attendance.id }, createdAt: { lt: attendance.createdAt },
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
async function previousForGroup(meeting: { id: string; farm: string; createdAt: Date }, scope: object) {
  const base = { id: { not: meeting.id }, createdAt: { lt: meeting.createdAt } };
  const select = { id: true, topic: true };
  return (await prisma.meeting.findFirst({
    where: { AND: [ddsOnly, scope, base, { farm: meeting.farm }] }, orderBy: { createdAt: 'desc' }, select
  })) || (await prisma.meeting.findFirst({
    where: { AND: [ddsOnly, scope, base] }, orderBy: { createdAt: 'desc' }, select
  }));
}

async function loadContext(body: any) {
  if (typeof body?.attendanceId !== 'string' || !body.attendanceId) return { error: fail('Assinatura não informada.', 400) };
  const attendance = await prisma.attendance.findUnique({
    where: { id: body.attendanceId },
    select: {
      id: true, name: true, registration: true, quizProofHash: true, createdAt: true,
      feedback: { select: { id: true } },
      meeting: { select: { id: true, classification: true, companyId: true, organizerId: true, farm: true, createdAt: true } }
    }
  });
  if (!attendance || !proofMatches(body.proof, attendance.quizProofHash)) return { error: fail('Assinatura não encontrada.', 404) };
  const meeting = attendance.meeting;
  const isDds = !meeting.classification || meeting.classification === 'DDS';
  if (!isDds) return { skip: true as const };
  if (!(await isSurveyEnabledForMeeting(meeting.id))) return { skip: true as const }; // desligada pelo organizador
  const registration = attendance.registration?.trim() || '';

  const companyId = await companyIdForMeeting(meeting);
  const scope = scopeWhere(companyId, meeting.organizerId);
  const previous = (await previousForPerson(attendance, registration, meeting.id, scope))
    || (await previousForGroup(meeting, scope));
  if (!previous) return { skip: true as const }; // primeiro DDS registrado: não há tema anterior
  return { attendance, meeting, companyId, scope, registration, previous };
}

export async function POST(req: Request) {
  await ensureDdsScheduleTables();
  const body = await req.json().catch(() => null);
  if (!body) return fail('Solicitação inválida.', 400);
  try {
    const ctx = await loadContext(body);
    if ('error' in ctx) return ctx.error;
    if ('skip' in ctx) return notNeeded();

    if (body.action === 'start') {
      if (ctx.attendance.feedback) return notNeeded();
      const others = await prisma.meeting.findMany({
        where: { AND: [ddsOnly, ctx.scope, { id: { notIn: [ctx.previous.id, ctx.meeting.id] } }] },
        orderBy: { createdAt: 'desc' },
        take: 60,
        select: { topic: true }
      });
      return NextResponse.json({
        success: true, needed: true,
        options: buildRecallOptions(ctx.previous.topic, others.map(o => o.topic)),
        positives: POSITIVE_OPTIONS
      }, { headers: noStore });
    }

    if (body.action === 'answer') {
      const { value, error } = validateFeedback(body);
      if (error || !value) return fail(error || 'Respostas inválidas.', 400);
      const recallCorrect = isRecallCorrect(value.recallChoice, ctx.previous.topic);
      if (!ctx.attendance.feedback) {
        try {
          await prisma.ddsFeedback.create({
            data: {
              attendanceId: ctx.attendance.id, meetingId: ctx.meeting.id,
              previousMeetingId: ctx.previous.id, previousTopic: ctx.previous.topic.slice(0, 200),
              companyId: ctx.companyId, registration: ctx.registration, name: ctx.attendance.name,
              recallChoice: value.recallChoice, recallCorrect, description: value.description, positives: value.positives
            }
          });
        } catch (e: any) {
          if (e?.code !== 'P2002') throw e; // já respondida (duplo toque): mantém a primeira
        }
      }
      return NextResponse.json({ success: true, recallCorrect, previousTopic: ctx.previous.topic }, { headers: noStore });
    }

    return fail('Ação inválida.', 400);
  } catch (error) {
    console.error('Erro na pesquisa de fixação:', error);
    return fail('Não foi possível carregar a pesquisa agora.', 500);
  }
}
