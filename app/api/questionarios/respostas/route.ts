import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { gradeQuiz, type QuizAnswer, type QuizQuestion } from '@/lib/quizGrading';
import { companyIdForQuiz, resolveIdentity } from '@/lib/collaborators';
import { createHash, timingSafeEqual } from 'node:crypto';
import { isQuizInEventMode, normalizeIdentityPart } from '@/lib/quizEventMode';

export const dynamic = 'force-dynamic';
const failure = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });
const fingerprint = (v: string) => createHash('sha256').update(v).digest();
function equals(a: string, b: string) { return timingSafeEqual(fingerprint(a), fingerprint(b)); }

export async function POST(req: Request) {
  let body: any;
  try { body = await req.json(); } catch { return failure('JSON inválido.', 400); }
  const { token, attendanceId, answers, attendanceProof, participantName, participantDoc, participantRegistration, participantVisitor, timeSpentSeconds: incomingTimeSpent } = body || {};
  // Visitante / terceiro sem matrícula (liberado quando a empresa aceita não cadastrados).
  const isVisitor = participantVisitor === true && (typeof participantRegistration !== 'string' || participantRegistration.trim() === '');
  const parsedTimeSpent = Number(incomingTimeSpent);
  const timeSpentSeconds = Number.isInteger(parsedTimeSpent) && parsedTimeSpent > 0 && parsedTimeSpent <= 14400 ? parsedTimeSpent : null;

  if (typeof token !== 'string' || !/^[a-f0-9-]{36}$/i.test(token) ||
      !Array.isArray(answers) || answers.length > 100 ||
      answers.some((a: any) => !a || typeof a.questionId !== 'string' || !Array.isArray(a.selectedOptionIds) ||
        a.selectedOptionIds.length > 12 || a.selectedOptionIds.some((id: unknown) => typeof id !== 'string'))) {
    return failure('Dados de envio inválidos.', 400);
  }

  try {
    const quiz = await prisma.quiz.findUnique({
      where: { shareToken: token },
      include: {
        meeting: { select: { id: true, status: true, attendanceCollectionOpen: true, inviteExpiresAt: true, companyId: true, organizerId: true } },
        questions: { orderBy: { position: 'asc' }, include: { options: { orderBy: { position: 'asc' } } } }
      }
    });

    if (!quiz || quiz.status !== 'PUBLISHED') return failure('Questionário indisponível.', 403);

    // Se o questionário for atrelado a um DDS, verifica se o DDS ainda está ativo
    if (quiz.meetingId && quiz.meeting && quiz.meeting.status !== 'LIVE') {
      // Exceção: tema do DDS Semanal reaberto pelo organizador continua aceitando respostas no prazo.
      const reopenedWeeklyTheme = quiz.meeting.attendanceCollectionOpen &&
        (!quiz.meeting.inviteExpiresAt || quiz.meeting.inviteExpiresAt > new Date()) &&
        await prisma.ddsScheduleTheme.findUnique({ where: { meetingId: quiz.meeting.id }, select: { id: true } }).catch(() => null);
      if (!reopenedWeeklyTheme) return failure('Este DDS já foi finalizado. Avaliação encerrada.', 403);
    }

    // Modo evento: apenas nome completo e empresa (sem matrícula, cadastro, foto ou assinatura).
    const eventMode = await isQuizInEventMode(quiz.id);

    let finalAttendanceId: string | null = null;
    let finalParticipantName = typeof participantName === 'string' && participantName.trim() ? participantName.trim() : null;

    // Cenário 1: Questionário vinculado a presença do DDS
    if (quiz.meetingId && attendanceId) {
      if (typeof attendanceProof !== 'string' || attendanceProof.length < 16) {
        return failure('Credencial de presença ausente.', 403);
      }

      const attendance = await prisma.attendance.findFirst({
        where: { id: attendanceId, meetingId: quiz.meetingId },
        select: { id: true, name: true, quizProofHash: true }
      });
      if (!attendance) return failure('Presença não encontrada neste DDS.', 403);
      if (!attendance.quizProofHash || !equals(attendance.quizProofHash, createHash('sha256').update(attendanceProof).digest('hex'))) {
        return failure('Credencial individual inválida.', 403);
      }
      finalAttendanceId = attendance.id;
      // A credencial prova a presença; o nome completo confirmado no formulário é preservado.
      finalParticipantName = typeof participantName === 'string' ? participantName.trim() : attendance.name;
    } else {
      // Cenário 2: Questionário avulso / autônomo (sem obrigatoriedade de DDS)
      if (!finalParticipantName) {
        return failure('Por favor, informe seu nome para identificar a avaliação.', 400);
      }
    }

    // Nunca aceite uma tentativa sem identificação completa, inclusive nas avaliações com DDS.
    if (!finalParticipantName || finalParticipantName.trim().split(/\s+/).length < 2) {
      return failure('Informe seu nome completo (nome e sobrenome).', 400);
    }
    if (typeof participantDoc !== 'string' || !participantDoc.trim()) {
      return failure(eventMode ? 'Informe a empresa em que você trabalha.' : 'Informe sua função.', 400);
    }

    let finalParticipantDoc: string;
    let finalRegistration: string | null;
    if (eventMode) {
      finalParticipantName = finalParticipantName.trim().replace(/\s+/g, ' ').slice(0, 160);
      finalParticipantDoc = participantDoc.trim().replace(/\s+/g, ' ').slice(0, 160); // empresa
      finalRegistration = null;
      // Uma resposta por pessoa (nome + empresa) em cada questionário do evento.
      const sameName = await prisma.quizAttempt.findMany({
        where: { quizId: quiz.id, participantName: { equals: finalParticipantName, mode: 'insensitive' } },
        select: { participantDoc: true }
      });
      const company = normalizeIdentityPart(finalParticipantDoc);
      if (sameName.some(a => normalizeIdentityPart(a.participantDoc || '') === company)) {
        return failure('Este participante (nome e empresa) já respondeu a este questionário.', 409);
      }
    } else {
      if (!isVisitor && (typeof participantRegistration !== 'string' || !/^\d{4}$/.test(participantRegistration))) {
        return failure('A matrícula deve conter exatamente 4 números.', 400);
      }
      const registration = isVisitor ? '' : String(participantRegistration);
      // Cadastro de colaboradores: matrícula cadastrada usa o nome e a função do cadastro.
      // Visitante sem matrícula só é aceito se a empresa permitir não cadastrados.
      const identity = await resolveIdentity(await companyIdForQuiz(quiz), registration, { name: finalParticipantName.trim(), role: participantDoc.trim() });
      if (!identity.ok) return failure(identity.error, 403);
      finalParticipantName = identity.name;
      finalParticipantDoc = identity.role;
      finalRegistration = registration || null;
    }

    if (answers.length !== quiz.questions.length) return failure('Responda todas as perguntas.', 400);

    const questions: QuizQuestion[] = quiz.questions.map(q => ({
      id: q.id,
      text: q.text,
      type: q.type as QuizQuestion['type'],
      weight: q.weight,
      options: q.options.map(o => ({ id: o.id, text: o.text, correct: o.isCorrect })),
      explanation: q.explanation || undefined
    }));

    let result: ReturnType<typeof gradeQuiz>;
    try {
      result = gradeQuiz(questions, answers as QuizAnswer[], {
        passingScore: quiz.passingScore,
        criticalBelow: quiz.criticalBelow,
        excellentFrom: quiz.excellentFrom
      });
    } catch {
      return failure('Respostas ou gabarito inválidos.', 400);
    }

    try {
      const attempt = await prisma.quizAttempt.create({
        data: {
          quizId: quiz.id,
          attendanceId: finalAttendanceId,
          participantName: finalParticipantName,
          participantDoc: finalParticipantDoc,
          participantRegistration: finalRegistration,
          score: result.score,
          earnedPoints: result.earnedPoints,
          possiblePoints: result.possiblePoints,
          passed: result.passed,
          level: result.level,
          timeSpentSeconds,
          answers: {
            create: result.questions.map(q => ({
              questionId: q.questionId,
              selectedOptionIds: q.selectedOptionIds,
              correct: q.correct,
              earnedPoints: q.earnedPoints
            }))
          }
        },
        select: { id: true }
      });

      const feedbackBreakdown = quiz.questions.map(q => {
        const qRes = result.questions.find(r => r.questionId === q.id);
        const selectedIds = qRes?.selectedOptionIds || [];
        const isCorrect = Boolean(qRes?.correct);

        return {
          questionId: q.id,
          questionText: q.text,
          type: q.type,
          isCorrect,
          explanation: q.explanation || null,
          options: q.options.map(o => ({
            id: o.id,
            text: o.text,
            isCorrect: o.isCorrect,
            isSelected: selectedIds.includes(o.id)
          }))
        };
      });

      return NextResponse.json({
        success: true,
        attemptId: attempt.id,
        result: {
          score: result.score,
          correctCount: result.correctCount,
          totalQuestions: result.totalQuestions,
          passed: result.passed,
          level: result.level,
          participantName: finalParticipantName,
          participantRole: finalParticipantDoc,
          eventMode,
          timeSpentSeconds,
          questions: feedbackBreakdown
        }
      }, { status: 201 });
    } catch (e: any) {
      if (e?.code === 'P2002') return failure('Este participante já respondeu a este questionário.', 409);
      throw e;
    }
  } catch (err) {
    console.error('Erro ao submeter avaliação:', err);
    return failure('Não foi possível registrar a avaliação.', 500);
  }
}
