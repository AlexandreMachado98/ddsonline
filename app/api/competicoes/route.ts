import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getAuthenticatedUser } from '@/lib/auth';
import { ensureCompetitionBonusTables } from '@/lib/competitionBonusSchema';
import { quizzesInEventMode } from '@/lib/quizEventMode';
import { COMPETITION_MODES, addLeagueStats, buildQuizLeagueEvents, emptyLeagueStats, isQuizLeague, sortQuizLeague } from '@/lib/competitionQuizLeague';

export const dynamic = 'force-dynamic';

const json = (error: string, status: number) =>
  NextResponse.json({ success: false, error }, { status });

function canManage(user: any, competition: any) {
  return user.role === 'SUPER_ADMIN' ||
    competition.organizerId === user.id ||
    (user.role === 'COMPANY_ADMIN' && user.companyId === competition.companyId);
}

async function refreshCompetitionEvents(competition: any) {
  const start = new Date(competition.startDate);
  const end = new Date(competition.endDate);
  end.setHours(23, 59, 59, 999);

  if (isQuizLeague(competition.mode)) {
    // Pontos corridos: somente questionários, pontos por acerto, primeira tentativa de cada colaborador.
    // Inclui respostas sem matrícula: as de questionários em modo evento são identificadas por nome + empresa.
    const leagueAttempts = await prisma.quizAttempt.findMany({
      where: {
        submittedAt: { gte: start, lte: end },
        OR: [
          { quiz: { meeting: { companyId: competition.companyId } } },
          { quiz: { creator: { companyId: competition.companyId } } }
        ]
      },
      select: {
        id: true, quizId: true, participantName: true, participantRegistration: true, participantDoc: true,
        submittedAt: true, timeSpentSeconds: true, answers: { select: { correct: true } }
      }
    });
    const eventQuizIds = await quizzesInEventMode([...new Set(leagueAttempts.map((a: any) => a.quizId as string))]);
    const leagueEvents = buildQuizLeagueEvents(competition, leagueAttempts.map((a: any) => ({ ...a, eventMode: eventQuizIds.has(a.quizId) })));
    await prisma.$transaction([
      prisma.competitionEvent.deleteMany({ where: { competitionId: competition.id } }),
      ...(leagueEvents.length ? [prisma.competitionEvent.createMany({ data: leagueEvents, skipDuplicates: true })] : [])
    ]);
    return;
  }

  const attendances = await prisma.attendance.findMany({
    where: {
      createdAt: { gte: start, lte: end },
      registration: { not: null, notIn: [''] },
      meeting: { companyId: competition.companyId, classification: 'DDS' }
    },
    select: { id: true, name: true, registration: true, createdAt: true }
  });

  const attempts = await prisma.quizAttempt.findMany({
    where: {
      submittedAt: { gte: start, lte: end },
      participantRegistration: { not: null, notIn: [''] },
      OR: [
        { quiz: { meeting: { companyId: competition.companyId } } },
        { quiz: { creator: { companyId: competition.companyId } } }
      ]
    },
    select: {
      id: true, quizId: true, participantName: true, participantRegistration: true,
      score: true, earnedPoints: true, possiblePoints: true, submittedAt: true, timeSpentSeconds: true
    }
  });

  const events = [
    ...attendances.map((a: any) => ({
      competitionId: competition.id,
      type: 'DDS_ATTENDANCE' as const,
      sourceId: a.id,
      participantRegistration: a.registration!.trim(),
      participantName: a.name,
      points: competition.ddsAttendancePoints,
      details: { date: a.createdAt.toISOString() }
    })),
    ...(() => {
      // Uma participação por colaborador e questionário: em caso de novas tentativas,
      // considera o melhor desempenho para evitar pontuação artificial por repetição.
      const bestAttempts = new Map<string, any>();
      for (const attempt of attempts as any[]) {
        const registration = attempt.participantRegistration?.trim();
        if (!registration) continue;
        const key = registration + ':' + attempt.quizId;
        const previous = bestAttempts.get(key);
        if (!previous || attempt.score > previous.score || (attempt.score === previous.score && (attempt.timeSpentSeconds ?? Infinity) < (previous.timeSpentSeconds ?? Infinity))) bestAttempts.set(key, attempt);
      }
      return [...bestAttempts.values()].flatMap((a: any) => {
        const registration = a.participantRegistration.trim();
        const name = a.participantName?.trim() || 'Colaborador';
        const sourceId = registration + ':' + a.quizId;
        return [
          {
            competitionId: competition.id,
            type: 'QUIZ_PARTICIPATION' as const,
            sourceId,
            participantRegistration: registration,
            participantName: name,
            points: competition.quizParticipationPoints,
            details: { quizId: a.quizId, date: a.submittedAt.toISOString() }
          },
          {
            competitionId: competition.id,
            type: 'QUIZ_PERFORMANCE' as const,
            sourceId,
            participantRegistration: registration,
            participantName: name,
            points: Math.max(0, Math.round((a.score || 0) * competition.quizPerformancePoints)),
            details: { quizId: a.quizId, score: a.score, earnedPoints: a.earnedPoints, possiblePoints: a.possiblePoints }
          },
          ...(typeof a.timeSpentSeconds === 'number' && a.timeSpentSeconds > 0 && a.timeSpentSeconds <= 90 ? [{
            competitionId: competition.id,
            type: 'QUIZ_SPEED' as const,
            sourceId,
            participantRegistration: registration,
            participantName: name,
            points: competition.quizSpeedPoints,
            details: { quizId: a.quizId, timeSpentSeconds: a.timeSpentSeconds, thresholdSeconds: 90 }
          }] : [])
        ];
      });
    })()
  ];

  // Transação + skipDuplicates evitam erro de chave única quando duas requisições recalculam ao mesmo tempo.
  await prisma.$transaction([
    prisma.competitionEvent.deleteMany({ where: { competitionId: competition.id } }),
    ...(events.length ? [prisma.competitionEvent.createMany({ data: events, skipDuplicates: true })] : [])
  ]);
}

