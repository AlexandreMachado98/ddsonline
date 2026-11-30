// lib/liveQuizServer.ts
// Acesso ao banco do Modo Ao Vivo: estado da sala, entrada, respostas, comandos e placar.
// As regras (fases, pontos, desempate) ficam em lib/liveQuiz.ts.

import { randomUUID } from 'node:crypto';
import prisma from '@/lib/prisma';
import { ensureLiveQuizTables } from '@/lib/liveQuizSchema';
import { eventParticipantKey } from '@/lib/competitionQuizLeague';
import {
  answerWindow, autoTransition, controlTransition, effectiveState, pointsFor, rankPlayers, randomLiveCode,
  type LiveAction, type LivePhase, type LiveSessionState, type PhasePatch
} from '@/lib/liveQuiz';

export const MAX_LIVE_PLAYERS = 500;
const LEADERBOARD_SIZE = 10;

export class LiveError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

const sessionInclude = {
  quiz: {
    select: {
      id: true, title: true, creatorId: true,
      questions: {
        orderBy: { position: 'asc' as const },
        select: { id: true, text: true, explanation: true, options: { orderBy: { position: 'asc' as const }, select: { id: true, text: true, isCorrect: true } } }
      }
    }
  }
};

async function loadSession(code: string) {
  if (!/^\d{6}$/.test(code)) throw new LiveError('Código inválido.', 404);
  if (!(await ensureLiveQuizTables())) throw new LiveError('Modo ao vivo indisponível no momento.', 503);
  const session = await prisma.liveSession.findUnique({ where: { code }, include: sessionInclude });
  if (!session) throw new LiveError('Sala não encontrada. Confira o código.', 404);
  return session;
}
type LoadedSession = Awaited<ReturnType<typeof loadSession>>;

const toState = (s: LoadedSession): LiveSessionState => ({
  phase: s.phase as LivePhase, questionIndex: s.questionIndex, phaseStartedAt: s.phaseStartedAt,
  phaseEndsAt: s.phaseEndsAt, questionSeconds: s.questionSeconds, version: s.version
});

/** Grava a nova fase só se ninguém mudou a sala antes (versão). Retorna true se gravou. */
async function applyPatch(s: LoadedSession, patch: PhasePatch) {
  const { count } = await prisma.liveSession.updateMany({
    where: { id: s.id, version: s.version },
    data: {
      phase: patch.phase, questionIndex: patch.questionIndex, phaseStartedAt: patch.phaseStartedAt,
      phaseEndsAt: patch.phaseEndsAt, ...(patch.finishedAt ? { finishedAt: patch.finishedAt } : {}),
      version: { increment: 1 }
    }
  });
  return count === 1;
}

const activePlayers = (sessionId: string) => ({ sessionId, removed: false });

async function countsFor(s: LoadedSession) {
  const question = s.quiz.questions.at(s.questionIndex);
  const [players, answered] = await Promise.all([
    prisma.livePlayer.count({ where: activePlayers(s.id) }),
    question ? prisma.liveAnswer.count({ where: { sessionId: s.id, questionId: question.id, player: { removed: false } } }) : Promise.resolve(0)
  ]);
  return { players, answered };
}

/** Carrega a sala aplicando a transição automática pendente (contagem → pergunta → gabarito). */
async function loadSynced(code: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const session = await loadSession(code);
    const { players, answered } = await countsFor(session);
    const patch = autoTransition(toState(session), new Date(), answered, players);
    if (!patch) return { session, players, answered };
    await applyPatch(session, patch); // se outro pedido já aplicou, apenas relê
  }
  const session = await loadSession(code);
  return { session, ...(await countsFor(session)) };
}

async function leaderboard(sessionId: string, limit = LEADERBOARD_SIZE) {
  const players = await prisma.livePlayer.findMany({
    where: activePlayers(sessionId),
    orderBy: [{ score: 'desc' }, { correctCount: 'desc' }, { correctTimeMs: 'asc' }, { joinedAt: 'asc' }],
    take: limit,
    select: { id: true, name: true, company: true, score: true, correctCount: true, correctTimeMs: true, joinedAt: true }
  });
  return rankPlayers(players).map(p => ({ id: p.id, rank: p.rank, name: p.name, company: p.company, score: p.score, correctCount: p.correctCount, correctTimeMs: p.correctTimeMs }));
}

