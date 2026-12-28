// app/api/dds-semanal/comunicados/route.ts
// Comunicados do DDS Semanal: aviso, notícia ou treinamento importante que aparece
// no link fixo das programações escolhidas, junto com o tema do dia.
//
// GET                          → comunicados visíveis ao usuário
// GET ?attachments=<id>         → imagens/PDFs do comunicado, com conteúdo
// GET ?signatures=<id>          → assinaturas do comunicado (lista leve)
// GET ?attendance=<id>          → foto e assinatura de uma presença (sob demanda)
// POST  { kind, title, message, opensAt, closesAt, scheduleIds }
// PATCH { action: 'update', id, kind?, title?, message?, opensAt?, closesAt?, scheduleIds? }
// PATCH { action: 'close_now', id }
// PATCH { action: 'add_attachment', id, attachment }          (um arquivo por envio)
// PATCH { action: 'set_attachments', id, attachments: [...] } (ordem, legendas e remoções)
// DELETE { id }                                                (só comunicados que ainda não abriram)

import { NextResponse } from 'next/server';
import { noticeAckTopics } from '@/lib/noticeAck';
import prisma from '@/lib/prisma';
import { getAuthenticatedUser } from '@/lib/auth';
import { ensureDdsScheduleTables } from '@/lib/ddsScheduleTables';
import { syncNotices, copyNoticeAttachmentsToMeeting } from '@/lib/ddsNoticeSync';
import { validateAttachment } from '@/lib/fileValidation';
import { getNoticeState, isNoticeKind, validateNoticeWindow, MAX_NOTICE_ATTACHMENTS, noticeHighlighted } from '@/lib/ddsNotice';

export const dynamic = 'force-dynamic';

const json = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const noStore = { 'Cache-Control': 'no-store' };

function canManage(user: any, owner: { organizerId: string; companyId: string | null }) {
  return user.role === 'SUPER_ADMIN' ||
    owner.organizerId === user.id ||
    (user.role === 'COMPANY_ADMIN' && !!user.companyId && user.companyId === owner.companyId);
}

function visibleWhere(user: any) {
  if (user.role === 'SUPER_ADMIN') return {};
  if (user.role === 'COMPANY_ADMIN' && user.companyId) return { OR: [{ organizerId: user.id }, { companyId: user.companyId }] };
  return { organizerId: user.id };
}

async function readBody(req: Request) {
  try { return await req.json(); } catch { return null; }
}

async function loadNotice(id: unknown) {
  if (typeof id !== 'string' || !id) return null;
  return prisma.ddsNotice.findUnique({ where: { id }, include: { _count: { select: { attachments: true } } } });
}

/** Confere as programações escolhidas: existem, o usuário gerencia todas e são da mesma empresa. */
async function resolveSchedules(user: any, raw: unknown): Promise<{ ids?: string[]; companyId?: string | null; error?: string }> {
  const ids = Array.isArray(raw) ? [...new Set(raw.filter((v): v is string => typeof v === 'string' && v.length > 0))] : [];
  if (!ids.length) return { error: 'Escolha pelo menos uma programação (link) onde o comunicado vai aparecer.' };
  if (ids.length > 200) return { error: 'Programações demais.' };
  const schedules = await prisma.ddsSchedule.findMany({ where: { id: { in: ids } }, select: { id: true, organizerId: true, companyId: true } });
  if (schedules.length !== ids.length) return { error: 'Uma das programações escolhidas não existe mais.' };
  if (schedules.some(s => !canManage(user, s))) return { error: 'Você não gerencia uma das programações escolhidas.' };
  const companies = new Set(schedules.map(s => s.companyId || ''));
  if (companies.size > 1) return { error: 'As programações escolhidas precisam ser da mesma empresa.' };
  return { ids, companyId: schedules[0].companyId };
}

