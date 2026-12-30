// app/api/reuniao/route.ts
import { NextResponse } from 'next/server';
import { MAX_LIVE_ROOMS, manualRoomsOnly } from '@/lib/liveRooms';
import { withNoticeAck } from '@/lib/noticeAck';
import { applyRectification } from '@/lib/rectification';
import { loadRectifications } from '@/lib/rectificationServer';
import { signatureForMeeting } from '@/lib/userSignature';
import prisma from '@/lib/prisma';
import { getAuthenticatedUser, logSecurityEvent } from '@/lib/auth';
import { ensureDdsScheduleTables } from '@/lib/ddsScheduleTables';
import { computeDocumentHash, syncScheduleThemes } from '@/lib/ddsScheduleSync';
import { isSurveyEnabledForMeeting, meetingSurveyEnabled, setMeetingSurvey, surveyDefaultFor, withMeetingSurveyFlag } from '@/lib/surveySetting';
import { DDS_RETENTION_HOURS, purgeExpiredSelfiesThrottled, purgeMeetingOperationalDataImmediate } from '@/lib/retention';
import { companyIdForMeeting } from '@/lib/collaborators';
import { companyRequiresSelfie, meetingSelfieOverrides, requireSelfieByCompany, setMeetingSelfie } from '@/lib/selfiePolicy';
import { validateBase64Image, validateAttachment } from '@/lib/fileValidation';
import { changesSignedContent } from '@/lib/signedContent';


/** Histórico de DDS: quantos vêm sem filtro (os mais recentes) e o teto com filtro de datas. */
const HISTORY_RECENT_LIMIT = 50;
const HISTORY_FILTERED_LIMIT = 500;

/** "2026-12-10" vira o começo (ou o fim) do dia no horário de Brasília (UTC-3). Valor inválido: null. */
function brazilDay(value: string | null | undefined, endOfDay: boolean): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}-03:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const dynamic = 'force-dynamic';

let dbInitialized = false;
async function ensureDbColumns() {
  if (dbInitialized) return;
  try {
    await prisma.$executeRawUnsafe('ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "objective" TEXT;');
    await prisma.$executeRawUnsafe('ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "programmaticContent" TEXT;');
    await prisma.$executeRawUnsafe('ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "endedAt" TIMESTAMP(3);');
    await prisma.$executeRawUnsafe('ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "instructorName" TEXT;');
    await prisma.$executeRawUnsafe('ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "classification" TEXT DEFAULT \'DDS\';');
    await prisma.$executeRawUnsafe('ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "groupPhoto" TEXT;');
    await prisma.$executeRawUnsafe('ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "documentHash" TEXT;');
    
    // Cria tabela de anexos e evidências se não existir
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "MeetingAttachment" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "meetingId" TEXT NOT NULL,
        "fileName" TEXT NOT NULL,
        "displayName" TEXT,
        "description" TEXT,
        "mimeType" TEXT NOT NULL,
        "fileSize" INTEGER NOT NULL,
        "fileData" TEXT NOT NULL,
        "pageCount" INTEGER DEFAULT 1,
        "order" INTEGER DEFAULT 0,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "MeetingAttachment_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "MeetingAttachment_meetingId_idx" ON "MeetingAttachment"("meetingId");`);
    
    dbInitialized = true;
  } catch (e) {
    console.error("ensureDbColumns error:", e);
  }
}

/** Acrescenta a cada DDS ao vivo se a empresa pede selfie (tela presencial aberta pelo organizador). */
async function withSelfiePolicy<T extends { id: string; companyId?: string | null }>(meetings: T[]): Promise<(T & { requireSelfie: boolean; companyRequireSelfie: boolean; selfieOverride: boolean | null; selfieRetentionHours: number })[]> {
  const [policy, overrides] = await Promise.all([
    requireSelfieByCompany(meetings.map(m => m.companyId)),
    meetingSelfieOverrides(meetings.map(m => m.id))
  ]);
  return meetings.map(m => {
    const companyRequireSelfie = m.companyId ? policy.get(m.companyId) ?? true : true;
    const selfieOverride = overrides.has(m.id) ? overrides.get(m.id)! : null;
    return {
      ...m,
      // Escolha da sala ("Foto obrigatória") vale sobre a regra da empresa.
      requireSelfie: selfieOverride ?? companyRequireSelfie,
      companyRequireSelfie,
      selfieOverride,
      selfieRetentionHours: DDS_RETENTION_HOURS
    };
  });
}