export async function GET(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) return json('Sessão inválida.', 401);
  // Garante a coluna "mode" e as tabelas de pontos extras antes de qualquer consulta.
  await ensureCompetitionBonusTables();

  try {
    const competitions = await prisma.competition.findMany({
      where: user.role === 'SUPER_ADMIN' ? {} : { companyId: user.companyId || '__none__' },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      include: { events: { orderBy: { createdAt: 'asc' } } }
    });

    const now = new Date();
    for (const competition of competitions) {
      if (competition.status === 'CANCELLED' || competition.status === 'FINISHED') continue;
      if (competition.endDate < now && competition.updatedAt <= competition.endDate) {
        await refreshCompetitionEvents(competition);
        await prisma.competition.update({ where: { id: competition.id }, data: { status: 'FINISHED' } });
        continue;
      }
      if (competition.startDate <= now && competition.status === 'SCHEDULED') {
        await prisma.competition.update({ where: { id: competition.id }, data: { status: 'ACTIVE' } });
      }
      await refreshCompetitionEvents(competition);
    }

    const refreshed = await prisma.competition.findMany({
      where: user.role === 'SUPER_ADMIN' ? {} : { companyId: user.companyId || '__none__' },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      include: { events: { orderBy: { createdAt: 'asc' } } }
    });

    // Pontos extras são carregados à parte: se as tabelas ainda não existirem no banco
    // (migração pendente), o ranking continua funcionando sem eles.
    const competitionIds = refreshed.map((c: any) => c.id);
    let bonusCriteriaRows: any[] = [];
    let bonusEntryRows: any[] = [];
    try {
      [bonusCriteriaRows, bonusEntryRows] = await Promise.all([
        prisma.competitionBonusCriterion.findMany({ where: { competitionId: { in: competitionIds } }, orderBy: { createdAt: 'asc' } }),
        prisma.competitionBonusEntry.findMany({ where: { competitionId: { in: competitionIds } }, orderBy: { createdAt: 'desc' } })
      ]);
    } catch (bonusError) {
      console.error('Pontos extras indisponíveis (verifique a migração 20261112000000_competition_bonus_points):', bonusError);
    }

    const result = refreshed.map((rawCompetition: any) => {
      const competition = {
        ...rawCompetition,
        bonusCriteria: bonusCriteriaRows.filter(c => c.competitionId === rawCompetition.id),
        bonusEntries: bonusEntryRows.filter(e => e.competitionId === rawCompetition.id)
      };
      const participants = new Map<string, any>();
      const emptyParticipant = (registration: string, name: string) => ({
        registration, name, totalPoints: 0,
        ddsParticipations: 0, quizParticipations: 0, performancePoints: 0, speedPoints: 0,
        bonusPoints: 0, bonus: {} as Record<string, { quantity: number; points: number }>,
        league: emptyLeagueStats()
      });
      for (const event of competition.events) {
        const key = event.participantRegistration;
        const current = participants.get(key) || emptyParticipant(key, event.participantName);
        current.name = event.participantName || current.name;
        current.totalPoints += event.points;
        if (event.type === 'DDS_ATTENDANCE') current.ddsParticipations += 1;
        if (event.type === 'QUIZ_PARTICIPATION') {
          current.quizParticipations += 1;
          addLeagueStats(current.league, event.details);
        }
        if (event.type === 'QUIZ_PERFORMANCE') current.performancePoints += event.points;
        if (event.type === 'QUIZ_SPEED') current.speedPoints += event.points;
        participants.set(key, current);
      }
      // Pontos extras lançados manualmente: pontos = quantidade × peso atual do critério.
      const criteriaById = new Map<string, any>(competition.bonusCriteria.map((c: any) => [c.id, c]));
      const bonusEntries = competition.bonusEntries.flatMap((entry: any) => {
        const criterion = criteriaById.get(entry.criterionId);
        if (!criterion) return [];
        const points = entry.quantity * criterion.weight;
        const key = entry.participantRegistration;
        const current = participants.get(key) || emptyParticipant(key, entry.participantName);
        if (!current.name) current.name = entry.participantName;
        const slot = current.bonus[criterion.id] || { quantity: 0, points: 0 };
        slot.quantity += entry.quantity;
        slot.points += points;
        current.bonus[criterion.id] = slot;
        current.bonusPoints += points;
        current.totalPoints += points;
        participants.set(key, current);
        return [{
          id: entry.id, criterionId: entry.criterionId, criterionName: criterion.name, weight: criterion.weight,
          participantRegistration: entry.participantRegistration, participantName: entry.participantName,
          quantity: entry.quantity, points, note: entry.note, createdAt: entry.createdAt
        }];
      });
      const leaderboard = isQuizLeague(competition.mode)
        ? sortQuizLeague([...participants.values()])
        : [...participants.values()].sort((a, b) =>
          b.totalPoints - a.totalPoints || b.performancePoints - a.performancePoints || b.ddsParticipations - a.ddsParticipations || b.quizParticipations - a.quizParticipations || b.speedPoints - a.speedPoints || a.name.localeCompare(b.name, 'pt-BR')
        );
      return {
        ...competition, events: undefined, leaderboard, eventCount: competition.events.length,
        bonusCriteria: competition.bonusCriteria.map((c: any) => ({ id: c.id, name: c.name, weight: c.weight })),
        bonusEntries
      };
    });

    return NextResponse.json({ success: true, competitions: result });
  } catch (error) {
    console.error('Erro ao consultar competições:', error);
    return json('Não foi possível carregar as competições.', 500);
  }
}