function serialize(notice: any, now: Date) {
  return {
    id: notice.id, kind: notice.kind, title: notice.title, message: notice.message,
    opensAt: notice.opensAt, closesAt: notice.closesAt, state: getNoticeState(notice, now),
    highlight: noticeHighlighted(notice),
    meetingId: notice.meetingId, organizerName: notice.organizer?.name || null,
    schedules: notice.schedules.map((s: any) => ({ id: s.schedule.id, name: s.schedule.name, farm: s.schedule.farm })),
    signatures: notice.meeting?._count?.attendees ?? 0,
    attachmentCount: notice._count?.attachments ?? 0
  };
}

export async function GET(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) return json('Sessão inválida.', 401);
  await ensureDdsScheduleTables();
  const params = new URL(req.url).searchParams;
  try {
    const attachmentsId = params.get('attachments');
    if (attachmentsId) {
      const notice = await prisma.ddsNotice.findUnique({ where: { id: attachmentsId }, include: { attachments: { orderBy: { order: 'asc' } } } });
      if (!notice) return json('Comunicado não encontrado.', 404);
      if (!canManage(user, notice)) return json('Acesso negado a este comunicado.', 403);
      return NextResponse.json({ success: true, attachments: notice.attachments });
    }

    const signaturesId = params.get('signatures');
    if (signaturesId) {
      const notice = await loadNotice(signaturesId);
      if (!notice) return json('Comunicado não encontrado.', 404);
      if (!canManage(user, notice)) return json('Acesso negado a este comunicado.', 403);
      await syncNotices({ id: notice.id });
      const fresh = await prisma.ddsNotice.findUnique({ where: { id: notice.id }, select: { meetingId: true, opensAt: true, closesAt: true } });
      const now = new Date();
      // Mesmo formato da lista de assinaturas dos temas (o estado "aberto" vira OPEN/CLOSED/LOCKED).
      const noticeState = getNoticeState(fresh!, now);
      const state = noticeState === 'SCHEDULED' ? 'LOCKED' : noticeState;
      const availableUntil = noticeState === 'OPEN' ? fresh!.closesAt : null;
      if (!fresh?.meetingId) {
        return NextResponse.json({ success: true, now, state, availableUntil, meetingId: null, signatures: [] }, { headers: noStore });
      }
      const attendees = await prisma.attendance.findMany({
        where: { meetingId: fresh.meetingId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, name: true, cpf: true, registration: true, createdAt: true }
      });
      const [withSelfie, withSignature] = await Promise.all([
        prisma.attendance.findMany({ where: { meetingId: fresh.meetingId, NOT: { selfie: '' } }, select: { id: true } }),
        prisma.attendance.findMany({ where: { meetingId: fresh.meetingId, NOT: { signature: '' } }, select: { id: true } })
      ]);
      const ackTopics = await noticeAckTopics(attendees.map(a => a.id));
      const hasSelfie = new Set(withSelfie.map(a => a.id));
      const hasSignature = new Set(withSignature.map(a => a.id));
      return NextResponse.json({
        success: true, now, state, availableUntil, meetingId: fresh.meetingId,
        signatures: attendees.map(a => ({
          id: a.id, name: a.name, role: a.cpf, registration: a.registration, createdAt: a.createdAt,
          hasSelfie: hasSelfie.has(a.id), hasSignature: hasSignature.has(a.id), quizScore: null,
          ...(ackTopics.has(a.id) ? { acknowledgedFrom: ackTopics.get(a.id) } : {})
        }))
      }, { headers: noStore });
    }

    const attendanceId = params.get('attendance');
    if (attendanceId) {
      const attendance = await prisma.attendance.findUnique({
        where: { id: attendanceId },
        select: { id: true, selfie: true, signature: true, meeting: { select: { weeklyNotice: { select: { organizerId: true, companyId: true } } } } }
      });
      const notice = attendance?.meeting?.weeklyNotice;
      if (!attendance || !notice) return json('Assinatura não encontrada.', 404);
      if (!canManage(user, notice)) return json('Acesso negado a este comunicado.', 403);
      return NextResponse.json({ success: true, selfie: attendance.selfie || null, signature: attendance.signature || null }, { headers: noStore });
    }

    const where = visibleWhere(user);
    await syncNotices(where);
    const now = new Date();
    const notices = await prisma.ddsNotice.findMany({
      where,
      orderBy: { opensAt: 'desc' },
      take: 100,
      include: {
        organizer: { select: { name: true } },
        schedules: { select: { schedule: { select: { id: true, name: true, farm: true } } } },
        meeting: { select: { _count: { select: { attendees: true } } } },
        _count: { select: { attachments: true } }
      }
    });
    // Programações que o usuário pode escolher ao criar um comunicado.
    const scheduleOptions = await prisma.ddsSchedule.findMany({
      where, orderBy: { name: 'asc' },
      select: { id: true, name: true, farm: true, slug: true, active: true, companyId: true }
    });
    return NextResponse.json({ success: true, now, notices: notices.map(n => serialize(n, now)), scheduleOptions }, { headers: noStore });
  } catch (error) {
    console.error('Erro ao carregar os comunicados:', error);
    return json('Não foi possível carregar os comunicados.', 500);
  }
}