// 1. GET: Busca reunião por ID específico ou busca reunião e histórico do organizador autenticado
export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    const attachmentId = searchParams.get('attachmentId');
    const isFull = searchParams.get('full') === 'true' || searchParams.get('includeFiles') === 'true';
    const activeOnly = searchParams.get('activeOnly') === 'true';
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');

    // Cenário 0: Download sob demanda de um anexo específico
    if (attachmentId) {
      const attachment = await prisma.meetingAttachment.findUnique({
        where: { id: attachmentId },
        select: {
          id: true,
          meetingId: true,
          fileName: true,
          displayName: true,
          description: true,
          mimeType: true,
          fileSize: true,
          fileData: true,
          pageCount: true,
          order: true
        }
      });
      if (!attachment) {
        return NextResponse.json({ success: false, error: 'Anexo não encontrado' }, { status: 404 });
      }
      return NextResponse.json({ success: true, attachment });
    }

    // Cenário A: Acesso a uma reunião específica por ID
    if (id) {
      // Consulta mínima usada pelos participantes para detectar o encerramento
      // sem baixar assinaturas, fotos ou anexos pesados a cada verificação.
      if (searchParams.get('statusOnly') === 'true') {
        const meetingStatus = await prisma.meeting.findUnique({
          where: { id },
          select: { id: true, status: true, attendanceCollectionOpen: true }
        });
        if (!meetingStatus) {
          return NextResponse.json({ success: false, error: 'Reunião não encontrada' }, { status: 404 });
        }
        return NextResponse.json({ success: true, meeting: meetingStatus }, {
          headers: { 'Cache-Control': 'no-store, max-age=0' }
        });
      }

      // Se solicitado modo full (para gerar PDF com assinaturas e anexos)
      if (isFull) {
        const sessionUser = await getAuthenticatedUser(req);
        const meeting = await prisma.meeting.findUnique({
          where: { id },
          include: {
            attendees: {
              orderBy: { createdAt: 'asc' }
            },
            attachments: {
              orderBy: { order: 'asc' }
            },
            organizer: {
              select: { name: true, position: true, company: true }
            }
          }
        });

        if (!meeting) {
          return NextResponse.json({ success: false, error: 'Reunião não encontrada' }, { status: 404 });
        }

        // Proteção IDOR e Multi-Tenant: Apenas o organizador dono da reunião, Admin da mesma empresa ou Super Admin pode ver a ata com dados operacionais completos (selfies e assinaturas)
        const isOwner = Boolean(
          sessionUser && (
            sessionUser.role === 'SUPER_ADMIN' ||
            (meeting.organizerId && sessionUser.id === meeting.organizerId) ||
            (sessionUser.companyId && meeting.companyId && sessionUser.companyId === meeting.companyId && sessionUser.role === 'COMPANY_ADMIN')
          )
        );

        if (!isOwner) {
          logSecurityEvent('FORBIDDEN_ACCESS', {
            userId: sessionUser?.id,
            path: `/api/reuniao?id=${id}&full=true`,
            reason: 'IDOR_PREVENTED_ON_FULL_MEETING'
          });
          return NextResponse.json({ 
            success: false, 
            error: 'Acesso restrito: somente o organizador responsável ou administrador da empresa pode carregar a ata completa com dados operacionais.' 
          }, { status: 403 });
        }

        // Resumo da pesquisa de fixação respondida neste DDS (sobre o DDS anterior de cada um).
        let feedbackSummary: { responses: number; recalled: number; signed: number } | null = null;
        try {
          const answers = await prisma.ddsFeedback.findMany({ where: { meetingId: meeting.id }, select: { recallCorrect: true } });
          if (answers.length) {
            feedbackSummary = { responses: answers.length, recalled: answers.filter(a => a.recallCorrect).length, signed: meeting.attendees.length };
          }
        } catch (feedbackError) {
          console.warn('Resumo da pesquisa de fixação indisponível:', feedbackError);
        }

        const fixationSurvey = await meetingSurveyEnabled(meeting.id, meeting.classification);
        // Comunicado: marca as assinaturas que vieram da ciência antes de um tema do DDS Semanal.
        // Lista retificada: só saem as assinaturas que valem para a versão atual.
        let history: Awaited<ReturnType<typeof loadRectifications>>;
        try {
          history = await loadRectifications(meeting.id);
        } catch (historyError) {
          console.error('Histórico de retificações indisponível:', historyError instanceof Error ? historyError.name : 'erro');
          return NextResponse.json({ success: false, code: 'RECTIFICATION_UNAVAILABLE', error: 'Não foi possível consultar o histórico de retificações. Tente de novo em instantes.' }, { status: 503 });
        }
        const resolved = applyRectification(await withNoticeAck(meeting.attendees), history.edits, history.confirmations);
        const attendees = resolved.attendees;
        const rectification = resolved.rectification ? { ...resolved.rectification, originalHash: history.originalHash } : null;
        const lastEdit = history.edits[history.edits.length - 1];
        // Assinatura automática do responsável na declaração do PDF (só nesta ata completa, que é restrita).
        // Se outra pessoa retificou, a assinatura do organizador não é aplicada ao conteúdo novo.
        const organizerSignature = !lastEdit || lastEdit.userId === meeting.organizerId
          ? await signatureForMeeting(meeting, meeting.organizer?.name) : null;
        const organizer = meeting.organizer ? { ...meeting.organizer, ...(organizerSignature ? { signature: organizerSignature } : {}) } : meeting.organizer;
        return NextResponse.json({ success: true, meeting: { ...meeting, organizer, attendees, rectification, feedbackSummary, fixationSurvey } });
      }

      // Projeção ultraleve para participantes (QR Code / tela do colaborador):
      // Protege privacidade: omite selfies, assinaturas e arquivos pesados dos outros colaboradores
      const meeting = await prisma.meeting.findUnique({
        where: { id },
        select: {
          id: true,
          topic: true,
          farm: true,
          type: true,
          classification: true,
          objective: true,
          programmaticContent: true,
          status: true,
          attendanceCollectionOpen: true,
          documentHash: true,
          createdAt: true,
          endedAt: true,
          instructorName: true,
          organizerId: true,
          companyId: true,
          organizer: {
            select: { name: true, position: true, company: true }
          },
          attendees: {
            select: {
              id: true,
              name: true,
              cpf: true,
              createdAt: true,
              leftAt: true,
              exitReason: true
            },
            orderBy: { createdAt: 'desc' }
          },
          attachments: {
            select: {
              id: true,
              fileName: true,
              displayName: true,
              description: true,
              mimeType: true,
              fileSize: true,
              fileData: true,
              pageCount: true,
              order: true,
              createdAt: true
            },
            orderBy: { order: 'asc' }
          }
        }
      });

      // Tela do colaborador: diz se a empresa pede selfie e por quanto tempo ela fica guardada.
      const companySelfie = meeting ? await companyRequiresSelfie(await companyIdForMeeting(meeting)) : true;
      const ownSelfie = meeting ? (await meetingSelfieOverrides([meeting.id])).get(meeting.id) : undefined;
      const requireSelfie = ownSelfie ?? companySelfie;
      return NextResponse.json({
        success: true,
        meeting: meeting ? { ...meeting, requireSelfie, selfieRetentionHours: DDS_RETENTION_HOURS } : meeting
      });
    }

    // Cenário B: Painel Admin do Organizador buscando suas reuniões e histórico
    // AUTORIZAÇÃO BASEADA EM SESSÃO: Valida usuário autenticado no servidor
    const sessionUser = await getAuthenticatedUser(req);
    if (!sessionUser) {
      return NextResponse.json({ 
        success: false, 
        error: 'Sessão inválida ou expirada. Faça login novamente.',
        meeting: null, 
        history: [] 
      }, { status: 401 });
    }

    // Apaga as selfies de DDS encerrados há mais de 48 h (no máximo a cada 30 min por instância).
    await purgeExpiredSelfiesThrottled();

    // DDS Semanal (link fixo): mantém os DDS dos temas em dia para o Histórico.
    // Os DDS de temas semanais e de comunicados não entram no painel ao vivo; são acompanhados nas telas próprias.
    const weeklyTablesReady = await ensureDdsScheduleTables();
    if (weeklyTablesReady) {
      try {
        await syncScheduleThemes(sessionUser.role === 'SUPER_ADMIN' ? {} : { week: { schedule: { organizerId: sessionUser.id } } });
      } catch (weeklyError) {
        console.error('Falha ao sincronizar o DDS Semanal no painel:', weeklyError);
      }
    }

    // Definição da query do DDS Ativo com selfies e assinaturas preservadas
    const activeWhere: any = {
      status: 'LIVE',
      ...manualRoomsOnly(weeklyTablesReady),
      ...(sessionUser.role === 'SUPER_ADMIN'
        ? {}
        : sessionUser.role === 'COMPANY_ADMIN' && sessionUser.companyId
        ? { OR: [{ organizerId: sessionUser.id }, { companyId: sessionUser.companyId }] }
        : { organizerId: sessionUser.id })
    };

    const activeMeetingPromise = prisma.meeting.findMany({
      where: activeWhere,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        topic: true,
        farm: true,
        type: true,
        classification: true,
        objective: true,
        programmaticContent: true,
        groupPhoto: true,
        status: true,
        attendanceCollectionOpen: true,
        documentHash: true,
        createdAt: true,
        endedAt: true,
        instructorName: true,
        organizerId: true,
        companyId: true,
        organizer: {
          select: { name: true, position: true, company: true }
        },
        attendees: {
          select: {
            id: true,
            name: true,
            cpf: true,
            selfie: true,
            createdAt: true,
            leftAt: true,
            exitReason: true
          },
          orderBy: { createdAt: 'desc' }
        },
        attachments: {
          select: {
            id: true,
            fileName: true,
            displayName: true,
            description: true,
            mimeType: true,
            fileSize: true,
            pageCount: true,
            order: true,
            createdAt: true
          },
          orderBy: { order: 'asc' }
        }
      }
    });

    // Se o cliente pediu apenas o DDS ativo (polling leve a cada 20s)
    if (activeOnly) {
      const activeMeetings = await withMeetingSurveyFlag(await withSelfiePolicy(await activeMeetingPromise));
      return NextResponse.json({ success: true, meeting: activeMeetings[0] || null, activeMeetings });
    }

    // Histórico de DDS concluídos com evidências preservadas
    const historyWhere: any = {
      status: 'ENDED',
      ...(sessionUser.role === 'SUPER_ADMIN'
        ? {}
        : sessionUser.role === 'COMPANY_ADMIN' && sessionUser.companyId
        ? { OR: [{ organizerId: sessionUser.id }, { companyId: sessionUser.companyId }] }
        : { organizerId: sessionUser.id })
    };

    // Dias inteiros no horário de Brasília: um DDS às 22h não pode cair no dia seguinte (UTC).
    const historyStart = brazilDay(startDate, false);
    const historyEnd = brazilDay(endDate, true);
    if (historyStart || historyEnd) {
      historyWhere.createdAt = {};
      if (historyStart) historyWhere.createdAt.gte = historyStart;
      if (historyEnd) historyWhere.createdAt.lte = historyEnd;
    }
    // Sem filtro: os mais recentes. Com filtro de datas, o período todo (até o teto), para que uma lista com a
    // data alterada para trás sempre apareça ao filtrar pelo dia dela.
    const historyLimit = historyStart || historyEnd ? HISTORY_FILTERED_LIMIT : HISTORY_RECENT_LIMIT;

    const historyPromise = prisma.meeting.findMany({
      where: historyWhere,
      orderBy: { createdAt: 'desc' },
      take: historyLimit + 1,
      select: {
        id: true,
        topic: true,
        farm: true,
        type: true,
        classification: true,
        objective: true,
        programmaticContent: true,
        status: true,
        attendanceCollectionOpen: true,
        documentHash: true,
        createdAt: true,
        endedAt: true,
        instructorName: true,
        organizerId: true,
        companyId: true,
        organizer: {
          select: { name: true, position: true, company: true }
        },
        attendees: {
          select: {
            id: true,
            name: true,
            cpf: true,
            createdAt: true,
            leftAt: true,
            exitReason: true
          },
          orderBy: { createdAt: 'asc' }
        },
        attachments: {
          select: {
            id: true,
            fileName: true,
            displayName: true,
            description: true,
            mimeType: true,
            fileSize: true,
            pageCount: true,
            order: true,
            createdAt: true
          },
          orderBy: { order: 'asc' }
        }
      }
    });

    // Execução paralela ultrarrápida no banco
    const [activeMeetings, historyPlusOne] = await Promise.all([
      activeMeetingPromise.then(withSelfiePolicy).then(withMeetingSurveyFlag),
      historyPromise.then(withSelfiePolicy).then(withMeetingSurveyFlag)
    ]);

    // Regra de foto da empresa do usuário: valor inicial da chave "Foto obrigatória" ao criar uma sala.
    const companyRequireSelfie = await companyRequiresSelfie(sessionUser.companyId);
    // Mais registros que o limite: o painel avisa para usar o filtro de datas (os mais antigos não vêm na lista).
    const historyTruncated = historyPlusOne.length > historyLimit;
    const history = historyTruncated ? historyPlusOne.slice(0, historyLimit) : historyPlusOne;
    return NextResponse.json({ success: true, meeting: activeMeetings[0] || null, activeMeetings, history, historyTruncated, historyLimit, companyRequireSelfie });

  } catch (error) {
    console.error("Erro no GET /api/reuniao:", error);
    return NextResponse.json({ success: false, error: 'Erro ao buscar dados da reunião' }, { status: 500 });
  }
}

