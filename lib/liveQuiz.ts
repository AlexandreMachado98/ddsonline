// lib/liveQuiz.ts
// Regras do Modo Ao Vivo (sem acesso ao banco — testadas em tests/liveQuiz.test.mjs).
//
// Fases:  LOBBY → COUNTDOWN → QUESTION → REVEAL → LEADERBOARD → COUNTDOWN → … → FINISHED
//  - LOBBY        sala de espera (QR Code e código); o apresentador clica em Começar
//  - COUNTDOWN    3, 2, 1 antes de cada pergunta (automático)
//  - QUESTION     pergunta aberta com cronômetro; fecha sozinha no fim do tempo ou quando todos respondem
//  - REVEAL       mostra a alternativa certa e quantos escolheram cada uma
//  - LEADERBOARD  placar parcial; o apresentador segue para a próxima pergunta
//  - FINISHED     pódio final
//
// O tempo é sempre o do servidor: a pergunta guarda quando abriu (phaseStartedAt) e quando fecha (phaseEndsAt).

export type LivePhase = 'LOBBY' | 'COUNTDOWN' | 'QUESTION' | 'REVEAL' | 'LEADERBOARD' | 'FINISHED';
export type LiveAction = 'start' | 'close' | 'leaderboard' | 'next' | 'finish';

export const COUNTDOWN_MS = 4000;          // "Pergunta 1 · 3, 2, 1"
export const ANSWER_GRACE_MS = 1500;       // tolerância de rede (4G/Wi-Fi de evento) após o fim do cronômetro
export const MAX_POINTS = 1000;
export const MIN_POINTS = 500;
export const QUESTION_SECONDS_OPTIONS = [10, 20, 30, 60] as const;
export const DEFAULT_QUESTION_SECONDS = 20;
export const MAX_LIVE_OPTIONS = 6;

export type LiveSessionState = {
  phase: LivePhase;
  questionIndex: number;
  phaseStartedAt: Date;
  phaseEndsAt: Date | null;
  questionSeconds: number;
  version: number;
};

export type PhasePatch = {
  phase: LivePhase;
  questionIndex: number;
  phaseStartedAt: Date;
  phaseEndsAt: Date | null;
  finishedAt?: Date;
};

/** Pontos de uma resposta correta: 1000 na hora, 500 no último segundo. Errada = 0. */
export function pointsFor(correct: boolean, elapsedMs: number, questionSeconds: number) {
  if (!correct) return 0;
  const total = Math.max(1, questionSeconds) * 1000;
  const ratio = Math.min(1, Math.max(0, elapsedMs / total));
  return Math.max(MIN_POINTS, Math.min(MAX_POINTS, Math.round(MAX_POINTS * (1 - ratio / 2))));
}

const questionPatch = (index: number, now: Date, seconds: number): PhasePatch => ({
  phase: 'QUESTION', questionIndex: index, phaseStartedAt: now, phaseEndsAt: new Date(now.getTime() + seconds * 1000)
});

const countdownPatch = (index: number, now: Date): PhasePatch => ({
  phase: 'COUNTDOWN', questionIndex: index, phaseStartedAt: now, phaseEndsAt: new Date(now.getTime() + COUNTDOWN_MS)
});

/**
 * Transição automática (sem clique): contagem terminou → abre a pergunta;
 * pergunta terminou (tempo + tolerância) ou todos responderam → mostra o gabarito.
 * Retorna null quando nada muda.
 */
export function autoTransition(s: LiveSessionState, now: Date, answered: number, players: number): PhasePatch | null {
  const due = s.phaseEndsAt && now.getTime() >= s.phaseEndsAt.getTime();
  if (s.phase === 'COUNTDOWN' && due) return questionPatch(s.questionIndex, s.phaseEndsAt!, s.questionSeconds);
  if (s.phase === 'QUESTION') {
    const timeUp = s.phaseEndsAt && now.getTime() >= s.phaseEndsAt.getTime() + ANSWER_GRACE_MS;
    const everyone = players > 0 && answered >= players;
    if (timeUp || everyone) return { phase: 'REVEAL', questionIndex: s.questionIndex, phaseStartedAt: now, phaseEndsAt: null };
  }
  return null;
}