export async function POST(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) return json('Sessão inválida.', 401);
  if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'ORGANIZER'].includes(user.role)) return json('Acesso negado.', 403);
  await ensureDdsScheduleTables();
  const body = await readBody(req);
  if (!body) return json('Solicitação inválida.', 400);
  try {
    const kind = isNoticeKind(body.kind) ? body.kind : null;
    if (!kind) return json('Escolha o tipo: urgente, comunicado ou treinamento.', 400);
    const title = text(body.title, 200);
    const message = text(body.message, 5000);
    if (!title) return json('Informe o título.', 400);
    if (!message) return json('Escreva o texto do comunicado.', 400);
    const opensAt = new Date(body.opensAt);
    const closesAt = new Date(body.closesAt);
    const windowError = validateNoticeWindow(opensAt, closesAt);
    if (windowError) return json(windowError, 400);
    if (closesAt.getTime() <= Date.now()) return json('O encerramento precisa ser depois de agora.', 400);
    const schedules = await resolveSchedules(user, body.scheduleIds);
    if (schedules.error || !schedules.ids) return json(schedules.error || 'Programações inválidas.', 400);

    const notice = await prisma.ddsNotice.create({
      data: {
        kind, title, message, opensAt, closesAt,
        highlight: typeof body.highlight === 'boolean' ? body.highlight : null,
        organizerId: user.id,
        companyId: schedules.companyId ?? user.companyId ?? null,
        schedules: { create: schedules.ids.map(scheduleId => ({ scheduleId })) }
      },
      select: { id: true }
    });
    await syncNotices({ id: notice.id });
    return NextResponse.json({ success: true, notice }, { status: 201 });
  } catch (error) {
    console.error('Erro ao criar comunicado:', error);
    return json('Não foi possível salvar o comunicado.', 500);
  }
}