// 2. POST: Abre uma nova sala de DDS vinculada estritamente ao organizador autenticado
export async function POST(req: Request) {
  try {
    const sessionUser = await getAuthenticatedUser(req);
    if (!sessionUser) {
      logSecurityEvent('UNAUTHORIZED_ACCESS', { path: 'POST /api/reuniao', reason: 'NO_SESSION' });
      return NextResponse.json({ success: false, error: 'Sessão expirada. Faça login novamente.' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const { topic, farm, groupPhoto, type, classification, objective, programmaticContent, attachments, fixationSurvey, requireSelfie } = body;

    // 1. Validação estrita da foto em grupo (se enviada)
    let validatedGroupPhoto: string | null = null;
    if (typeof groupPhoto === 'string' && groupPhoto.trim().length > 0) {
      const imgValidation = validateBase64Image(groupPhoto, 5 * 1024 * 1024);
      if (!imgValidation.valid) {
        return NextResponse.json({ success: false, error: imgValidation.error || 'Foto em grupo inválida.' }, { status: 400 });
      }
      validatedGroupPhoto = groupPhoto;
    }

    // 2. Sanitização e Validação por Magic Bytes dos Anexos
    const sanitizedAttachments: any[] = [];
    if (Array.isArray(attachments)) {
      for (let idx = 0; idx < Math.min(attachments.length, 10); idx++) {
        const att = attachments[idx];
        if (att && (att.fileData || att.fileName)) {
          const attValidation = validateAttachment(att);
          if (!attValidation.valid) {
            return NextResponse.json({ 
              success: false, 
              error: `Erro no anexo ${idx + 1}: ${attValidation.error}` 
            }, { status: 400 });
          }
          sanitizedAttachments.push({
            fileName: String(att.fileName || `anexo_${idx+1}`).slice(0, 100),
            displayName: String(att.displayName || att.fileName || `Anexo ${idx+1}`).slice(0, 100),
            description: att.description ? String(att.description).slice(0, 500).trim() : null,
            mimeType: attValidation.detectedMime || String(att.mimeType || 'application/pdf').slice(0, 50),
            fileSize: Number(att.fileSize) || 0,
            fileData: typeof att.fileData === 'string' ? att.fileData : '',
            pageCount: Number(att.pageCount) || 1,
            order: typeof att.order === 'number' ? att.order : idx
          });
        }
      }
    }

    const weeklyTablesReady = await ensureDdsScheduleTables();
    // Serializa criações por organizador: duas abas não podem ultrapassar o limite de salas.
    // Nenhuma sala existente é encerrada automaticamente.
    const newMeeting = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${sessionUser.id}))::text AS locked`;
      const activeCount = await tx.meeting.count({
        // DDS de temas e comunicados do DDS Semanal não contam no limite de salas ao vivo.
        where: { organizerId: sessionUser.id, status: 'LIVE', ...manualRoomsOnly(weeklyTablesReady) }
      });
      if (activeCount >= MAX_LIVE_ROOMS) return null;
      return tx.meeting.create({
      data: {
        topic: String(topic || 'DDS de Segurança').slice(0, 200).trim(),
        farm: String(farm || 'Unidade Operacional').slice(0, 150).trim(),
        type: type === 'REMOTE' ? 'REMOTE' : 'PRESENTIAL',
        classification: (classification === 'Treinamento' || classification === 'Campanha') ? classification : 'DDS',
        objective: objective ? String(objective).slice(0, 1000).trim() : null,
        programmaticContent: programmaticContent ? String(programmaticContent).slice(0, 3000).trim() : null,
        status: 'LIVE',
        organizerId: sessionUser.id,
        companyId: sessionUser.companyId || null,
        groupPhoto: validatedGroupPhoto,
        attachments: sanitizedAttachments.length > 0 ? {
          create: sanitizedAttachments
        } : undefined
      },
      include: {
        attendees: true,
        attachments: {
          orderBy: { order: 'asc' }
        }
      }
      });
    });

    if (!newMeeting) {
      return NextResponse.json({
        success: false,
        error: `Limite de ${MAX_LIVE_ROOMS} salas simultâneas atingido. Encerre uma sala ativa para abrir outra.`
      }, { status: 409 });
    }

    logSecurityEvent('ADMIN_ACTION', {
      userId: sessionUser.id,
      reason: `MEETING_CREATED: ${newMeeting.id} (${newMeeting.topic})`
    });

    // Pesquisa de fixação ao final da lista: padrão ligada em DDS e desligada em Treinamento/Campanha;
    // a sala pode nascer com a escolha própria.
    let surveyEnabled = surveyDefaultFor(newMeeting.classification);
    if (typeof fixationSurvey === 'boolean') {
      try { await setMeetingSurvey(newMeeting.id, fixationSurvey); surveyEnabled = fixationSurvey; }
      catch (e) { console.warn('Não foi possível gravar a pesquisa da nova sala:', e); }
    }

    // Foto obrigatória: a sala pode nascer com a escolha própria; sem ela, segue a empresa.
    if (typeof requireSelfie === 'boolean') {
      try { await setMeetingSelfie(newMeeting.id, requireSelfie); }
      catch (e) { console.warn('Não foi possível gravar a opção de foto da nova sala:', e); }
    }
    const [createdWithPolicy] = await withSelfiePolicy([newMeeting]);

    return NextResponse.json({ success: true, meeting: { ...createdWithPolicy, fixationSurvey: surveyEnabled } });

  } catch (error) {
    console.error("Erro no POST /api/reuniao:", error);
    return NextResponse.json({ success: false, error: 'Erro ao criar nova reunião' }, { status: 500 });
  }
}

// 3. PUT: Atualiza a reunião (anexa foto em grupo, sincroniza anexos ou encerra a reunião com congelamento SHA-256)
export async function PUT(req: Request) {
  try {
    const sessionUser = await getAuthenticatedUser(req);
    if (!sessionUser) {
      logSecurityEvent('UNAUTHORIZED_ACCESS', { path: 'PUT /api/reuniao', reason: 'NO_SESSION' });
      return NextResponse.json({ success: false, error: 'Sessão expirada. Faça login novamente.' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const { 
      action, meetingId, groupPhoto, status, createdAt, endedAt, 
      instructorName, classification, objective, programmaticContent, attachments 
    } = body;

    // --- RECURSO: PURGA MANUAL IMEDIATA SOB DEMANDA ---
    if (action === 'purge_operational_data' && meetingId) {
      const purged = await purgeMeetingOperationalDataImmediate(meetingId, sessionUser.id);
      if (purged) {
        return NextResponse.json({ success: true, message: 'Dados operacionais (fotos e assinaturas) purgados com sucesso da nuvem.' });
      }
      return NextResponse.json({ success: false, error: 'Reunião não elegível para purga ou não autorizada.' }, { status: 400 });
    }

    if (!meetingId) {
      // Encerramento deve sempre identificar uma sala específica.
      // Evita que uma chamada sem ID encerre acidentalmente as três salas.
      return NextResponse.json({
        success: false,
        error: 'Informe o ID da sala que deseja encerrar.'
      }, { status: 400 });
    }

    // PROTEÇÃO IDOR: Confirma se a reunião pertence ao organizador autenticado
    // O encerramento não precisa carregar fotos, assinaturas ou anexos em base64.
    // Buscar esses dados em toda requisição causava lentidão e timeouts em salas grandes.
    const existingMeeting = await prisma.meeting.findUnique({
      where: { id: meetingId },
      select: {
        id: true,
        organizerId: true,
        companyId: true,
        status: true,
        attendanceCollectionOpen: true
      }
    });

    if (!existingMeeting) {
      return NextResponse.json({ success: false, error: 'Reunião não encontrada' }, { status: 404 });
    }

    const isCompanyAdminForMeeting = Boolean(
      sessionUser.role === 'COMPANY_ADMIN' &&
      sessionUser.companyId &&
      existingMeeting.companyId &&
      sessionUser.companyId === existingMeeting.companyId
    );
    const isAuthorized =
      existingMeeting.organizerId === sessionUser.id ||
      sessionUser.role === 'SUPER_ADMIN' ||
      ((action === 'end_meeting' || action === 'remove_attendee' || action === 'set_fixation_survey' || action === 'set_selfie_requirement') && isCompanyAdminForMeeting);
    if (!isAuthorized) {
      logSecurityEvent('FORBIDDEN_ACCESS', {
        userId: sessionUser.id,
        path: `PUT /api/reuniao (${meetingId})`,
        reason: 'IDOR_ATTEMPT_ON_UPDATE'
      });
      return NextResponse.json({ success: false, error: 'Você não tem permissão para alterar esta reunião.' }, { status: 403 });
    }

    // Reabertura controlada: o DDS permanece ENDED e fora das salas ao vivo.
    if (action === 'reopen_attendance' || action === 'close_attendance_collection') {
      if (existingMeeting.status !== 'ENDED') {
        return NextResponse.json({ success: false, error: 'A coleta complementar só pode ser controlada em um DDS encerrado.' }, { status: 409 });
      }

      const result = await prisma.$transaction(async tx => {
        await tx.$queryRawUnsafe('SELECT 1 AS lock_acquired FROM pg_advisory_xact_lock(hashtext($1))', meetingId);
        const current = await tx.meeting.findUnique({
          where: { id: meetingId },
          include: {
            attendees: { orderBy: { createdAt: 'asc' }, select: { id: true, name: true, cpf: true } },
            attachments: { orderBy: { order: 'asc' }, select: { id: true, fileName: true } }
          }
        });
        if (!current || current.status !== 'ENDED') return { error: 'O DDS não está mais encerrado.' };

        if (action === 'reopen_attendance') {
          if (current.attendanceCollectionOpen) return { error: 'A lista já está aberta para assinaturas.' };
          await tx.meeting.update({ where: { id: meetingId }, data: { attendanceCollectionOpen: true, documentHash: null } });
          await tx.attendanceCollectionWindow.create({ data: { meetingId, openedById: sessionUser.id } });
          return { success: true };
        }

        if (!current.attendanceCollectionOpen) return { error: 'A lista não está aberta para coleta complementar.' };
        const crypto = await import('crypto');
        const endTimestamp = current.endedAt ? current.endedAt.toISOString() : new Date().toISOString();
        const rawDigest = [meetingId, current.topic || '', current.createdAt?.toISOString() || '', endTimestamp,
          current.attendees.map((a: any) => [a.id, a.name, a.cpf].join(':')).join(';'),
          current.attachments.map((att: any) => [att.id, att.fileName].join(':')).join(';')].join('|');
        const documentHash = crypto.createHash('sha256').update(rawDigest).digest('hex');
        await tx.meeting.update({ where: { id: meetingId }, data: { attendanceCollectionOpen: false, documentHash } });
        await tx.attendanceCollectionWindow.updateMany({ where: { meetingId, closedAt: null }, data: { closedAt: new Date() } });
        return { success: true };
      });

      if (!('success' in result) || !result.success) return NextResponse.json({ success: false, error: 'error' in result ? result.error : 'Não foi possível atualizar a coleta.' }, { status: 409 });
      logSecurityEvent('ADMIN_ACTION', { userId: sessionUser.id, reason: action === 'reopen_attendance' ? 'ATTENDANCE_COLLECTION_REOPENED: ' + meetingId : 'ATTENDANCE_COLLECTION_CLOSED: ' + meetingId });
      return NextResponse.json({ success: true, message: action === 'reopen_attendance' ? 'Lista reaberta para novas assinaturas.' : 'Coleta complementar encerrada e ata atualizada.' });
    }

    // Liga/desliga a pesquisa de fixação desta sala (vale também com a lista aberta).
    if (action === 'set_fixation_survey') {
      if (typeof body.enabled !== 'boolean') {
        return NextResponse.json({ success: false, error: 'Informe se a pesquisa fica ligada ou desligada.' }, { status: 400 });
      }
      await setMeetingSurvey(meetingId, body.enabled);
      logSecurityEvent('ADMIN_ACTION', {
        userId: sessionUser.id,
        reason: `FIXATION_SURVEY_${body.enabled ? 'ON' : 'OFF'}: ${meetingId}`
      });
      return NextResponse.json({
        success: true,
        meetingId,
        fixationSurvey: body.enabled,
        effective: await isSurveyEnabledForMeeting(meetingId),
        message: body.enabled ? 'Pesquisa de fixação ligada para esta lista.' : 'Pesquisa de fixação desligada para esta lista.'
      });
    }

    // Foto obrigatória ou não nesta sala (true/false; null = volta a seguir a empresa).
    if (action === 'set_selfie_requirement') {
      const value = body.requireSelfie;
      if (value !== null && typeof value !== 'boolean') {
        return NextResponse.json({ success: false, error: 'Informe se a foto é obrigatória.' }, { status: 400 });
      }
      await setMeetingSelfie(meetingId, value);
      const [policy] = await withSelfiePolicy([{ id: meetingId, companyId: existingMeeting.companyId }]);
      logSecurityEvent('ADMIN_ACTION', {
        userId: sessionUser.id,
        reason: `SELFIE_REQUIREMENT_${value === null ? 'COMPANY' : value ? 'ON' : 'OFF'}: ${meetingId}`
      });
      return NextResponse.json({
        success: true,
        meetingId,
        requireSelfie: policy.requireSelfie,
        companyRequireSelfie: policy.companyRequireSelfie,
        selfieOverride: policy.selfieOverride,
        message: policy.requireSelfie
          ? 'Foto obrigatória nesta lista de presença.'
          : 'Foto dispensada: a lista pede só a assinatura.'
      });
    }

    // Exclusão de uma assinatura da lista de presença (assinatura indevida, duplicada ou de teste).
    // Usa o mesmo bloqueio das assinaturas; num DDS já fechado, a integridade da ata é recalculada.
    if (action === 'remove_attendee') {
      const attendanceId = typeof body.attendanceId === 'string' ? body.attendanceId : '';
      if (!attendanceId) {
        return NextResponse.json({ success: false, error: 'Informe a assinatura que deseja excluir.' }, { status: 400 });
      }
      const result = await prisma.$transaction(async tx => {
        await tx.$queryRawUnsafe('SELECT 1 AS lock_acquired FROM pg_advisory_xact_lock(hashtext($1))', meetingId);
        const target = await tx.attendance.findFirst({
          where: { id: attendanceId, meetingId },
          select: { id: true, name: true }
        });
        if (!target) return { error: 'Assinatura não encontrada nesta lista.' };
        await tx.attendance.delete({ where: { id: target.id } });

        const current = await tx.meeting.findUnique({
          where: { id: meetingId },
          select: {
            id: true, topic: true, createdAt: true, endedAt: true, status: true, attendanceCollectionOpen: true,
            attendees: { orderBy: { createdAt: 'asc' }, select: { id: true, name: true, cpf: true } },
            attachments: { orderBy: { order: 'asc' }, select: { id: true, fileName: true } }
          }
        });
        if (current && current.status === 'ENDED' && !current.attendanceCollectionOpen) {
          const documentHash = computeDocumentHash(current, current.endedAt || new Date());
          await tx.meeting.update({ where: { id: meetingId }, data: { documentHash } });
        }
        return { success: true as const, name: target.name, remaining: current?.attendees.length ?? 0 };
      });

      if (!('success' in result)) {
        return NextResponse.json({ success: false, error: result.error }, { status: 404 });
      }
      logSecurityEvent('ADMIN_ACTION', {
        userId: sessionUser.id,
        reason: `ATTENDANCE_REMOVED: ${attendanceId} (${result.name}) from ${meetingId}`
      });
      return NextResponse.json({
        success: true,
        attendanceId,
        remaining: result.remaining,
        message: `Assinatura de ${result.name} excluída da lista.`
      }, { headers: { 'Cache-Control': 'no-store' } });
    }

    // Repetir uma solicitação de encerramento não altera a coleta complementar
    // de um DDS que já estava encerrado.
    if (action === 'end_meeting' && existingMeeting.status === 'ENDED') {
      return NextResponse.json({
        success: true,
        meeting: { id: existingMeeting.id, status: 'ENDED' },
        message: 'Este DDS já estava encerrado.'
      });
    }

    // Caminho dedicado e leve: encerra primeiro, sem depender da geração do PDF
    // ou de retornar fotos, assinaturas e evidências pesadas para o navegador.
    if (action === 'end_meeting') {
      const closed = await prisma.$transaction(async tx => {
        // A consulta retorna um inteiro, não o tipo PostgreSQL void, que o Prisma
        // pode falhar ao desserializar. Mantém o mesmo lock das assinaturas.
        await tx.$queryRawUnsafe('SELECT 1 AS lock_acquired FROM pg_advisory_xact_lock(hashtext($1))', meetingId);
        const current = await tx.meeting.findUnique({
          where: { id: meetingId },
          select: {
            id: true,
            status: true,
            topic: true,
            createdAt: true,
            endedAt: true,
            attendees: {
              select: { id: true, name: true, cpf: true },
              orderBy: { createdAt: 'asc' }
            },
            attachments: {
              select: { id: true, fileName: true },
              orderBy: { order: 'asc' }
            }
          }
        });
        if (!current) throw new Error('Reunião não encontrada durante o encerramento.');
        if (current.status === 'ENDED') {
          return { id: current.id, status: 'ENDED', endedAt: current.endedAt };
        }

        const endedAt = new Date();
        const crypto = await import('crypto');
        const digest = [
          meetingId,
          current.topic || '',
          current.createdAt?.toISOString() || '',
          endedAt.toISOString(),
          current.attendees.map(a => [a.id, a.name, a.cpf].join(':')).join(';'),
          current.attachments.map(att => [att.id, att.fileName].join(':')).join(';')
        ].join('|');
        const documentHash = crypto.createHash('sha256').update(digest).digest('hex');

        return tx.meeting.update({
          where: { id: meetingId },
          data: { status: 'ENDED', endedAt, attendanceCollectionOpen: false, documentHash },
          select: { id: true, status: true, endedAt: true }
        });
      });

      logSecurityEvent('ADMIN_ACTION', {
        userId: sessionUser.id,
        reason: `MEETING_ENDED: ${meetingId}`
      });
      return NextResponse.json({
        success: true,
        meeting: closed,
        message: 'DDS encerrado. A ata permanece disponível no histórico.'
      }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (existingMeeting.status === 'ENDED' && existingMeeting.attendanceCollectionOpen) {
      return NextResponse.json({
        success: false,
        error: 'Finalize a coleta complementar antes de editar os dados da reunião.'
      }, { status: 409 });
    }

    // Lista fechada e assinada: tema, conteúdo, datas e anexos só mudam pela retificação,
    // que guarda a original e pede nova assinatura. Foto da equipe continua livre.
    if (existingMeeting.status === 'ENDED') {
      const signed = await prisma.meeting.findUnique({
        where: { id: meetingId },
        select: {
          createdAt: true, endedAt: true, instructorName: true, classification: true, objective: true, programmaticContent: true,
          attachments: { orderBy: { order: 'asc' }, select: { id: true, fileName: true, displayName: true, description: true, fileData: Array.isArray(attachments) } },
          _count: { select: { attendees: true } }
        }
      });
      if (signed && signed._count.attendees > 0 && changesSignedContent(signed, body)) {
        return NextResponse.json({
          success: false, code: 'RECTIFICATION_REQUIRED',
          error: 'Esta lista já foi assinada e encerrada. Para mudar os dados, use Configurações → Retificar lista de presença.'
        }, { status: 409 });
      }
    }

    const updateData: any = {};
    if (action === 'end_meeting') {
      updateData.status = 'ENDED';
      updateData.attendanceCollectionOpen = false;
    }

    if (status) updateData.status = status;
    if (groupPhoto !== undefined) {
      if (groupPhoto === null || groupPhoto === '') {
        updateData.groupPhoto = null;
      } else if (typeof groupPhoto === 'string') {
        const imgValidation = validateBase64Image(groupPhoto, 5 * 1024 * 1024);
        if (!imgValidation.valid) {
          return NextResponse.json({ success: false, error: imgValidation.error || 'Foto em grupo inválida.' }, { status: 400 });
        }
        updateData.groupPhoto = groupPhoto;
      }
    }
    if (createdAt) updateData.createdAt = new Date(createdAt);
    if (endedAt !== undefined) updateData.endedAt = endedAt ? new Date(endedAt) : null;
    if (instructorName !== undefined) updateData.instructorName = instructorName;
    if (classification !== undefined) updateData.classification = (classification === 'Treinamento' || classification === 'Campanha') ? classification : 'DDS';
    if (objective !== undefined) updateData.objective = objective ? String(objective).slice(0, 1000).trim() : null;
    if (programmaticContent !== undefined) {
      updateData.programmaticContent = programmaticContent ? String(programmaticContent).slice(0, 3000).trim() : null;
    }

    // Se nenhum status específico foi passado e não é apenas foto/anexos, o padrão é encerrar (ENDED)
    const isJustEditing = !status && groupPhoto === undefined && attachments === undefined && 
      (instructorName !== undefined || classification !== undefined || objective !== undefined || programmaticContent !== undefined || createdAt || endedAt !== undefined);
    if (!status && groupPhoto === undefined && attachments === undefined && !isJustEditing) {
      updateData.status = 'ENDED';
    }

    // Ao encerrar o DDS, fecha a coleta. O hash será calculado dentro da transação
    // após obter o mesmo bloqueio usado pelas APIs de assinatura.
    if (status === 'ENDED' || updateData.status === 'ENDED') {
      updateData.attendanceCollectionOpen = false;
    }

    // Sincroniza anexos se fornecidos preservando fileData se já existirem
    if (Array.isArray(attachments)) {
      const savedAttachments = await prisma.meetingAttachment.findMany({
        where: { meetingId },
        select: { id: true, fileData: true }
      });
      const existingMap = new Map(savedAttachments.map(a => [a.id, a.fileData]));

      const sanitizedPutAttachments: any[] = [];
      for (let idx = 0; idx < Math.min(attachments.length, 10); idx++) {
        const att = attachments[idx];
        if (att) {
          const fileData = att.fileData || (att.id ? existingMap.get(att.id) || '' : '');
          if (fileData) {
            const attValidation = validateAttachment({ ...att, fileData });
            if (!attValidation.valid) {
              return NextResponse.json({ 
                success: false, 
                error: `Erro no anexo ${idx + 1}: ${attValidation.error}` 
              }, { status: 400 });
            }
          }
          sanitizedPutAttachments.push({
            id: att.id && !att.id.startsWith('local_') ? att.id : undefined,
            meetingId,
            fileName: String(att.fileName || `anexo_${idx+1}`).replace(/[/\\?%*:|"<>]/g, '').slice(0, 100),
            displayName: String(att.displayName || att.fileName || `Anexo ${idx+1}`).slice(0, 100),
            description: att.description ? String(att.description).slice(0, 500).trim() : null,
            mimeType: String(att.mimeType || 'application/pdf').slice(0, 50),
            fileSize: Number(att.fileSize) || 0,
            fileData,
            pageCount: Number(att.pageCount) || 1,
            order: typeof att.order === 'number' ? att.order : idx
          });
        }
      }

      await prisma.meetingAttachment.deleteMany({
        where: { meetingId }
      });
      if (sanitizedPutAttachments.length > 0) {
        await prisma.meetingAttachment.createMany({
          data: sanitizedPutAttachments
        });
      }
    }

    const updated = await prisma.$transaction(async tx => {
      if (updateData.status === 'ENDED') {
        await tx.$queryRawUnsafe('SELECT 1 AS lock_acquired FROM pg_advisory_xact_lock(hashtext($1))', meetingId);
        const current = await tx.meeting.findUnique({
          where: { id: meetingId },
          include: {
            attendees: { select: { id: true, name: true, cpf: true } },
            attachments: { select: { id: true, fileName: true } }
          }
        });
        if (!current) throw new Error('Reunião não encontrada durante o encerramento.');
        const crypto = await import('crypto');
        const finalEndedAt = updateData.endedAt ? new Date(updateData.endedAt) : (current.endedAt || new Date());
        const rawDigest = [
          meetingId,
          current.topic || '',
          current.createdAt?.toISOString() || '',
          finalEndedAt.toISOString(),
          current.attendees.map((a: any) => [a.id, a.name, a.cpf].join(':')).join(';'),
          current.attachments.map((att: any) => [att.id, att.fileName].join(':')).join(';')
        ].join('|');
        updateData.endedAt = finalEndedAt;
        updateData.documentHash = crypto.createHash('sha256').update(rawDigest).digest('hex');
      }
      return tx.meeting.update({
      where: { id: meetingId },
      data: updateData,
      select: {
        id: true,
        topic: true,
        farm: true,
        type: true,
        classification: true,
        objective: true,
        programmaticContent: true,
        groupPhoto: true,
        status: true,
        attendanceCollectionOpen: true,
        documentHash: true,
        createdAt: true,
        endedAt: true,
        instructorName: true,
        organizerId: true,
        companyId: true,
        organizer: {
          select: { name: true, position: true, company: true }
        },
        attendees: {
          select: {
            id: true,
            name: true,
            cpf: true,
            selfie: true,
            createdAt: true,
            leftAt: true,
            exitReason: true
          },
          orderBy: { createdAt: 'desc' }
        },
        attachments: {
          select: {
            id: true,
            fileName: true,
            displayName: true,
            description: true,
            mimeType: true,
            fileSize: true,
            pageCount: true,
            order: true,
            createdAt: true
          },
          orderBy: { order: 'asc' }
        }
      }
      });
    });

    logSecurityEvent('ADMIN_ACTION', {
      userId: sessionUser.id,
      reason: `MEETING_UPDATED: ${meetingId} (Status: ${updated.status})`
    });

    const updatedSurvey = await meetingSurveyEnabled(meetingId, updated.classification);
    const [updatedWithPolicy] = await withSelfiePolicy([updated]);
    return NextResponse.json({
      success: true,
      meeting: { ...updatedWithPolicy, fixationSurvey: updatedSurvey },
      message: 'DDS atualizado com sucesso'
    });

  } catch (error) {
    console.error("Erro no PUT /api/reuniao:", error);
    return NextResponse.json({ success: false, error: 'Erro ao atualizar reunião' }, { status: 500 });
  }
}

// 4. DELETE: Exclui reuniões específicas (Com proteção estrita de autorização IDOR)
export async function DELETE(req: Request) {
  try {
    const sessionUser = await getAuthenticatedUser(req);
    if (!sessionUser) {
      logSecurityEvent('UNAUTHORIZED_ACCESS', { path: 'DELETE /api/reuniao', reason: 'NO_SESSION' });
      return NextResponse.json({ success: false, error: 'Sessão expirada. Faça login novamente.' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const { meetingIds } = body;

    if (!meetingIds || !Array.isArray(meetingIds) || meetingIds.length === 0) {
      return NextResponse.json({ success: false, error: 'Nenhum ID de reunião fornecido para exclusão' }, { status: 400 });
    }

    // Filtra para garantir que o usuário só consiga deletar reuniões das quais é DONO
    const meetingsToDelete = await prisma.meeting.findMany({
      where: {
        id: { in: meetingIds },
        ...(sessionUser.role === 'SUPER_ADMIN' ? {} : { organizerId: sessionUser.id })
      },
      select: { id: true }
    });

    const authorizedIds = meetingsToDelete.map((m: any) => m.id);

    if (authorizedIds.length === 0) {
      logSecurityEvent('FORBIDDEN_ACCESS', {
        userId: sessionUser.id,
        path: 'DELETE /api/reuniao',
        reason: 'IDOR_ATTEMPT_ON_DELETE'
      });
      return NextResponse.json({ success: false, error: 'Nenhuma reunião elegível ou autorizada para exclusão.' }, { status: 403 });
    }

    // Deleta anexos vinculados
    await prisma.meetingAttachment.deleteMany({
      where: { meetingId: { in: authorizedIds } }
    }).catch(() => {});

    // Deleta presenças (attendees)
    await prisma.attendance.deleteMany({
      where: { meetingId: { in: authorizedIds } }
    });

    // Deleta as reuniões autorizadas
    await prisma.meeting.deleteMany({
      where: { id: { in: authorizedIds } }
    });

    logSecurityEvent('ADMIN_ACTION', {
      userId: sessionUser.id,
      reason: `MEETINGS_DELETED: ${authorizedIds.join(',')}`
    });

    return NextResponse.json({ 
      success: true, 
      message: `${authorizedIds.length} DDS excluído(s) com sucesso.` 
    });

  } catch (error) {
    console.error('Erro no DELETE /api/reuniao:', error);
    return NextResponse.json({ success: false, error: 'Erro ao excluir reuniões' }, { status: 500 });
  }
}

// Suporte a PATCH seguro utilizando as mesmas validações e regras de autorização do PUT
export { PUT as PATCH };