/** Estado público da sala (sem gabarito enquanto a pergunta está aberta). */
export async function getPublicState(code: string) {
  const { session: s, players, answered } = await loadSynced(code);
  const phase = s.phase as LivePhase;
  const total = s.quiz.questions.length;
  const question = s.quiz.questions.at(s.questionIndex);
  // A pergunta já vai junto na contagem (sem gabarito), para o celular abri-la sozinho no fim da contagem.
  const showQuestion = question && ['COUNTDOWN', 'QUESTION', 'REVEAL', 'LEADERBOARD'].includes(phase);
  const showAnswer = question && (phase === 'REVEAL' || phase === 'LEADERBOARD');

  let reveal: null | { correctOptionId: string | null; counts: Record<string, number>; explanation: string | null } = null;
  if (showAnswer) {
    const grouped = await prisma.liveAnswer.groupBy({
      by: ['optionId'], where: { sessionId: s.id, questionId: question!.id, player: { removed: false } }, _count: { _all: true }
    });
    reveal = {
      correctOptionId: question!.options.find(o => o.isCorrect)?.id || null,
      counts: Object.fromEntries(grouped.map(g => [g.optionId, g._count._all])),
      explanation: question!.explanation || null
    };
  }

  const lobby = phase === 'LOBBY'
    ? await prisma.livePlayer.findMany({ where: activePlayers(s.id), orderBy: { joinedAt: 'desc' }, take: 80, select: { id: true, name: true, company: true } })
    : null;
  const board = phase === 'LEADERBOARD' || phase === 'FINISHED' ? await leaderboard(s.id) : null;

  return {
    code: s.code, title: s.quiz.title, version: s.version, phase, questionIndex: s.questionIndex, totalQuestions: total,
    questionSeconds: s.questionSeconds, phaseStartedAt: s.phaseStartedAt, phaseEndsAt: s.phaseEndsAt,
    serverTime: new Date().toISOString(), playerCount: players, answeredCount: phase === 'QUESTION' || showAnswer ? answered : 0,
    question: showQuestion ? { id: question!.id, text: question!.text, options: question!.options.map(o => ({ id: o.id, text: o.text })) } : null,
    reveal, lobby, leaderboard: board
  };
}
export type PublicLiveState = Awaited<ReturnType<typeof getPublicState>>;

const cleanText = (v: unknown) => typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, 160) : '';

/** Entrada do participante (ou reconexão com o mesmo nome + empresa). */
export async function joinSession(code: string, rawName: unknown, rawCompany: unknown) {
  const s = await loadSession(code);
  if (s.phase === 'FINISHED') throw new LiveError('Esta partida já terminou.', 409);
  const name = cleanText(rawName), company = cleanText(rawCompany);
  if (name.split(' ').length < 2) throw new LiveError('Informe seu nome completo (nome e sobrenome).');
  if (!company) throw new LiveError('Informe a empresa em que você trabalha.');
  const playerKey = eventParticipantKey(name, company);
  const existing = await prisma.livePlayer.findUnique({ where: { sessionId_playerKey: { sessionId: s.id, playerKey } } });
  if (existing) {
    if (existing.removed) throw new LiveError('Você foi removido desta partida pelo apresentador.', 403);
    return { playerId: existing.id, secret: existing.secret, name: existing.name, rejoined: true };
  }
  if ((await prisma.livePlayer.count({ where: { sessionId: s.id } })) >= MAX_LIVE_PLAYERS) throw new LiveError('A sala está lotada.', 409);
  try {
    const player = await prisma.livePlayer.create({ data: { sessionId: s.id, name, company, playerKey, secret: randomUUID() } });
    return { playerId: player.id, secret: player.secret, name: player.name, rejoined: false };
  } catch (error: any) {
    if (error?.code === 'P2002') { // entrou ao mesmo tempo em outro aparelho
      const again = await prisma.livePlayer.findUnique({ where: { sessionId_playerKey: { sessionId: s.id, playerKey } } });
      if (again) return { playerId: again.id, secret: again.secret, name: again.name, rejoined: true };
    }
    throw error;
  }
}

async function playerBySecret(sessionId: string, secret: unknown) {
  if (typeof secret !== 'string' || secret.length < 20) throw new LiveError('Entre na sala novamente.', 401);
  const player = await prisma.livePlayer.findFirst({ where: { sessionId, secret } });
  if (!player) throw new LiveError('Entre na sala novamente.', 401);
  if (player.removed) throw new LiveError('Você foi removido desta partida pelo apresentador.', 403);
  return player;
}

/** Registra a resposta. O tempo é medido pelo servidor a partir da abertura da pergunta. */
export async function submitAnswer(code: string, secret: unknown, questionId: unknown, optionId: unknown) {
  const now = new Date();
  const s = await loadSession(code);
  const player = await playerBySecret(s.id, secret);
  const question = s.quiz.questions.at(s.questionIndex);
  if (!question || question.id !== questionId) throw new LiveError('Esta pergunta já foi encerrada.', 409);
  const win = answerWindow(toState(s), s.questionIndex, now);
  if (!win.ok) throw new LiveError(win.error, 409);
  const option = question.options.find(o => o.id === optionId);
  if (!option) throw new LiveError('Alternativa inválida.');
  const correct = option.isCorrect;
  const points = pointsFor(correct, win.elapsedMs, s.questionSeconds);
  try {
    await prisma.$transaction([
      prisma.liveAnswer.create({
        data: { sessionId: s.id, playerId: player.id, questionId: question.id, questionIndex: s.questionIndex, optionId: option.id, correct, elapsedMs: win.elapsedMs, points }
      }),
      prisma.livePlayer.update({
        where: { id: player.id },
        data: correct
          ? { score: { increment: points }, correctCount: { increment: 1 }, correctTimeMs: { increment: win.elapsedMs }, streak: { increment: 1 } }
          : { streak: 0 }
      })
    ]);
  } catch (error: any) {
    if (error?.code === 'P2002') throw new LiveError('Você já respondeu esta pergunta.', 409);
    throw error;
  }
  return { accepted: true, elapsedMs: win.elapsedMs };
}