export async function POST(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) return json('Sessão inválida.', 401);
  if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'ORGANIZER'].includes(user.role)) return json('Acesso negado.', 403);
  await ensureCompetitionBonusTables();

  try {
    const body = await req.json();
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const companyId = user.role === 'SUPER_ADMIN' ? body.companyId : user.companyId;
    const startDate = new Date(body.startDate);
    const endDate = new Date(body.endDate);
    const mode = body.mode === undefined ? 'GERAL' : body.mode;
    if (!COMPETITION_MODES.includes(mode)) return json('Modo de competição inválido.', 400);
    const league = isQuizLeague(mode);
    // No modo pontos corridos: 10 pontos por acerto; DDS, participação e velocidade começam zerados.
    const ddsAttendancePoints = league ? 0 : Number(body.ddsAttendancePoints ?? 10);
    const quizParticipationPoints = Number(body.quizParticipationPoints ?? (league ? 0 : 5));
    const quizPerformancePoints = Number(body.quizPerformancePoints ?? (league ? 10 : 1));
    const quizSpeedPoints = Number(body.quizSpeedPoints ?? (league ? 0 : 5));

    if (!name || name.length > 120) return json('Informe um nome de até 120 caracteres.', 400);
    if (!companyId) return json('A conta não está vinculada a uma empresa.', 400);
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate < startDate) {
      return json('Informe um período válido para a competição.', 400);
    }
    if (![ddsAttendancePoints, quizParticipationPoints, quizPerformancePoints, quizSpeedPoints].every(v => Number.isInteger(v) && v >= 0 && v <= 1000)) {
      return json('As pontuações devem ser números inteiros entre 0 e 1000.', 400);
    }

    const competition = await prisma.competition.create({
      data: {
        name, description: typeof body.description === 'string' ? body.description.trim().slice(0, 1000) : null,
        startDate, endDate, companyId, organizerId: user.id,
        ddsAttendancePoints, quizParticipationPoints, quizPerformancePoints, quizSpeedPoints, mode,
        status: startDate > new Date() ? 'SCHEDULED' : 'ACTIVE'
      }
    });
    return NextResponse.json({ success: true, competition }, { status: 201 });
  } catch (error) {
    console.error('Erro ao criar competição:', error);
    return json('Não foi possível criar a competição.', 500);
  }
}

