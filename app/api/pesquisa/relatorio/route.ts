// app/api/pesquisa/relatorio/route.ts
// Relatório da pesquisa de fixação (organizador): índice de quem lembrou o tema
// anterior, avaliação por tema e as respostas de cada colaborador.
//
// GET ?from=YYYY-MM-DD&to=YYYY-MM-DD   (padrão: últimos 30 dias)

import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getAuthenticatedUser } from '@/lib/auth';
import { ensureDdsScheduleTables } from '@/lib/ddsScheduleTables';
import { aggregateByTheme, percent } from '@/lib/ddsFeedback';

export const dynamic = 'force-dynamic';

const MAX_ROWS = 2000;
const json = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

/** DDS em que o usuário pode ver as respostas (mesma regra da ata completa). */
function meetingScope(user: any) {
  if (user.role === 'SUPER_ADMIN') return {};
  if (user.role === 'COMPANY_ADMIN' && user.companyId) return { OR: [{ organizerId: user.id }, { companyId: user.companyId }] };
  return { organizerId: user.id };
}

function parseDay(value: string | null, endOfDay: boolean): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  // Dias inteiros no horário de Brasília (UTC-3).
  const d = new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}-03:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function GET(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) return json('Sessão inválida.', 401);
  await ensureDdsScheduleTables();
  const params = new URL(req.url).searchParams;
  const to = parseDay(params.get('to'), true) || new Date();
  const from = parseDay(params.get('from'), false) || new Date(to.getTime() - 30 * 24 * 3600 * 1000);
  if (from > to) return json('A data inicial precisa ser antes da final.', 400);

  try {
    const where = { createdAt: { gte: from, lte: to }, meeting: meetingScope(user) };
    const [total, rows] = await Promise.all([
      prisma.ddsFeedback.count({ where }),
      prisma.ddsFeedback.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: MAX_ROWS,
        select: {
          id: true, createdAt: true, name: true, registration: true,
          previousMeetingId: true, previousTopic: true, recallChoice: true, recallCorrect: true,
          description: true, positives: true,
          meeting: { select: { topic: true, farm: true } },
          previousMeeting: { select: { createdAt: true, farm: true } }
        }
      })
    ]);

    const recalled = rows.filter(r => r.recallCorrect).length;
    const positiveCounts = new Map<string, number>();
    rows.forEach(r => r.positives.forEach(p => positiveCounts.set(p, (positiveCounts.get(p) || 0) + 1)));
    const previousDates = new Map(rows.map(r => [r.previousMeetingId, r.previousMeeting?.createdAt || null]));
    const previousFarms = new Map(rows.map(r => [r.previousMeetingId, r.previousMeeting?.farm || null]));

    return NextResponse.json({
      success: true,
      period: { from, to },
      truncated: total > rows.length,
      totals: {
        responses: rows.length,
        recalled,
        recallRate: percent(recalled, rows.length),
        // Visitantes não têm matrícula: contam pelo nome.
        people: new Set(rows.map(r => r.registration || `visitante:${r.name.trim().toLowerCase()}`)).size
      },
      positives: [...positiveCounts.entries()].map(([label, count]) => ({ label, count, rate: percent(count, rows.length) }))
        .sort((a, b) => b.count - a.count),
      themes: aggregateByTheme(rows.map(r => ({ previousMeetingId: r.previousMeetingId, previousTopic: r.previousTopic, recallCorrect: r.recallCorrect, positives: r.positives })))
        .map(t => ({ ...t, date: previousDates.get(t.previousMeetingId) || null, farm: previousFarms.get(t.previousMeetingId) || null })),
      answers: rows.map(r => ({
        id: r.id, createdAt: r.createdAt, name: r.name, registration: r.registration,
        answeredIn: r.meeting?.topic || null, farm: r.meeting?.farm || null,
        previousTopic: r.previousTopic, recallChoice: r.recallChoice, recallCorrect: r.recallCorrect,
        description: r.description, positives: r.positives
      }))
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Erro no relatório da pesquisa de fixação:', error);
    return json('Não foi possível carregar o relatório.', 500);
  }
}
