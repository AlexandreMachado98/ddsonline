import { randomBytes, createHash } from 'node:crypto';
// app/api/presenca/route.ts
import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { isSurveyEnabledForMeeting } from '@/lib/surveySetting';
import { logSecurityEvent } from '@/lib/auth';
import { validateBase64Image } from '@/lib/fileValidation';
import { companyIdForMeeting, resolveIdentity } from '@/lib/collaborators';
import { meetingRequiresSelfie } from '@/lib/selfiePolicy';
import { ensureDdsScheduleTables } from '@/lib/ddsScheduleTables';
import { isRecallCorrect, validateFeedback, type FeedbackClean } from '@/lib/ddsFeedback';
import { findPreviousDds, surveyQuestions, surveyScope, type PreviousDds } from '@/lib/surveyQuestions';

export const dynamic = 'force-dynamic';

/**
 * Comunicados que o colaborador confirmou ter lido ("Li e estou ciente") na janela
 * obrigatória antes do tema do DDS Semanal: a assinatura do tema é copiada para a lista
 * de cada um. Só vale para comunicados abertos do mesmo cronograma do tema, e nunca
 * substitui uma assinatura que a pessoa já tenha feito no comunicado.
 */
async function replicateToAcknowledgedNotices(
  raw: unknown,
  themeMeetingId: string,
  companyId: string | null,
  person: { name: string; cpf: string; registration: string | null; selfie: string; signature: string },
  themeTopic: string
): Promise<string[]> {
  if (!Array.isArray(raw)) return [];
  const ids = Array.from(new Set(raw.filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64 && v !== themeMeetingId))).slice(0, 10);
  if (!ids.length) return [];
  await ensureDdsScheduleTables();
  const theme = await prisma.ddsScheduleTheme.findFirst({ where: { meetingId: themeMeetingId }, select: { week: { select: { scheduleId: true } } } });
  if (!theme) return [];
  const notices = await prisma.ddsNotice.findMany({
    where: { meetingId: { in: ids }, schedules: { some: { scheduleId: theme.week.scheduleId } } },
    select: { meetingId: true }
  });
  const samePerson = [
    ...(person.registration ? [{ registration: person.registration }] : []),
    { name: { equals: person.name, mode: 'insensitive' as const }, cpf: { equals: person.cpf, mode: 'insensitive' as const } }
  ];
  const done: string[] = [];
  for (const { meetingId } of notices) {
    if (!meetingId) continue;
    try {
      const target = await prisma.meeting.findUnique({ where: { id: meetingId } });
      if (!target || (target.status !== 'LIVE' && !target.attendanceCollectionOpen)) continue;
      if (target.inviteExpiresAt && new Date() > new Date(target.inviteExpiresAt)) continue;
      const selfie = person.selfie && await meetingRequiresSelfie(target.id, companyId) ? person.selfie : '';
      const ok = await prisma.$transaction(async tx => {
        await tx.$queryRawUnsafe('SELECT 1 AS lock_acquired FROM pg_advisory_xact_lock(hashtext($1))', target.id);
        const current = await tx.meeting.findUnique({ where: { id: target.id }, select: { status: true, attendanceCollectionOpen: true } });
        if (!current || (current.status !== 'LIVE' && !current.attendanceCollectionOpen)) return false;
        if (await tx.attendance.findFirst({ where: { meetingId: target.id, OR: samePerson }, select: { id: true } })) return true;
        const created = await tx.attendance.create({
          data: {
            name: person.name, cpf: person.cpf, registration: person.registration,
            selfie, signature: person.signature,
            quizProofHash: createHash('sha256').update(randomBytes(32).toString('hex')).digest('hex'),
            meetingId: target.id
          },
          select: { id: true }
        });
        // Marca na lista do comunicado que a assinatura veio da ciência antes do tema.
        await tx.ddsNoticeAcknowledgment.create({
          data: { attendanceId: created.id, themeMeetingId, themeTopic: themeTopic.slice(0, 200) }
        });
        return true;
      });
      if (ok) done.push(target.id);
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'UNKNOWN';
      console.error('[attendance:notice-replica] failure', { code });
    }
  }
  return done;
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { name, cpf, registration, savedSelfie, savedSignature, meetingId, visitor } = body;
    // Visitante / terceiro sem matrícula (liberado quando a empresa aceita não cadastrados).
    const isVisitor = visitor === true && (typeof registration !== 'string' || registration.trim() === '');

    // 1. Validação estrita de tipos e presença dos campos
    if (!name || typeof name !== 'string' || name.trim().length < 2) {
      return NextResponse.json({ success: false, error: 'O nome completo é obrigatório (mínimo 2 caracteres).' }, { status: 400 });
    }

    if (!cpf || typeof cpf !== 'string' || cpf.trim().length < 2) {
      return NextResponse.json({ success: false, error: 'A função/cargo é obrigatória.' }, { status: 400 });
    }

    if (!isVisitor && (typeof registration !== 'string' || !/^\d{4}$/.test(registration.trim()))) {
      return NextResponse.json({ success: false, error: 'Informe sua matrícula com 4 dígitos.' }, { status: 400 });
    }

    if (!meetingId || typeof meetingId !== 'string') {
      return NextResponse.json({ success: false, error: 'Identificador do DDS não informado ou inválido.' }, { status: 400 });
    }

    let trimmedName = name.trim().slice(0, 100);
    let trimmedCpf = cpf.trim().slice(0, 80);
    const trimmedRegistration = isVisitor ? '' : String(registration).trim();
    const storedRegistration = trimmedRegistration || null;

    // 2. Busca a reunião específica para vincular com precisão
    const meeting = await prisma.meeting.findUnique({
      where: { id: meetingId }
    });

    if (!meeting) {
      return NextResponse.json({ success: false, error: 'Reunião não encontrada ou link inexistente.' }, { status: 404 });
    }

    // 3. Regra de Segurança: Reunião precisa estar ativa ('LIVE')
    if (meeting.status !== 'LIVE' && !meeting.attendanceCollectionOpen) {
      logSecurityEvent('FORBIDDEN_ACCESS', {
        path: 'POST /api/presenca',
        reason: `ATTEMPT_ATTENDANCE_ON_CLOSED_MEETING (${meeting.id})`
      });
      return NextResponse.json({ 
        success: false, 
        error: '⛔ Este Diálogo Diário de Segurança já foi encerrado pelo organizador e não aceita mais novas presenças.' 
      }, { status: 403 });
    }

    // 4. Verificação de expiração temporal do convite
    if (meeting.inviteExpiresAt && new Date() > new Date(meeting.inviteExpiresAt)) {
      return NextResponse.json({ success: false, error: 'O link deste DDS expirou.' }, { status: 403 });
    }

    // 4.1 Cadastro de colaboradores: matrícula cadastrada grava sempre o nome e a função do
    // cadastro (vale também para assinaturas feitas sem internet e sincronizadas depois).
    const companyId = await companyIdForMeeting(meeting);
    const identity = await resolveIdentity(companyId, trimmedRegistration, { name: trimmedName, role: trimmedCpf });
    if (!identity.ok) {
      return NextResponse.json({ success: false, error: identity.error, code: 'UNREGISTERED' }, { status: 403 });
    }
    trimmedName = identity.name.slice(0, 100);
    trimmedCpf = identity.role.slice(0, 80);

    // 5. Validação de formato e tamanho de imagens por Magic Bytes (Selfie e Assinatura)
    // Foto desligada na sala (ou, sem escolha da sala, na empresa pelo DDS Master): a foto do
    // rosto nunca é gravada, mesmo que um aparelho antigo (ou a fila offline) ainda envie uma.
    const selfieEnabled = await meetingRequiresSelfie(meeting.id, companyId);
    let sanitizedSelfie = '';
    if (selfieEnabled && typeof savedSelfie === 'string' && savedSelfie.trim().length > 0) {
      const selfieValidation = validateBase64Image(savedSelfie, 1.5 * 1024 * 1024); // Máximo 1.5MB
      if (!selfieValidation.valid) {
        return NextResponse.json({ success: false, error: selfieValidation.error || 'Formato de foto inválido.' }, { status: 400 });
      }
      sanitizedSelfie = savedSelfie;
    }

    let sanitizedSignature = '';
    if (typeof savedSignature === 'string' && savedSignature.trim().length > 0) {
      const sigValidation = validateBase64Image(savedSignature, 1 * 1024 * 1024); // Máximo 1MB
      if (!sigValidation.valid) {
        return NextResponse.json({ success: false, error: sigValidation.error || 'Formato de assinatura inválido.' }, { status: 400 });
      }
      sanitizedSignature = savedSignature;
    }

    // Mesma pessoa nesta lista: pela matrícula ou, sem ela, por nome + função.
    const samePerson = [
      ...(storedRegistration ? [{ registration: storedRegistration }] : []),
      { name: { equals: trimmedName, mode: 'insensitive' as const }, cpf: { equals: trimmedCpf, mode: 'insensitive' as const } }
    ];

    // 5.1 Pesquisa de fixação ATIVA (sala ou cronograma do DDS Semanal): a presença só é gravada
    // junto com as respostas. Sem respostas, devolve as perguntas para a tela mostrar.
    // Exceção: assinaturas feitas sem internet e enviadas depois (offlineSync), porque o
    // aparelho não tinha como carregar as perguntas na hora.
    let surveyPlan: { previous: PreviousDds; value: FeedbackClean; recallCorrect: boolean } | null = null;
    if (body.offlineSync !== true && await isSurveyEnabledForMeeting(meeting.id)) {
      await ensureDdsScheduleTables();
      const answered = await prisma.attendance.findFirst({
        where: { meetingId: meeting.id, feedback: { isNot: null }, OR: samePerson }, select: { id: true }
      });
      if (!answered) {
        const scope = surveyScope(companyId, meeting.organizerId);
        const previous = await findPreviousDds(meeting, { name: trimmedName, registration: trimmedRegistration, before: new Date() }, scope);
        if (previous) {
          if (!body.survey || typeof body.survey !== 'object') {
            return NextResponse.json({
              success: false, code: 'SURVEY_REQUIRED',
              error: 'Responda a pesquisa de fixação para concluir sua presença. Se as perguntas não aparecerem, atualize a página.',
              ...(await surveyQuestions(previous, meeting.id, scope))
            }, { status: 428 });
          }
          const { value, error } = validateFeedback(body.survey);
          if (error || !value) {
            return NextResponse.json({ success: false, code: 'SURVEY_INVALID', error: error || 'Respostas da pesquisa inválidas.' }, { status: 400 });
          }
          surveyPlan = { previous, value, recallCorrect: isRecallCorrect(value.recallChoice, previous.topic) };
        }
      }
    }

    // Grava a resposta da pesquisa junto com a assinatura (mesma transação).
    const saveSurvey = async (tx: any, attendanceId: string) => {
      if (!surveyPlan) return;
      if (await tx.ddsFeedback.findUnique({ where: { attendanceId }, select: { id: true } })) return;
      await tx.ddsFeedback.create({
        data: {
          attendanceId, meetingId: meeting.id,
          previousMeetingId: surveyPlan.previous.id, previousTopic: surveyPlan.previous.topic.slice(0, 200),
          companyId, registration: trimmedRegistration, name: trimmedName,
          recallChoice: surveyPlan.value.recallChoice, recallCorrect: surveyPlan.recallCorrect,
          description: surveyPlan.value.description, positives: surveyPlan.value.positives
        }
      });
    };

    // Serializa a gravação com o encerramento da coleta para impedir assinaturas após o fechamento.
    const saved = await prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT 1 AS lock_acquired FROM pg_advisory_xact_lock(hashtext($1))', meeting.id);
      const currentMeeting = await tx.meeting.findUnique({
        where: { id: meeting.id },
        select: { id: true, status: true, attendanceCollectionOpen: true }
      });
      if (!currentMeeting || (currentMeeting.status !== 'LIVE' && !currentMeeting.attendanceCollectionOpen)) {
        return { error: 'CLOSED' as const };
      }

      const existing = await tx.attendance.findFirst({
        where: {
          meetingId: meeting.id,
          // Visitante não tem matrícula: identifica só por nome + função.
          OR: samePerson
        }
      });

      // Em coleta complementar, nunca sobrescreve uma assinatura anterior.
      if (existing && currentMeeting.status === 'ENDED') return { error: 'DUPLICATE' as const };
      if (existing) {
        const updated = await tx.attendance.update({
          where: { id: existing.id },
          data: {
            name: trimmedName, cpf: trimmedCpf, registration: storedRegistration,
            selfie: sanitizedSelfie || existing.selfie,
            signature: sanitizedSignature || existing.signature
          }
        });
        await saveSurvey(tx, updated.id);
        return { attendance: updated, updated: true, quizProof: null as string | null };
      }

      const quizProof = randomBytes(32).toString('hex');
      const attendance = await tx.attendance.create({
        data: {
          name: trimmedName, cpf: trimmedCpf, registration: storedRegistration,
          selfie: sanitizedSelfie, signature: sanitizedSignature,
          quizProofHash: createHash('sha256').update(quizProof).digest('hex'),
          meetingId: meeting.id
        }
      });
      await saveSurvey(tx, attendance.id);
      return { attendance, quizProof, updated: false };
    });

    if ('error' in saved) {
      const duplicate = saved.error === 'DUPLICATE';
      return NextResponse.json({
        success: false,
        error: duplicate ? 'Esta matrícula já possui presença registrada nesta lista.' : 'A coleta de presença foi encerrada pelo organizador.'
      }, { status: duplicate ? 409 : 403 });
    }

    // Comunicados confirmados na janela obrigatória: a mesma assinatura vale para eles.
    const replicatedNotices = await replicateToAcknowledgedNotices(body.acknowledgedNotices, meeting.id, companyId, {
      name: trimmedName, cpf: trimmedCpf, registration: storedRegistration,
      selfie: sanitizedSelfie || saved.attendance.selfie || '', signature: sanitizedSignature || saved.attendance.signature || ''
    }, meeting.topic || 'DDS');

    const { quizProofHash: _privateProof, ...safeAttendance } = saved.attendance;
    return NextResponse.json({
      success: true, data: safeAttendance, meetingId: meeting.id,
      ...(replicatedNotices.length ? { replicatedNotices } : {}),
      ...(saved.quizProof ? { quizProof: saved.quizProof } : {}),
      // A pesquisa agora é respondida antes de gravar; não há pesquisa depois da assinatura.
      survey: false,
      ...(surveyPlan ? { surveyResult: { recallCorrect: surveyPlan.recallCorrect, previousTopic: surveyPlan.previous.topic } } : {}),
      updated: saved.updated
    });
  } catch (error) {
    // Registre apenas informações técnicas, sem nome, matrícula, foto ou assinatura.
    const code = error && typeof error === 'object' && 'code' in error
      ? String(error.code) : 'UNKNOWN';
    const category = error instanceof Error ? error.name : 'UnknownError';
    console.error('[attendance:create] failure', { code, category });

    if (code === 'P2022') {
      return NextResponse.json({
        success: false,
        error: 'O cadastro de presenças está temporariamente indisponível. Avise o organizador para atualizar o banco de dados.',
        code: 'ATTENDANCE_SCHEMA_OUTDATED'
      }, { status: 503 });
    }
    if (['P1001', 'P1002', 'P2024', 'P2028'].includes(code)) {
      return NextResponse.json({
        success: false,
        error: 'Não foi possível conectar ao servidor de presenças. Tente novamente em instantes.',
        code: 'ATTENDANCE_DATABASE_UNAVAILABLE'
      }, { status: 503 });
    }
    return NextResponse.json({
      success: false,
      error: 'Não foi possível salvar a presença. Avise o organizador se o erro persistir.',
      code: 'ATTENDANCE_SAVE_FAILED'
    }, { status: 500 });
  }
}