/** Comando do apresentador. Retorna o novo estado ou uma mensagem de erro. */
export function controlTransition(s: LiveSessionState, action: LiveAction, totalQuestions: number, now: Date): PhasePatch | { error: string } {
  const last = s.questionIndex >= totalQuestions - 1;
  switch (action) {
    case 'start':
      if (s.phase !== 'LOBBY') return { error: 'A partida já começou.' };
      if (totalQuestions < 1) return { error: 'O evento não tem perguntas.' };
      return countdownPatch(0, now);
    case 'close':
      if (s.phase !== 'QUESTION') return { error: 'Não há pergunta aberta.' };
      return { phase: 'REVEAL', questionIndex: s.questionIndex, phaseStartedAt: now, phaseEndsAt: null };
    case 'leaderboard':
      if (s.phase !== 'REVEAL') return { error: 'Mostre o gabarito antes do placar.' };
      return { phase: 'LEADERBOARD', questionIndex: s.questionIndex, phaseStartedAt: now, phaseEndsAt: null };
    case 'next':
      if (s.phase !== 'REVEAL' && s.phase !== 'LEADERBOARD') return { error: 'Aguarde o fim da pergunta atual.' };
      if (last) return { phase: 'FINISHED', questionIndex: s.questionIndex, phaseStartedAt: now, phaseEndsAt: null, finishedAt: now };
      return countdownPatch(s.questionIndex + 1, now);
    case 'finish':
      if (s.phase === 'FINISHED') return { error: 'A partida já terminou.' };
      return { phase: 'FINISHED', questionIndex: s.questionIndex, phaseStartedAt: now, phaseEndsAt: null, finishedAt: now };
    default:
      return { error: 'Comando inválido.' };
  }
}

/**
 * Estado "efetivo" num instante: se a contagem já terminou, a pergunta está aberta mesmo que ninguém
 * tenha gravado a transição ainda. Os celulares fazem a mesma conta, então todos abrem a pergunta juntos
 * no fim da contagem, sem esperar a próxima consulta.
 */
export function effectiveState(s: LiveSessionState, now: Date): LiveSessionState {
  if (s.phase === 'COUNTDOWN' && s.phaseEndsAt && now.getTime() >= s.phaseEndsAt.getTime()) {
    const p = questionPatch(s.questionIndex, s.phaseEndsAt, s.questionSeconds);
    return { ...s, phase: p.phase, phaseStartedAt: p.phaseStartedAt, phaseEndsAt: p.phaseEndsAt };
  }
  return s;
}

/** Uma resposta só vale na pergunta aberta, dentro do tempo (com tolerância). */
export function answerWindow(raw: LiveSessionState, questionIndex: number, now: Date): { ok: true; elapsedMs: number } | { ok: false; error: string } {
  const s = effectiveState(raw, now);
  if (s.phase !== 'QUESTION' || s.questionIndex !== questionIndex) return { ok: false, error: 'Esta pergunta já foi encerrada.' };
  if (s.phaseEndsAt && now.getTime() > s.phaseEndsAt.getTime() + ANSWER_GRACE_MS) return { ok: false, error: 'O tempo acabou.' };
  const elapsedMs = Math.max(0, now.getTime() - s.phaseStartedAt.getTime());
  return { ok: true, elapsedMs };
}

export type RankablePlayer = { id: string; name: string; score: number; correctCount: number; correctTimeMs: number; joinedAt: Date | string };

/** Placar: mais pontos → mais acertos → menor tempo somado dos acertos → quem entrou primeiro. */
export function rankPlayers<T extends RankablePlayer>(players: T[]): (T & { rank: number })[] {
  return [...players]
    .sort((a, b) => b.score - a.score || b.correctCount - a.correctCount || a.correctTimeMs - b.correctTimeMs ||
      new Date(a.joinedAt).getTime() - new Date(b.joinedAt).getTime() || a.name.localeCompare(b.name, 'pt-BR'))
    .map((p, i) => ({ ...p, rank: i + 1 }));
}

/** Código de 6 dígitos (sem zero à esquerda, para não confundir). */
export function randomLiveCode(random: () => number = Math.random) {
  return String(100000 + Math.floor(random() * 900000));
}

/** Perguntas aceitas no ao vivo: uma única alternativa correta e de 2 a 6 alternativas. */
export function liveQuestionProblem(q: { options: { correct: boolean }[] }, index: number): string | null {
  if (q.options.length < 2 || q.options.length > MAX_LIVE_OPTIONS) return `Pergunta ${index + 1}: no modo ao vivo use de 2 a ${MAX_LIVE_OPTIONS} alternativas.`;
  if (q.options.filter(o => o.correct).length !== 1) return `Pergunta ${index + 1}: no modo ao vivo cada pergunta precisa de exatamente uma resposta correta.`;
  return null;
}
