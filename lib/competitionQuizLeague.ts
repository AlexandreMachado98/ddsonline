// lib/competitionQuizLeague.ts
// Modo "Pontos corridos — somente questionários" da competição.
//
// Regras:
//  - Só questionários contam (presença em DDS é ignorada).
//  - Cada resposta correta vale `pointsPerCorrect` pontos (campo quizPerformancePoints da competição).
//  - Opcionalmente: pontos fixos por questionário respondido (quizParticipationPoints)
//    e bônus por concluir em até 90 s (quizSpeedPoints). No modo pontos corridos ambos começam em 0.
//  - Vale a PRIMEIRA tentativa de cada colaborador em cada questionário (refazer não melhora a nota).
//
// Critérios de classificação / desempate (nessa ordem):
//  1. Maior pontuação total
//  2. Mais acertos
//  3. Menor tempo total de resposta (quem não tem tempo registrado fica atrás)
//  4. Mais questionários respondidos
//  5. Quem concluiu primeiro (horário do último envio mais cedo)
//  6. Ordem alfabética (apenas para manter a lista estável)

export const COMPETITION_MODES = ['GERAL', 'QUIZ_PONTOS_CORRIDOS'] as const;
export type CompetitionMode = typeof COMPETITION_MODES[number];
export const isQuizLeague = (mode: unknown) => mode === 'QUIZ_PONTOS_CORRIDOS';
export const SPEED_THRESHOLD_SECONDS = 90;

