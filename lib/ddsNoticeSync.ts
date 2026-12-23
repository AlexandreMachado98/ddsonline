// lib/ddsNoticeSync.ts
// Mantém o DDS (Meeting) de cada comunicado coerente com o horário, como em
// lib/ddsScheduleSync.ts: roda quando alguém acessa o link fixo ou a tela do
// organizador. A rota de presença recusa assinaturas fora do prazo porque o
// DDS sai com inviteExpiresAt = encerramento do comunicado.

import prisma from '@/lib/prisma';
import { finalizeMeeting } from '@/lib/ddsScheduleSync';
import { getNoticeState, isNoticeKind, noticeFarmLabel, NOTICE_CLASSIFICATION, type NoticeKind } from '@/lib/ddsNotice';

type NoticeWhere = Record<string, unknown>;

const sameTime = (a: Date | null | undefined, b: Date | null | undefined) =>
  (a ? a.getTime() : null) === (b ? b.getTime() : null);

/** Sincroniza os comunicados que podem precisar de ajuste (já começaram e ainda sem DDS ou com DDS ao vivo). */
export async function syncNotices(where: NoticeWhere = {}, now = new Date()) {
  const candidates = await prisma.ddsNotice.findMany({
    where: {
      ...where,
      opensAt: { lte: now },
      OR: [
        { meetingId: null, closesAt: { gt: now } },
        { meeting: { status: 'LIVE' } },
        { meeting: { attendanceCollectionOpen: true } }
      ]
    },
    include: {
      schedules: { select: { schedule: { select: { farm: true, active: true } } } },
      meeting: { select: { id: true, status: true, inviteExpiresAt: true } }
    }
  });

  for (const notice of candidates) {
    try {
      await syncOne(notice, now);
    } catch (error) {
      console.error(`Falha ao sincronizar o comunicado ${notice.id}:`, error);
    }
  }
}

async function syncOne(notice: any, now: Date) {
  const state = getNoticeState(notice, now);

  if (state === 'OPEN') {
    if (!notice.meeting) {
      // Cria o DDS do comunicado uma única vez, mesmo com acessos simultâneos.
      await prisma.$transaction(async tx => {
        await tx.$queryRawUnsafe('SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext($1))', notice.id);
        const fresh = await tx.ddsNotice.findUnique({ where: { id: notice.id }, select: { meetingId: true } });
        if (fresh?.meetingId) return;
        const kind: NoticeKind = isNoticeKind(notice.kind) ? notice.kind : 'AVISO';
        const meeting = await tx.meeting.create({
          data: {
            topic: notice.title.slice(0, 200),
            farm: noticeFarmLabel(notice.schedules.map((s: any) => s.schedule.farm)),
            type: 'PRESENTIAL',
            classification: NOTICE_CLASSIFICATION[kind],
            objective: notice.message,
            status: 'LIVE',
            organizerId: notice.organizerId,
            companyId: notice.companyId,
            inviteExpiresAt: notice.closesAt,
            createdAt: notice.opensAt
          }
        });
        await tx.ddsNotice.update({ where: { id: notice.id }, data: { meetingId: meeting.id } });
        await copyNoticeAttachmentsToMeeting(tx, notice.id, meeting.id);
      });
      return;
    }
    if (notice.meeting.status === 'LIVE' && !sameTime(notice.meeting.inviteExpiresAt, notice.closesAt)) {
      await prisma.meeting.update({ where: { id: notice.meeting.id }, data: { inviteExpiresAt: notice.closesAt } });
    }
    if (notice.meeting.status === 'LIVE') await repairMissingAttachments(notice.id, notice.meeting.id);
    return;
  }

  if (state === 'CLOSED' && notice.meeting) {
    await finalizeMeeting(notice.meeting.id, notice.closesAt);
  }
}

/**
 * Comunicado aberto cujo DDS ficou sem as imagens (versões antigas só copiavam as imagens
 * na abertura, não as enviadas depois): copia de novo. Só para DDS ao vivo; a ata já
 * encerrada não é alterada.
 */
async function repairMissingAttachments(noticeId: string, meetingId: string) {
  const [inNotice, inMeeting] = await Promise.all([
    prisma.ddsNoticeAttachment.count({ where: { noticeId } }),
    prisma.meetingAttachment.count({ where: { meetingId } })
  ]);
  if (inNotice === inMeeting) return;
  await prisma.$transaction(async tx => {
    await tx.$queryRawUnsafe('SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext($1))', meetingId);
    const meeting = await tx.meeting.findUnique({ where: { id: meetingId }, select: { status: true } });
    if (meeting?.status === 'LIVE') await copyNoticeAttachmentsToMeeting(tx, noticeId, meetingId);
  }, { timeout: 20000 });
}

/** Copia as imagens/PDFs do comunicado para o DDS dele, substituindo as que houver. */
export async function copyNoticeAttachmentsToMeeting(tx: any, noticeId: string, meetingId: string) {
  const attachments = await tx.ddsNoticeAttachment.findMany({ where: { noticeId }, orderBy: { order: 'asc' } });
  await tx.meetingAttachment.deleteMany({ where: { meetingId } });
  if (!attachments.length) return;
  await tx.meetingAttachment.createMany({
    data: attachments.map((a: any) => ({
      meetingId, fileName: a.fileName, displayName: a.displayName, description: a.description,
      mimeType: a.mimeType, fileSize: a.fileSize, fileData: a.fileData, pageCount: a.pageCount, order: a.order
    }))
  });
}