export async function PATCH(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) return json('Sessão inválida.', 401);
  await ensureCompetitionBonusTables();
  try {
    const body = await req.json();
    if (typeof body.id !== 'string') return json('Solicitação inválida.', 400);
    const hasStatus = body.status !== undefined;
    const hasName = body.name !== undefined;
    const weightFields = ['ddsAttendancePoints', 'quizParticipationPoints', 'quizPerformancePoints', 'quizSpeedPoints'] as const;
    const weightChanges: Partial<Record<typeof weightFields[number], number>> = {};
    for (const field of weightFields) {
      if (body[field] === undefined) continue;
      const value = Number(body[field]);
      if (!Number.isInteger(value) || value < 0 || value > 1000) return json('As pontuações devem ser números inteiros entre 0 e 1000.', 400);
      weightChanges[field] = value;
    }
    const hasWeights = Object.keys(weightChanges).length > 0;
    if ((!hasStatus && !hasName && !hasWeights) || (hasStatus && !['FINISHED', 'CANCELLED', 'ACTIVE'].includes(body.status))) return json('Informe um nome ou uma situação válida para a competição.', 400);
    const competition = await prisma.competition.findUnique({ where: { id: body.id } });
    if (!competition) return json('Competição não encontrada.', 404);
    if (!canManage(user, competition)) return json('Acesso negado a esta competição.', 403);
    const data: { status?: 'FINISHED' | 'CANCELLED' | 'ACTIVE'; name?: string } & typeof weightChanges = { ...weightChanges };
    if (hasName) {
      if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 120) return json('O nome deve ter entre 1 e 120 caracteres.', 400);
      data.name = body.name.trim();
    }
    if (hasStatus) {
      if (body.status === 'FINISHED') await refreshCompetitionEvents(competition);
      data.status = body.status;
    }
    const updated = await prisma.competition.update({ where: { id: competition.id }, data });
    // Recalcula os pontos automáticos com os novos pesos (inclusive em competições encerradas).
    if (hasWeights && updated.status !== 'CANCELLED') await refreshCompetitionEvents(updated);
    return NextResponse.json({ success: true, competition: updated });
  } catch (error) {
    console.error('Erro ao atualizar competição:', error);
    return json('Não foi possível atualizar a competição.', 500);
  }
}