/** Normaliza nome/empresa para identificar o mesmo participante (sem acentos, caixa ou espaços extras). */
export function normalizeIdentityPart(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Chave do participante de questionário em modo evento (sem matrícula): nome + empresa. */
export function eventParticipantKey(name: string, company: string) {
  return 'EV:' + normalizeIdentityPart(name) + '|' + normalizeIdentityPart(company);
}
export const isEventKey = (key: string) => key.startsWith('EV:');

/** Identificador do participante: matrícula, ou nome + empresa quando o questionário está em modo evento. */
export function participantKey(a: { participantRegistration: string | null; participantName: string | null; participantDoc?: string | null; eventMode?: boolean }) {
  const registration = a.participantRegistration?.trim();
  if (registration) return registration;
  if (!a.eventMode) return null; // respostas antigas sem matrícula não entram na competição
  const name = a.participantName?.trim();
  const company = a.participantDoc?.trim();
  return name && company ? eventParticipantKey(name, company) : null;
}

export type LeagueAttempt = {
  id: string;
  quizId: string;
  participantName: string | null;
  participantRegistration: string | null;
  participantDoc?: string | null; // empresa (modo evento) ou função
  eventMode?: boolean;
  submittedAt: Date;
  timeSpentSeconds: number | null;
  answers: { correct: boolean }[];
};

export type LeagueWeights = {
  id: string;
  quizPerformancePoints: number; // pontos por acerto
  quizParticipationPoints: number;
  quizSpeedPoints: number;
};

/** Mantém apenas a primeira tentativa (envio mais antigo) de cada colaborador por questionário. */
export function firstAttempts<T extends LeagueAttempt>(attempts: T[]): T[] {
  const first = new Map<string, T>();
  for (const attempt of attempts) {
    const registration = participantKey(attempt);
    if (!registration) continue;
    const key = registration + ':' + attempt.quizId;
    const previous = first.get(key);
    if (!previous || new Date(attempt.submittedAt).getTime() < new Date(previous.submittedAt).getTime()) first.set(key, attempt);
  }
  return [...first.values()];
}

/** Gera os eventos de pontuação da competição em modo pontos corridos. */
export function buildQuizLeagueEvents(competition: LeagueWeights, attempts: LeagueAttempt[]) {
  return firstAttempts(attempts).flatMap(a => {
    const registration = participantKey(a)!;
    const name = a.participantName?.trim() || 'Colaborador';
    // Em modo evento o campo participantDoc guarda a empresa do participante.
    const company = isEventKey(registration) ? (a.participantDoc?.trim() || null) : null;
    const sourceId = registration + ':' + a.quizId;
    const correctAnswers = a.answers.filter(x => x.correct).length;
    const totalQuestions = a.answers.length;
    const time = typeof a.timeSpentSeconds === 'number' && a.timeSpentSeconds > 0 ? a.timeSpentSeconds : null;
    const submittedAt = new Date(a.submittedAt).toISOString();
    const base = { competitionId: competition.id, sourceId, participantRegistration: registration, participantName: name };
    return [
      {
        ...base, type: 'QUIZ_PARTICIPATION' as const,
        points: competition.quizParticipationPoints,
        details: { quizId: a.quizId, date: submittedAt, correctAnswers, totalQuestions, timeSpentSeconds: time, company, mode: 'QUIZ_PONTOS_CORRIDOS' }
      },
      {
        ...base, type: 'QUIZ_PERFORMANCE' as const,
        points: correctAnswers * competition.quizPerformancePoints,
        details: { quizId: a.quizId, correctAnswers, totalQuestions, pointsPerCorrect: competition.quizPerformancePoints }
      },
      ...(competition.quizSpeedPoints > 0 && time !== null && time <= SPEED_THRESHOLD_SECONDS ? [{
        ...base, type: 'QUIZ_SPEED' as const,
        points: competition.quizSpeedPoints,
        details: { quizId: a.quizId, timeSpentSeconds: time, thresholdSeconds: SPEED_THRESHOLD_SECONDS }
      }] : [])
    ];
  });
}

export type LeagueStats = {
  correctAnswers: number;
  totalQuestions: number;
  totalTimeSeconds: number;
  missingTime: number;
  lastSubmittedAt: string | null;
  company: string | null;
};

export const emptyLeagueStats = (): LeagueStats => ({ correctAnswers: 0, totalQuestions: 0, totalTimeSeconds: 0, missingTime: 0, lastSubmittedAt: null, company: null });

/** Acumula as estatísticas de desempate a partir do evento de participação. */
export function addLeagueStats(stats: LeagueStats, details: any) {
  if (!details || typeof details !== 'object') return stats;
  stats.correctAnswers += Number(details.correctAnswers) || 0;
  stats.totalQuestions += Number(details.totalQuestions) || 0;
  const time = Number(details.timeSpentSeconds);
  if (Number.isFinite(time) && time > 0) stats.totalTimeSeconds += time; else stats.missingTime += 1;
  if (typeof details.company === 'string' && details.company) stats.company = details.company;
  if (typeof details.date === 'string' && (!stats.lastSubmittedAt || details.date > stats.lastSubmittedAt)) stats.lastSubmittedAt = details.date;
  return stats;
}

type Rankable = { name: string; totalPoints: number; quizParticipations: number; league: LeagueStats };

/** Ordena pelo total e aplica os critérios de desempate. Retorna também qual critério separou cada posição. */
export function sortQuizLeague<T extends Rankable>(participants: T[]): (T & { tiebreak: string | null })[] {
  const steps: { label: string; cmp: (a: T, b: T) => number }[] = [
    { label: 'pontos', cmp: (a, b) => b.totalPoints - a.totalPoints },
    { label: 'acertos', cmp: (a, b) => b.league.correctAnswers - a.league.correctAnswers },
    { label: 'tempo', cmp: (a, b) => a.league.missingTime - b.league.missingTime || a.league.totalTimeSeconds - b.league.totalTimeSeconds },
    { label: 'questionários', cmp: (a, b) => b.quizParticipations - a.quizParticipations },
    { label: 'envio', cmp: (a, b) => (a.league.lastSubmittedAt || '9999').localeCompare(b.league.lastSubmittedAt || '9999') }
  ];
  const sorted = [...participants].sort((a, b) => {
    for (const s of steps) { const r = s.cmp(a, b); if (r !== 0) return r; }
    return a.name.localeCompare(b.name, 'pt-BR');
  });
  // Indica, para quem empatou em pontos com o colocado logo abaixo/acima, qual critério decidiu.
  return sorted.map((p, i) => {
    const neighbor = sorted[i - 1] && sorted[i - 1].totalPoints === p.totalPoints ? sorted[i - 1]
      : sorted[i + 1] && sorted[i + 1].totalPoints === p.totalPoints ? sorted[i + 1] : null;
    let tiebreak: string | null = null;
    if (neighbor) {
      const decisive = steps.slice(1).find(s => s.cmp(p, neighbor) !== 0);
      tiebreak = decisive ? decisive.label : 'empate total';
    }
    return { ...p, tiebreak };
  });
}

// ---------------------------------------------------------------------------
// Placar de um evento (um questionário em modo evento), calculado na hora sem gravar nada.

export const EVENT_POINTS_PER_CORRECT = 10;

export type EventStanding = {
  key: string;
  name: string;
  company: string | null;
  totalPoints: number;
  quizParticipations: number;
  league: LeagueStats;
  tiebreak: string | null;
  submittedAt: string | null;
};

export function buildEventLeaderboard(attempts: LeagueAttempt[], pointsPerCorrect = EVENT_POINTS_PER_CORRECT): EventStanding[] {
  const weights = { id: 'event', quizPerformancePoints: pointsPerCorrect, quizParticipationPoints: 0, quizSpeedPoints: 0 };
  const people = new Map<string, Omit<EventStanding, 'tiebreak'>>();
  for (const e of buildQuizLeagueEvents(weights, attempts)) {
    const p = people.get(e.participantRegistration) || {
      key: e.participantRegistration, name: e.participantName, company: null,
      totalPoints: 0, quizParticipations: 0, league: emptyLeagueStats(), submittedAt: null
    };
    p.totalPoints += e.points;
    if (e.type === 'QUIZ_PARTICIPATION') {
      p.quizParticipations += 1;
      addLeagueStats(p.league, e.details);
      p.company = p.league.company;
      p.submittedAt = p.league.lastSubmittedAt;
    }
    people.set(e.participantRegistration, p);
  }
  return sortQuizLeague([...people.values()]);
}