/** Situação do participante: pontos, posição, resultado da pergunta atual e quem está logo à frente. */
export async function playerStatus(code: string, secret: unknown) {
  const s = await loadSession(code);
  const me = await playerBySecret(s.id, secret);
  const all = await prisma.livePlayer.findMany({
    where: activePlayers(s.id), select: { id: true, name: true, score: true, correctCount: true, correctTimeMs: true, joinedAt: true }
  });
  const ranked = rankPlayers(all);
  const mine = ranked.find(p => p.id === me.id)!;
  const ahead = mine.rank > 1 ? ranked.at(mine.rank - 2) : undefined;
  const question = s.quiz.questions.at(s.questionIndex);
  const answer = question ? await prisma.liveAnswer.findUnique({ where: { playerId_questionId: { playerId: me.id, questionId: question.id } } }) : null;
  const revealed = ['REVEAL', 'LEADERBOARD', 'FINISHED'].includes(s.phase);
  return {
    name: me.name, company: me.company, score: me.score, correctCount: me.correctCount, streak: me.streak,
    rank: mine.rank, players: ranked.length, totalQuestions: s.quiz.questions.length,
    ahead: ahead ? { name: ahead.name, gap: ahead.score - me.score } : null,
    currentQuestionId: question?.id || null,
    answered: Boolean(answer),
    // O resultado só aparece depois que a pergunta fecha.
    lastAnswer: answer && revealed ? { correct: answer.correct, points: answer.points, elapsedMs: answer.elapsedMs } : null
  };
}

/** Comandos do apresentador (o chamador já verificou a permissão). */
export async function controlSession(code: string, action: LiveAction | 'remove', extra: { playerId?: unknown } = {}) {
  const s = await loadSession(code);
  if (action === 'remove') {
    if (typeof extra.playerId !== 'string') throw new LiveError('Participante não informado.');
    await prisma.livePlayer.updateMany({ where: { id: extra.playerId, sessionId: s.id }, data: { removed: true } });
    return;
  }
  const now = new Date();
  // "Encerrar pergunta" logo após a contagem vale mesmo que a abertura ainda não tenha sido gravada.
  const patch = controlTransition(effectiveState(toState(s), now), action, s.quiz.questions.length, now);
  if ('error' in patch) throw new LiveError(patch.error, 409);
  if (!(await applyPatch(s, patch))) throw new LiveError('A sala mudou ao mesmo tempo. Tente de novo.', 409);
  // Partida terminada: o evento passa a constar como encerrado (e pode ser excluído).
  if (patch.phase === 'FINISHED') await prisma.quiz.update({ where: { id: s.quiz.id }, data: { status: 'CLOSED', closedAt: patch.finishedAt || new Date() } });
}

/** Dados da sala para conferir permissão do apresentador. */
export async function sessionOwner(code: string) {
  const s = await loadSession(code);
  return { quizId: s.quiz.id, creatorId: s.quiz.creatorId };
}

/** Cria a sala de uma partida ao vivo para um questionário já criado. */
export async function createLiveSession(quizId: string, createdById: string, questionSeconds: number) {
  if (!(await ensureLiveQuizTables())) throw new LiveError('Não foi possível preparar o banco para o modo ao vivo.', 500);
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      return await prisma.liveSession.create({ data: { quizId, createdById, questionSeconds, code: randomLiveCode() }, select: { id: true, code: true } });
    } catch (error: any) {
      if (error?.code !== 'P2002') throw error; // código repetido: sorteia outro
    }
  }
  throw new LiveError('Não foi possível gerar o código da sala.', 500);
}

/** Última sala de cada questionário (para a lista de eventos). Nunca lança erro. */
export async function liveSessionsFor(quizIds: string[]) {
  if (!quizIds.length || !(await ensureLiveQuizTables())) return new Map<string, { code: string; phase: string; players: number }>();
  try {
    const sessions = await prisma.liveSession.findMany({
      where: { quizId: { in: quizIds } }, orderBy: { createdAt: 'desc' },
      select: { quizId: true, code: true, phase: true, _count: { select: { players: true } } }
    });
    const map = new Map<string, { code: string; phase: string; players: number }>();
    for (const s of sessions) if (!map.has(s.quizId)) map.set(s.quizId, { code: s.code, phase: s.phase, players: s._count.players });
    return map;
  } catch (error) {
    console.error('Falha ao listar salas ao vivo:', error);
    return new Map();
  }
}

export function liveErrorResponse(error: unknown) {
  if (error instanceof LiveError) return { status: error.status, body: { success: false, error: error.message } };
  console.error('Erro no modo ao vivo:', error);
  return { status: 500, body: { success: false, error: 'Falha no modo ao vivo. Tente novamente.' } };
}
