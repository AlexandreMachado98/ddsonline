// app/api/eventos/route.ts
// Modo Evento: competição ao vivo de um questionário respondido pelo público com nome + empresa.
//  - GET              lista os eventos (questionários em modo evento) visíveis ao usuário
//  - GET ?id=...      dados do evento + placar calculado na hora (para o telão)
//  - POST             cria o evento a partir das perguntas do CSV { title, questions, mode?: 'SELF' | 'LIVE', questionSeconds? }
//                     mode LIVE = partida conduzida pelo apresentador (Modo Ao Vivo), devolve o código da sala
//  - PATCH            { id, action: 'finish' | 'reopen' } encerra (revela o vencedor) ou reabre
//  - DELETE           { id } exclui um evento encerrado (perguntas e respostas juntas)

import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getAuthenticatedUser } from '@/lib/auth';
import { canManageStandaloneQuiz, standaloneQuizVisibility } from '@/lib/quizAccess';
import { ensureQuizEventModeColumn, isQuizInEventMode, setQuizEventMode } from '@/lib/quizEventMode';
import { EVENT_POINTS_PER_CORRECT, buildEventLeaderboard } from '@/lib/competitionQuizLeague';
import { DEFAULT_QUESTION_SECONDS, QUESTION_SECONDS_OPTIONS, liveQuestionProblem } from '@/lib/liveQuiz';
import { LiveError, createLiveSession, liveSessionsFor } from '@/lib/liveQuizServer';

export const dynamic = 'force-dynamic';
const json = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });
const MANAGERS = ['SUPER_ADMIN', 'COMPANY_ADMIN', 'ORGANIZER'];

async function loadEvent(user: any, id: unknown) {
  if (typeof id !== 'string' || !id) return { error: json('Evento não informado.', 400) };
  const quiz = await prisma.quiz.findUnique({
    where: { id },
    select: { id: true, title: true, status: true, shareToken: true, creatorId: true, meetingId: true, createdAt: true, publishedAt: true, closedAt: true, _count: { select: { questions: true } } }
  });
  if (!quiz || quiz.meetingId) return { error: json('Evento não encontrado.', 404) };
  if (!(await canManageStandaloneQuiz(user, quiz))) return { error: json('Acesso negado a este evento.', 403) };
  if (!(await isQuizInEventMode(quiz.id))) return { error: json('Este questionário não está em modo evento.', 404) };
  return { quiz };
}