export async function PATCH(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) return json('Sessão inválida.', 401);
  await ensureDdsScheduleTables();
  const body = await readBody(req);
  if (!body) return json('Solicitação inválida.', 400);
  const now = new Date();
  try {
    const notice = await loadNotice(body.id);
    if (!notice) return json('Comunicado não encontrado.', 404);
    if (!canManage(user, notice)) return json('Acesso negado a este comunicado.', 403);
    const state = getNoticeState(notice, now);

    if (body.action === 'update') {
      if (state === 'CLOSED') return json('Este comunicado já foi encerrado: ele fica como foi publicado na ata.', 400);
      const data: Record<string, unknown> = {};
      // Depois de aberto, o conteúdo fica como os colaboradores assinaram; dá para mudar o prazo e os links.
      if (state === 'SCHEDULED') {
        if (body.kind !== undefined) {
          if (!isNoticeKind(body.kind)) return json('Tipo inválido.', 400);
          data.kind = body.kind;
        }
        if (body.title !== undefined) { data.title = text(body.title, 200); if (!data.title) return json('Informe o título.', 400); }
        if (body.message !== undefined) { data.message = text(body.message, 5000); if (!data.message) return json('Escreva o texto do comunicado.', 400); }
        if (body.opensAt !== undefined) data.opensAt = new Date(body.opensAt);
      } else if (['kind', 'title', 'message'].some(k => body[k] !== undefined && body[k] !== (notice as any)[k]) ||
        (body.opensAt !== undefined && new Date(body.opensAt).getTime() !== notice.opensAt.getTime())) {
        return json('O comunicado já está aberto: só é possível mudar o encerramento e as programações.', 400);
      }
      if (body.closesAt !== undefined) data.closesAt = new Date(body.closesAt);
      // O alerta piscante só muda a aparência no link: pode ser ligado ou desligado com o comunicado no ar.
      if (typeof body.highlight === 'boolean') data.highlight = body.highlight;
      const opensAt = (data.opensAt as Date) || notice.opensAt;
      const closesAt = (data.closesAt as Date) || notice.closesAt;
      const windowError = validateNoticeWindow(opensAt, closesAt);
      if (windowError) return json(windowError, 400);
      if (closesAt.getTime() <= now.getTime()) return json('O encerramento precisa ser depois de agora. Para encerrar já, use "Encerrar agora".', 400);

      let scheduleIds: string[] | null = null;
      if (body.scheduleIds !== undefined) {
        const schedules = await resolveSchedules(user, body.scheduleIds);
        if (schedules.error || !schedules.ids) return json(schedules.error || 'Programações inválidas.', 400);
        if ((schedules.companyId ?? null) !== (notice.companyId ?? null) && notice.companyId) return json('As programações precisam ser da mesma empresa do comunicado.', 400);
        scheduleIds = schedules.ids;
      }
      await prisma.$transaction(async tx => {
        await tx.ddsNotice.update({ where: { id: notice.id }, data });
        if (scheduleIds) {
          await tx.ddsNoticeSchedule.deleteMany({ where: { noticeId: notice.id, scheduleId: { notIn: scheduleIds } } });
          await tx.ddsNoticeSchedule.createMany({ data: scheduleIds.map(scheduleId => ({ noticeId: notice.id, scheduleId })), skipDuplicates: true });
        }
      });
      await syncNotices({ id: notice.id });
      return NextResponse.json({ success: true });
    }

    if (body.action === 'close_now') {
      if (state !== 'OPEN') return json('Só é possível encerrar um comunicado aberto.', 400);
      await prisma.ddsNotice.update({ where: { id: notice.id }, data: { closesAt: now } });
      await syncNotices({ id: notice.id }, new Date(now.getTime() + 1));
      return NextResponse.json({ success: true });
    }

    if (body.action === 'add_attachment') {
      if (state === 'CLOSED') return json('Este comunicado já foi encerrado: os arquivos ficam como foram publicados na ata.', 400);
      if (notice._count.attachments >= MAX_NOTICE_ATTACHMENTS) return json(`Cada comunicado aceita no máximo ${MAX_NOTICE_ATTACHMENTS} imagens ou PDFs.`, 400);
      const att = body.attachment || {};
      const fileData = typeof att.fileData === 'string' ? att.fileData : '';
      const check = validateAttachment({ ...att, fileData });
      if (!check.valid) return json(check.error || 'Arquivo inválido.', 400);
      // Comunicado já aberto: a imagem vai também para o DDS que os colaboradores estão vendo
      // (antes ficava só no comunicado e não aparecia na tela de assinatura).
      const created = await prisma.$transaction(async tx => {
        const row = await tx.ddsNoticeAttachment.create({
        data: {
          noticeId: notice.id,
          fileName: String(att.fileName || 'imagem').slice(0, 100),
          displayName: String(att.displayName || att.fileName || 'Imagem').slice(0, 100),
          description: att.description ? String(att.description).slice(0, 500).trim() : null,
          mimeType: check.detectedMime || String(att.mimeType || 'image/jpeg').slice(0, 50),
          fileSize: Number(att.fileSize) || Math.round(fileData.length * 0.75),
          fileData,
          pageCount: Number(att.pageCount) || 1,
          order: notice._count.attachments
        },
        select: { id: true }
        });
        const fresh = await tx.ddsNotice.findUnique({ where: { id: notice.id }, select: { meetingId: true } });
        if (fresh?.meetingId) await copyNoticeAttachmentsToMeeting(tx, notice.id, fresh.meetingId);
        return row;
      }, { timeout: 20000 });
      return NextResponse.json({ success: true, attachment: created });
    }

    if (body.action === 'set_attachments') {
      if (state === 'CLOSED') return json('Este comunicado já foi encerrado: os arquivos ficam como foram publicados na ata.', 400);
      if (!Array.isArray(body.attachments)) return json('Lista de arquivos inválida.', 400);
      if (body.attachments.length > MAX_NOTICE_ATTACHMENTS) return json(`Cada comunicado aceita no máximo ${MAX_NOTICE_ATTACHMENTS} imagens ou PDFs.`, 400);
      const stored = await prisma.ddsNoticeAttachment.findMany({ where: { noticeId: notice.id }, select: { id: true, fileData: true } });
      const existing = new Map(stored.map(a => [a.id, a.fileData]));
      type Meta = { fileName: string; displayName: string; description: string | null; order: number };
      type Item = { id: string; data: Meta } | { id: null; data: Meta & { fileData: string; mimeType: string; fileSize: number; pageCount: number } };
      const items: Item[] = [];
      for (let idx = 0; idx < body.attachments.length; idx++) {
        const att = body.attachments[idx] || {};
        const keepId = typeof att.id === 'string' && existing.has(att.id) ? att.id : null;
        const fileData = typeof att.fileData === 'string' && att.fileData ? att.fileData : (keepId ? existing.get(keepId) || '' : '');
        const check = validateAttachment({ ...att, fileData });
        if (!check.valid) return json(`Arquivo ${idx + 1}: ${check.error}`, 400);
        const meta = {
          fileName: String(att.fileName || `imagem_${idx + 1}`).slice(0, 100),
          displayName: String(att.displayName || att.fileName || `Imagem ${idx + 1}`).slice(0, 100),
          description: att.description ? String(att.description).slice(0, 500).trim() : null,
          order: idx
        };
        items.push(keepId
          ? { id: keepId, data: meta }
          : { id: null, data: { ...meta, fileData, mimeType: check.detectedMime || String(att.mimeType || 'image/jpeg').slice(0, 50), fileSize: Number(att.fileSize) || Math.round(fileData.length * 0.75), pageCount: Number(att.pageCount) || 1 } });
      }
      const keptIds = items.flatMap(i => i.id !== null ? [i.id] : []);
      await prisma.$transaction(async tx => {
        await tx.ddsNoticeAttachment.deleteMany({ where: { noticeId: notice.id, id: { notIn: keptIds } } });
        for (const item of items) {
          if (item.id !== null) await tx.ddsNoticeAttachment.update({ where: { id: item.id }, data: item.data });
          else await tx.ddsNoticeAttachment.create({ data: { ...item.data, noticeId: notice.id } });
        }
        // Comunicado aberto: atualiza também o DDS que os colaboradores estão vendo.
        if (notice.meetingId) await copyNoticeAttachmentsToMeeting(tx, notice.id, notice.meetingId);
      }, { timeout: 20000 });
      return NextResponse.json({ success: true, count: items.length });
    }

    return json('Ação inválida.', 400);
  } catch (error) {
    console.error('Erro ao atualizar comunicado:', error);
    return json('Não foi possível salvar as alterações.', 500);
  }
}

export async function DELETE(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) return json('Sessão inválida.', 401);
  await ensureDdsScheduleTables();
  const body = await readBody(req);
  try {
    const notice = await loadNotice(body?.id);
    if (!notice) return json('Comunicado não encontrado.', 404);
    if (!canManage(user, notice)) return json('Acesso negado a este comunicado.', 403);
    if (notice.meetingId || getNoticeState(notice, new Date()) !== 'SCHEDULED') {
      return json('Este comunicado já começou e não pode ser excluído. Use "Encerrar agora"; a lista fica no Histórico.', 400);
    }
    await prisma.ddsNotice.delete({ where: { id: notice.id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Erro ao excluir comunicado:', error);
    return json('Não foi possível excluir o comunicado.', 500);
  }
}
