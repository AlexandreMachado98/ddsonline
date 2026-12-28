// app/api/retificacao/[token]/route.ts
// Confirmação pública de uma lista retificada: o participante lê o que mudou e assina.
//
// GET  → versão nova, o que mudou e quem falta confirmar
// POST { attendanceId, registration?, signature, accept: true }
import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { checkAuthRateLimit, recordAuthFailure, resetAuthRateLimit } from '@/lib/auth';
import { validateBase64Image } from '@/lib/fileValidation';
import { ensureMeetingEditLogTable } from '@/lib/meetingEditLog';
import { LEGACY_REASON, signedBefore } from '@/lib/rectification';

export const dynamic = 'force-dynamic';
const noStore = { 'Cache-Control': 'no-store, max-age=0' };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: noStore });
const OUTDATED = 'Esta lista foi retificada de novo. Peça o link atual ao organizador.';

type Params = { params: { token: string } };

async function findEdit(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  return prisma.meetingEditLog.findUnique({
    where: { confirmToken: token },
    select: { id: true, meetingId: true, createdAt: true, userName: true, reason: true, changes: true }
  });
}
const latestEditId = async (db: Pick<typeof prisma, 'meetingEditLog'>, meetingId: string) =>
  (await db.meetingEditLog.findFirst({ where: { meetingId }, orderBy: { createdAt: 'desc' }, select: { id: true } }))?.id;

export async function GET(_req: Request, { params }: Params) {
  try {
    if (!(await ensureMeetingEditLogTable())) return fail('Serviço indisponível. Tente de novo em instantes.', 503);
    const edit = await findEdit(params.token);
    if (!edit) return fail('Link inválido.', 404);
    if (await latestEditId(prisma, edit.meetingId) !== edit.id) return fail(OUTDATED, 410);
    const [meeting, attendees, confirmations] = await Promise.all([
      prisma.meeting.findUnique({
        where: { id: edit.meetingId },
        select: {
          topic: true, farm: true, classification: true, instructorName: true, objective: true, programmaticContent: true,
          createdAt: true, endedAt: true, organizer: { select: { name: true } },
          attachments: { orderBy: { order: 'asc' }, select: { id: true, fileName: true, displayName: true, description: true, mimeType: true, fileData: true } }
        }
      }),
      prisma.attendance.findMany({ where: { meetingId: edit.meetingId }, orderBy: { name: 'asc' }, select: { id: true, name: true, cpf: true, registration: true, createdAt: true } }),
      prisma.meetingReconfirmation.findMany({ where: { editLogId: edit.id }, select: { attendanceId: true } })
    ]);
    if (!meeting) return fail('Lista não encontrada.', 404);
    const done = new Set(confirmations.map(c => c.attendanceId));
    const required = attendees.filter(a => signedBefore(a, edit));
    return NextResponse.json({
      success: true, meeting,
      edit: { createdAt: edit.createdAt, userName: edit.userName, reason: edit.reason || LEGACY_REASON, changes: edit.changes },
      total: required.length, confirmed: required.filter(a => done.has(a.id)).length,
      // A matrícula em si nunca sai daqui: só se ela será pedida.
      pending: required.filter(a => !done.has(a.id)).map(a => ({ id: a.id, name: a.name, role: a.cpf, needsRegistration: Boolean(a.registration) }))
    }, { headers: noStore });
  } catch (error) {
    console.error('[retificacao:get] falha', error instanceof Error ? error.name : 'erro');
    return fail('Não foi possível carregar a lista. Tente de novo.', 500);
  }
}

export async function POST(req: Request, { params }: Params) {
  try {
    if (!(await ensureMeetingEditLogTable())) return fail('Serviço indisponível. Tente de novo em instantes.', 503);
    const body = await req.json().catch(() => ({}));
    if (body.accept !== true) return fail('Confirme que você leu a nova versão.', 400);
    const attendanceId = typeof body.attendanceId === 'string' ? body.attendanceId : '';
    if (!attendanceId) return fail('Escolha o seu nome na lista.', 400);
    const signature = typeof body.signature === 'string' ? body.signature : '';
    if (!signature) return fail('Assine para confirmar.', 400);
    const image = validateBase64Image(signature, 1024 * 1024);
    if (!image.valid) return fail(image.error || 'Assinatura inválida.', 400);

    const edit = await findEdit(params.token);
    if (!edit) return fail('Link inválido.', 404);
    const attendee = await prisma.attendance.findFirst({ where: { id: attendanceId, meetingId: edit.meetingId }, select: { id: true, registration: true, createdAt: true } });
    if (!attendee || !signedBefore(attendee, edit)) return fail('Participante não encontrado nesta lista.', 404);

    if (attendee.registration) {
      const key = `retificacao:${attendee.id}`;
      const rate = checkAuthRateLimit(key);
      if (!rate.allowed) return fail('Muitas tentativas. Aguarde 15 minutos e tente de novo.', 429);
      if (String(body.registration ?? '').trim() !== attendee.registration) {
        recordAuthFailure(key);
        return fail('A matrícula não confere com a da lista.', 403);
      }
      resetAuthRateLimit(key);
    }

    const outcome = await prisma.$transaction(async tx => {
      // Mesmo bloqueio da retificação: ninguém confirma uma versão que está sendo trocada.
      await tx.$queryRawUnsafe('SELECT 1 AS lock_acquired FROM pg_advisory_xact_lock(hashtext($1))', edit.meetingId);
      if (await latestEditId(tx as typeof prisma, edit.meetingId) !== edit.id) return 'OUTDATED';
      const where = { editLogId_attendanceId: { editLogId: edit.id, attendanceId: attendee.id } };
      if (await tx.meetingReconfirmation.findUnique({ where, select: { id: true } })) return 'DUPLICATE';
      await tx.meetingReconfirmation.create({ data: { editLogId: edit.id, attendanceId: attendee.id, signature } });
      return 'OK';
    });
    if (outcome === 'OUTDATED') return fail(OUTDATED, 410);
    if (outcome === 'DUPLICATE') return fail('Você já confirmou esta versão.', 409);
    return NextResponse.json({ success: true, message: 'Nova versão confirmada.' }, { headers: noStore });
  } catch (error) {
    console.error('[retificacao:post] falha', error instanceof Error ? error.name : 'erro');
    return fail('Não foi possível salvar a confirmação. Tente de novo.', 500);
  }
}
