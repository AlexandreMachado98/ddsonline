// lib/noticeAck.ts
// Marca, na lista do comunicado, as assinaturas que vieram da ciência ("Li e estou ciente")
// antes de um tema do DDS Semanal: a assinatura foi copiada da lista do tema.

import prisma from '@/lib/prisma';
import { ensureDdsScheduleTables } from '@/lib/ddsScheduleTables';

/** Tema de onde veio cada assinatura (por id da presença). Em falha, devolve vazio. */
export async function noticeAckTopics(attendanceIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!attendanceIds.length) return map;
  try {
    await ensureDdsScheduleTables();
    const rows = await prisma.ddsNoticeAcknowledgment.findMany({
      where: { attendanceId: { in: attendanceIds } },
      select: { attendanceId: true, themeTopic: true }
    });
    for (const r of rows) map.set(r.attendanceId, r.themeTopic);
  } catch (error) {
    console.warn('Marcação de ciência indisponível:', error instanceof Error ? error.name : 'erro');
  }
  return map;
}

/** Acrescenta `acknowledgedFrom` (tema do DDS) às presenças que vieram da ciência. */
export async function withNoticeAck<T extends { id: string }>(attendees: T[]): Promise<(T & { acknowledgedFrom?: string })[]> {
  const topics = await noticeAckTopics(attendees.map(a => a.id));
  if (!topics.size) return attendees;
  return attendees.map(a => (topics.has(a.id) ? { ...a, acknowledgedFrom: topics.get(a.id) } : a));
}
