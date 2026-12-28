// lib/rectificationServer.ts
// Leitura das retificações e confirmações no banco.
import prisma from '@/lib/prisma';
import { ensureMeetingEditLogTable } from '@/lib/meetingEditLog';
import { sortEdits, type RectificationEdit, type Reconfirmation } from '@/lib/rectification';

/**
 * Lança erro se o histórico não puder ser lido: nesse caso a ata não pode sair,
 * porque não daria para saber se a lista foi retificada.
 */
export async function loadRectifications(meetingId: string): Promise<{ edits: RectificationEdit[]; confirmations: Reconfirmation[]; originalHash: string | null }> {
  if (!(await ensureMeetingEditLogTable())) throw new Error('RECTIFICATION_HISTORY_UNAVAILABLE');
  const rows = await prisma.meetingEditLog.findMany({
    where: { meetingId }, orderBy: { createdAt: 'asc' },
    select: { id: true, createdAt: true, userId: true, userName: true, reason: true, changes: true }
  });
  if (!rows.length) return { edits: [], confirmations: [], originalHash: null };
  const edits = sortEdits(rows as unknown as RectificationEdit[]);
  const [confirmations, original] = await Promise.all([
    prisma.meetingReconfirmation.findMany({
      where: { editLogId: { in: edits.map(e => e.id) } },
      select: { editLogId: true, attendanceId: true, signature: true, createdAt: true }
    }),
    // Só o código: a cópia inteira traz os anexos.
    prisma.$queryRaw<{ hash: string | null }[]>`SELECT "snapshot"->>'documentHash' AS hash FROM "MeetingEditLog" WHERE "id" = ${edits[0].id}`
  ]);
  return { edits, confirmations, originalHash: original[0]?.hash ?? null };
}
