// POST /api/ao-vivo/[code]/controle { action, playerId? } — comandos do apresentador (requer login).
// action: start | close | leaderboard | next | finish | remove

import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth';
import { canManageStandaloneQuiz } from '@/lib/quizAccess';
import { controlSession, liveErrorResponse, sessionOwner } from '@/lib/liveQuizServer';

export const dynamic = 'force-dynamic';
const ACTIONS = ['start', 'close', 'leaderboard', 'next', 'finish', 'remove'] as const;

export async function POST(req: Request, { params }: { params: { code: string } }) {
  const user = await getAuthenticatedUser(req);
  if (!user) return NextResponse.json({ success: false, error: 'Sessão inválida.' }, { status: 401 });
  if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'ORGANIZER'].includes(user.role)) return NextResponse.json({ success: false, error: 'Acesso negado.' }, { status: 403 });
  try {
    const body = await req.json().catch(() => ({}));
    if (!ACTIONS.includes(body?.action)) return NextResponse.json({ success: false, error: 'Comando inválido.' }, { status: 400 });
    const owner = await sessionOwner(params.code);
    if (!(await canManageStandaloneQuiz(user, { creatorId: owner.creatorId }))) {
      return NextResponse.json({ success: false, error: 'Você não conduz esta partida.' }, { status: 403 });
    }
    await controlSession(params.code, body.action, { playerId: body.playerId });
    return NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const { status, body } = liveErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