export async function GET(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) return json('Sessão inválida.', 401);
  const id = new URL(req.url).searchParams.get('id');

  try {
    if (!id) {
      if (!(await ensureQuizEventModeColumn())) return NextResponse.json({ success: true, events: [] });
      const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(`SELECT "id" FROM "Quiz" WHERE "eventMode" = true AND "meetingId" IS NULL`);
      const visibility = user.role === 'SUPER_ADMIN' ? {} : { OR: standaloneQuizVisibility(user).filter((c: any) => !c.isTemplate) };
      const quizzes = rows.length ? await prisma.quiz.findMany({
        where: { id: { in: rows.map(r => r.id) }, ...visibility },
        orderBy: { createdAt: 'desc' },
        select: { id: true, title: true, status: true, shareToken: true, createdAt: true, _count: { select: { questions: true, attempts: true } } }
      }) : [];
      const live = await liveSessionsFor(quizzes.map(q => q.id));
      const events = quizzes.map(q => ({ ...q, live: live.get(q.id) || null }));
      return NextResponse.json({ success: true, events }, { headers: { 'Cache-Control': 'no-store' } });
    }

    const { quiz, error } = await loadEvent(user, id);
    if (error) return error;
    const attempts = await prisma.quizAttempt.findMany({
      where: { quizId: quiz!.id },
      orderBy: { submittedAt: 'asc' },
      select: {
        id: true, quizId: true, participantName: true, participantRegistration: true, participantDoc: true,
        submittedAt: true, timeSpentSeconds: true, answers: { select: { correct: true } }
      }
    });
    const leaderboard = buildEventLeaderboard(attempts.map(a => ({ ...a, eventMode: true })));
    return NextResponse.json({
      success: true,
      event: {
        id: quiz!.id, title: quiz!.title, status: quiz!.status, shareToken: quiz!.shareToken,
        questionCount: quiz!._count.questions, createdAt: quiz!.createdAt, closedAt: quiz!.closedAt,
        pointsPerCorrect: EVENT_POINTS_PER_CORRECT
      },
      leaderboard,
      serverTime: new Date().toISOString()
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('Erro ao carregar evento:', err);
    return json('Não foi possível carregar o evento.', 500);
  }
}

export async function POST(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) return json('Sessão inválida.', 401);
  if (!MANAGERS.includes(user.role)) return json('Acesso negado.', 403);
  let body: any;
  try { body = await req.json(); } catch { return json('JSON inválido.', 400); }

  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const questions = Array.isArray(body?.questions) ? body.questions : [];
  if (!title || title.length > 150) return json('Informe o nome do evento (até 150 caracteres).', 400);
  if (!questions.length || questions.length > 100) return json('Envie de 1 a 100 perguntas.', 400);
  const invalid = questions.some((q: any) =>
    typeof q?.text !== 'string' || !q.text.trim() || q.text.length > 1000 ||
    !['SINGLE_CHOICE', 'MULTIPLE_CHOICE'].includes(q.type) ||
    !Array.isArray(q.options) || q.options.length < 2 || q.options.length > 12 ||
    q.options.some((o: any) => typeof o?.text !== 'string' || !o.text.trim() || o.text.length > 500 || typeof o.correct !== 'boolean') ||
    !q.options.some((o: any) => o.correct) ||
    (q.type === 'SINGLE_CHOICE' && q.options.filter((o: any) => o.correct).length !== 1)
  );
  if (invalid) return json('Há perguntas inválidas no arquivo. Revise o gabarito e as alternativas.', 400);
  const live = body?.mode === 'LIVE';
  const questionSeconds = live ? Number(body?.questionSeconds ?? DEFAULT_QUESTION_SECONDS) : 0;
  if (live) {
    if (!(QUESTION_SECONDS_OPTIONS as readonly number[]).includes(questionSeconds)) return json('Tempo por pergunta inválido.', 400);
    const problem = questions.map((q: any, i: number) => liveQuestionProblem(q, i)).find(Boolean);
    if (problem) return json(problem, 400);
  }
  if (!(await ensureQuizEventModeColumn())) return json('Não foi possível preparar o banco para o modo evento.', 500);

  try {
    const now = new Date();
    const quiz = await prisma.quiz.create({
      data: {
        // No ao vivo o questionário não fica aberto pelo link comum: só se responde pela sala do apresentador.
        creatorId: user.id, title, status: live ? 'DRAFT' : 'PUBLISHED', publishedAt: live ? null : now, showRanking: false,
        questions: {
          create: questions.map((q: any, position: number) => ({
            text: q.text.trim(), type: q.type, weight: 1, position,
            explanation: typeof q.explanation === 'string' && q.explanation.trim() ? q.explanation.trim().slice(0, 1000) : null,
            options: { create: q.options.map((o: any, index: number) => ({ text: o.text.trim(), isCorrect: o.correct, position: index })) }
          }))
        }
      },
      select: { id: true, shareToken: true }
    });
    await setQuizEventMode(quiz.id, true);
    if (live) {
      try {
        const session = await createLiveSession(quiz.id, user.id, questionSeconds);
        return NextResponse.json({ success: true, event: { ...quiz, liveCode: session.code } }, { status: 201 });
      } catch (err) {
        await prisma.quiz.delete({ where: { id: quiz.id } }).catch(() => undefined);
        throw err;
      }
    }
    return NextResponse.json({ success: true, event: quiz }, { status: 201 });
  } catch (err) {
    if (err instanceof LiveError) return json(err.message, err.status);
    console.error('Erro ao criar evento:', err);
    return json('Não foi possível criar o evento.', 500);
  }
}

export async function PATCH(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) return json('Sessão inválida.', 401);
  let body: any;
  try { body = await req.json(); } catch { return json('JSON inválido.', 400); }
  const { quiz, error } = await loadEvent(user, body?.id);
  if (error) return error;
  if (!['finish', 'reopen'].includes(body.action)) return json('Ação inválida.', 400);
  const finishing = body.action === 'finish';
  await prisma.quiz.update({
    where: { id: quiz!.id },
    data: finishing ? { status: 'CLOSED', closedAt: new Date() } : { status: 'PUBLISHED', closedAt: null }
  });
  return NextResponse.json({ success: true, status: finishing ? 'CLOSED' : 'PUBLISHED' });
}

export async function DELETE(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) return json('Sessão inválida.', 401);
  let body: any;
  try { body = await req.json(); } catch { return json('JSON inválido.', 400); }
  const { quiz, error } = await loadEvent(user, body?.id);
  if (error) return error;
  // Só eventos encerrados podem ser excluídos (evita apagar um evento ao vivo por engano).
  if (quiz!.status !== 'CLOSED') return json('Encerre o evento antes de excluí-lo.', 400);
  try {
    await prisma.quiz.delete({ where: { id: quiz!.id } }); // remove também perguntas e respostas (cascade)
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Erro ao excluir evento:', err);
    return json('Não foi possível excluir o evento.', 500);
  }
}
