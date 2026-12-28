// app/api/reuniao/editor/route.ts
// Retificação de listas de presença (Configurações → Retificar lista).
// Muda tema, local, classificação, instrutor, datas, objetivo, conteúdo e anexos de uma
// lista fechada. As assinaturas antigas valem só para a versão em que foram feitas: na
// versão nova cada participante fica pendente até confirmar (/retificacao/<token>).
// Exige motivo. Cada retificação fica no histórico
// (MeetingEditLog) e, com a lista fechada, o código de integridade da ata é recalculado.
//
// GET ?q=&page=   → listas com assinaturas que o usuário pode editar
// GET ?id=        → dados da lista para edição (anexos, assinantes, histórico)
// GET ?id=&version=<histórico> → cópia da lista como estava antes daquela edição
//                                (a do 1º registro é a original, guardada intacta)
// PUT { meetingId, topic, farm, classification, instructorName, objective,
//       programmaticContent, createdAt, endedAt, reason, attachments? }
import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { getAuthenticatedUser, logSecurityEvent } from '@/lib/auth';
import { validateAttachment } from '@/lib/fileValidation';
import { computeDocumentHash } from '@/lib/ddsScheduleSync';
import { applyRectification, resolveVersion, MIN_REASON, MAX_REASON } from '@/lib/rectification';
import { loadRectifications } from '@/lib/rectificationServer';
import { EDITABLE_FIELDS, ensureMeetingEditLogTable, type EditableField, type FieldChange, type ListSnapshot } from '@/lib/meetingEditLog';

export const dynamic = 'force-dynamic';
const noStore = { 'Cache-Control': 'no-store, max-age=0' };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: noStore });

const PAGE_SIZE = 25;
const LIST_OPEN = 'Encerre a coleta de assinaturas antes de retificar esta lista.';
const CLASSIFICATIONS = ['DDS', 'Treinamento', 'Campanha', 'Comunicado'];

type User = NonNullable<Awaited<ReturnType<typeof getAuthenticatedUser>>>;
/** Mesmas regras do "Editar DDS" do Histórico: o organizador da lista ou o Super Admin. */
const ownerWhere = (user: User) => (user.role === 'SUPER_ADMIN' ? {} : { organizerId: user.id });
const canEdit = (user: User, meeting: { organizerId: string | null }) => user.role === 'SUPER_ADMIN' || meeting.organizerId === user.id;

const cleanText = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim().slice(0, max) : '');
const newToken = () => randomBytes(24).toString('base64url');
const asIso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export async function GET(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) return fail('Sessão expirada. Faça login novamente.', 401);
  const url = new URL(req.url);
  const id = url.searchParams.get('id');

  if (!id) {
    const q = (url.searchParams.get('q') || '').trim().slice(0, 100);
    const page = Math.max(0, Math.min(200, Number(url.searchParams.get('page')) || 0));
    const where: any = {
      ...ownerWhere(user),
      attendees: { some: {} },
      ...(q ? { OR: [{ topic: { contains: q, mode: 'insensitive' } }, { farm: { contains: q, mode: 'insensitive' } }, { instructorName: { contains: q, mode: 'insensitive' } }] } : {})
    };
    const rows = await prisma.meeting.findMany({
      where, orderBy: { createdAt: 'desc' }, skip: page * PAGE_SIZE, take: PAGE_SIZE + 1,
      select: {
        id: true, topic: true, farm: true, classification: true, status: true, createdAt: true, endedAt: true,
        attendanceCollectionOpen: true, _count: { select: { attendees: true } },
        weeklyTheme: { select: { id: true } }, weeklyNotice: { select: { id: true } }
      }
    });
    return NextResponse.json({
      success: true,
      hasMore: rows.length > PAGE_SIZE,
      lists: rows.slice(0, PAGE_SIZE).map(m => ({
        id: m.id, topic: m.topic, farm: m.farm, classification: m.classification, status: m.status,
        createdAt: m.createdAt, endedAt: m.endedAt, collectionOpen: m.attendanceCollectionOpen,
        signatures: m._count.attendees,
        origin: m.weeklyTheme ? 'weekly' : m.weeklyNotice ? 'notice' : 'room'
      }))
    }, { headers: noStore });
  }

  const meeting = await prisma.meeting.findUnique({
    where: { id },
    select: {
      id: true, topic: true, farm: true, classification: true, status: true, createdAt: true, endedAt: true,
      instructorName: true, objective: true, programmaticContent: true, organizerId: true, documentHash: true,
      attendanceCollectionOpen: true,
      organizer: { select: { name: true } },
      attendees: { orderBy: { createdAt: 'asc' }, select: { id: true, name: true, cpf: true, createdAt: true } },
      attachments: { orderBy: { order: 'asc' }, select: { id: true, fileName: true, displayName: true, description: true, mimeType: true, fileSize: true, fileData: true, pageCount: true, order: true } },
      weeklyTheme: { select: { id: true } }, weeklyNotice: { select: { id: true } }
    }
  });
  if (!meeting) return fail('Lista não encontrada.', 404);
  if (!canEdit(user, meeting)) return fail('Você não tem permissão para editar esta lista.', 403);

  const version = url.searchParams.get('version');
  if (version) {
    if (!(await ensureMeetingEditLogTable())) return fail('Histórico indisponível agora. Tente de novo.', 503);
    const entry = await prisma.meetingEditLog.findFirst({ where: { id: version, meetingId: id }, select: { snapshot: true, createdAt: true } });
    if (!entry?.snapshot) return fail('Versão não encontrada.', 404);
    // Cada versão sai só com as assinaturas feitas para ela.
    const [attendees, history] = await Promise.all([
      prisma.attendance.findMany({ where: { meetingId: id }, orderBy: { createdAt: 'asc' } }),
      loadRectifications(id)
    ]);
    const resolved = resolveVersion(version, attendees.map(({ quizProofHash: _p, ...a }) => a), history.edits, history.confirmations);
    if (!resolved) return fail('Versão não encontrada.', 404);
    return NextResponse.json({
      success: true, snapshot: entry.snapshot, savedAt: entry.createdAt, attendees: resolved.attendees,
      rectification: resolved.rectification ? { ...resolved.rectification, originalHash: history.originalHash } : null
    }, { headers: noStore });
  }

  let history: any[] = [];
  let attendees: any[] = meeting.attendees;
  let rectification: any = null;
  if (await ensureMeetingEditLogTable()) {
    history = await prisma.meetingEditLog.findMany({
      where: { meetingId: id }, orderBy: { createdAt: 'desc' }, take: 30,
      // A cópia (com os anexos) só é lida quando alguém pede o PDF daquela versão.
      select: { id: true, userName: true, reason: true, changes: true, createdAt: true }
    });
    // Registros com cópia guardada (os de antes desta função não têm).
    const withCopy = new Set((await prisma.meetingEditLog.findMany({
      where: { meetingId: id, NOT: { snapshot: { equals: Prisma.AnyNull } } }, select: { id: true }
    })).map(r => r.id));
    history = history.map(h => ({ ...h, hasSnapshot: withCopy.has(h.id) }));

    if (history.length) {
      const loaded = await loadRectifications(id);
      const resolved = applyRectification(meeting.attendees, loaded.edits, loaded.confirmations);
      attendees = resolved.attendees.map(({ id: aid, name, cpf, createdAt, signatureStatus, confirmedAt }: any) => ({ id: aid, name, cpf, createdAt, signatureStatus, confirmedAt }));
      // Edições antigas não têm link de confirmação: cria na primeira consulta.
      const latestId = loaded.edits[loaded.edits.length - 1].id;
      await prisma.meetingEditLog.updateMany({ where: { id: latestId, confirmToken: null }, data: { confirmToken: newToken() } });
      const latest = await prisma.meetingEditLog.findUnique({ where: { id: latestId }, select: { confirmToken: true } });
      rectification = { ...resolved.rectification, confirmToken: latest?.confirmToken || null };
    }
  }
  const { weeklyTheme, weeklyNotice, organizerId: _o, ...rest } = meeting;
  return NextResponse.json({
    success: true,
    meeting: { ...rest, attendees, rectification, origin: weeklyTheme ? 'weekly' : weeklyNotice ? 'notice' : 'room' },
    history
  }, { headers: noStore });
}

export async function PUT(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) return fail('Sessão expirada. Faça login novamente.', 401);
  const body = await req.json().catch(() => ({}));
  const meetingId = typeof body.meetingId === 'string' ? body.meetingId : '';
  if (!meetingId) return fail('Informe a lista que deseja editar.', 400);

  const existing = await prisma.meeting.findUnique({ where: { id: meetingId }, select: { organizerId: true, status: true, attendanceCollectionOpen: true } });
  if (!existing) return fail('Lista não encontrada.', 404);
  if (!canEdit(user, existing)) {
    logSecurityEvent('FORBIDDEN_ACCESS', { userId: user.id, path: `PUT /api/reuniao/editor (${meetingId})`, reason: 'IDOR_ATTEMPT_ON_LIST_EDITOR' });
    return fail('Você não tem permissão para editar esta lista.', 403);
  }

  // Com a lista aberta ainda dá para assinar por cima; retificação é para lista fechada.
  if (existing.status !== 'ENDED' || existing.attendanceCollectionOpen) return fail(LIST_OPEN, 409);

  // ---- Validação dos campos ----
  const reason = cleanText(body.reason, MAX_REASON);
  if (reason.length < MIN_REASON) return fail(`Informe o motivo da retificação (mínimo ${MIN_REASON} caracteres).`, 400);
  const topic = cleanText(body.topic, 200);
  if (topic.length < 2) return fail('Informe o tema (mínimo 2 caracteres).', 400);
  const farm = cleanText(body.farm, 150);
  if (!farm) return fail('Informe o local / unidade.', 400);
  const classification = CLASSIFICATIONS.includes(body.classification) ? body.classification : 'DDS';
  const instructorName = cleanText(body.instructorName, 100) || null;
  const objective = cleanText(body.objective, 1000) || null;
  const programmaticContent = cleanText(body.programmaticContent, 3000) || null;
  const createdAt = new Date(body.createdAt);
  if (!body.createdAt || Number.isNaN(createdAt.getTime())) return fail('Data de início inválida.', 400);
  let endedAt: Date | null = null;
  if (body.endedAt) {
    endedAt = new Date(body.endedAt);
    if (Number.isNaN(endedAt.getTime())) return fail('Data de encerramento inválida.', 400);
    if (endedAt < createdAt) return fail('O encerramento não pode ser antes do início.', 400);
  } else if (existing.status === 'ENDED') {
    return fail('Informe a data de encerramento da lista.', 400);
  }

  // ---- Anexos (opcional): itens salvos vêm só com id; novos, com o conteúdo ----
  type NewAtt = { fileName: string; displayName: string; description: string | null; mimeType: string; fileSize: number; fileData: string; pageCount: number; order: number };
  let attachmentPlan: { keep: { id: string; displayName: string; description: string | null; order: number }[]; create: NewAtt[] } | null = null;
  if (Array.isArray(body.attachments)) {
    if (body.attachments.length > 10) return fail('A lista aceita no máximo 10 anexos.', 400);
    const saved = await prisma.meetingAttachment.findMany({ where: { meetingId }, select: { id: true } });
    const savedIds = new Set(saved.map(a => a.id));
    attachmentPlan = { keep: [], create: [] };
    for (let idx = 0; idx < body.attachments.length; idx++) {
      const att = body.attachments[idx] || {};
      const displayName = String(att.displayName || att.fileName || `Anexo ${idx + 1}`).slice(0, 100);
      const description = att.description ? String(att.description).slice(0, 500).trim() : null;
      if (typeof att.id === 'string' && savedIds.has(att.id) && !att.fileData) {
        attachmentPlan.keep.push({ id: att.id, displayName, description, order: idx });
        continue;
      }
      const check = validateAttachment(att);
      if (!check.valid) return fail(`Anexo ${idx + 1}: ${check.error}`, 400);
      attachmentPlan.create.push({
        fileName: String(att.fileName).slice(0, 100), displayName, description,
        mimeType: check.detectedMime || String(att.mimeType || 'image/jpeg').slice(0, 50),
        fileSize: Number(att.fileSize) || Math.round(String(att.fileData).length * 0.75),
        fileData: att.fileData, pageCount: Number(att.pageCount) || 1, order: idx
      });
    }
  }

  // Sem o histórico não dá para guardar a versão anterior: nesse caso não edita.
  if (!(await ensureMeetingEditLogTable())) return fail('Não foi possível guardar a versão original agora. Nada foi alterado; tente de novo.', 503);

  const result = await prisma.$transaction(async tx => {
    // Mesmo bloqueio das assinaturas: ninguém assina no meio da edição.
    await tx.$queryRawUnsafe('SELECT 1 AS lock_acquired FROM pg_advisory_xact_lock(hashtext($1))', meetingId);
    const before = await tx.meeting.findUnique({
      where: { id: meetingId },
      select: {
        topic: true, farm: true, classification: true, instructorName: true, objective: true, programmaticContent: true,
        createdAt: true, endedAt: true, status: true, attendanceCollectionOpen: true, documentHash: true,
        attachments: { orderBy: { order: 'asc' }, select: { id: true, displayName: true, fileName: true, description: true, mimeType: true, fileSize: true, fileData: true, pageCount: true, order: true } }
      }
    });
    if (!before) return null;
    if (before.status !== 'ENDED' || before.attendanceCollectionOpen) return { open: true as const, changes: [] as FieldChange[] };
    // Cópia intacta da lista como está agora, guardada junto com o registro desta edição.
    const snapshot: ListSnapshot = {
      topic: before.topic, farm: before.farm, classification: before.classification, instructorName: before.instructorName,
      objective: before.objective, programmaticContent: before.programmaticContent,
      createdAt: before.createdAt.toISOString(), endedAt: asIso(before.endedAt), documentHash: before.documentHash,
      attachments: before.attachments.map(a => ({ fileName: a.fileName, displayName: a.displayName, description: a.description, mimeType: a.mimeType, fileSize: a.fileSize, fileData: a.fileData, pageCount: a.pageCount, order: a.order }))
    };

    const next: Record<EditableField, string | Date | null> = { topic, farm, classification, instructorName, objective, programmaticContent, createdAt, endedAt };
    const changes: FieldChange[] = [];
    for (const field of Object.keys(EDITABLE_FIELDS) as EditableField[]) {
      const b = before[field] instanceof Date ? asIso(before[field] as Date) : ((before[field] as string | null) ?? null);
      const a = next[field] instanceof Date ? asIso(next[field] as Date) : ((next[field] as string | null) ?? null);
      // Datas: compara no minuto (o formulário trabalha em minutos).
      const same = (field === 'createdAt' || field === 'endedAt')
        ? (b ? Math.floor(Date.parse(b) / 60000) : null) === (a ? Math.floor(Date.parse(a) / 60000) : null)
        : (b || null) === (a || null);
      if (!same) changes.push({ field, label: EDITABLE_FIELDS[field], before: b, after: a });
    }

    const data: any = {};
    for (const c of changes) data[c.field] = next[c.field as EditableField];

    if (attachmentPlan) {
      const keptIds = attachmentPlan.keep.map(k => k.id);
      const beforeNames = before.attachments.map(a => a.displayName || a.fileName);
      await tx.meetingAttachment.deleteMany({ where: { meetingId, id: { notIn: keptIds } } });
      for (const k of attachmentPlan.keep) {
        await tx.meetingAttachment.update({ where: { id: k.id }, data: { displayName: k.displayName, description: k.description, order: k.order } });
      }
      if (attachmentPlan.create.length) {
        await tx.meetingAttachment.createMany({ data: attachmentPlan.create.map(c => ({ ...c, meetingId })) });
      }
      const after = await tx.meetingAttachment.findMany({ where: { meetingId }, orderBy: { order: 'asc' }, select: { displayName: true, fileName: true } });
      const afterNames = after.map(a => a.displayName || a.fileName);
      if (beforeNames.join('\n') !== afterNames.join('\n') || attachmentPlan.create.length) {
        changes.push({ field: 'attachments', label: 'Anexos', before: beforeNames.join(', ') || null, after: afterNames.join(', ') || null });
      }
    }

    if (!changes.length) return { changes };

    if (Object.keys(data).length) await tx.meeting.update({ where: { id: meetingId }, data });

    // Lista fechada: recalcula o código de integridade com o tema/datas/anexos novos.
    const current = await tx.meeting.findUnique({
      where: { id: meetingId },
      select: {
        id: true, topic: true, createdAt: true, endedAt: true, status: true, attendanceCollectionOpen: true,
        attendees: { orderBy: { createdAt: 'asc' }, select: { id: true, name: true, cpf: true } },
        attachments: { orderBy: { order: 'asc' }, select: { id: true, fileName: true } }
      }
    });
    if (current && current.status === 'ENDED' && !current.attendanceCollectionOpen) {
      await tx.meeting.update({ where: { id: meetingId }, data: { documentHash: computeDocumentHash(current, current.endedAt || new Date()) } });
    }

    await tx.meetingEditLog.create({ data: { meetingId, userId: user.id, userName: user.name || 'Usuário', reason, confirmToken: newToken(), changes: changes as any, snapshot: snapshot as any } });
    return { changes };
  }, { timeout: 30000 });

  if (!result) return fail('Lista não encontrada.', 404);
  if ('open' in result) return fail(LIST_OPEN, 409);
  if (result.changes.length) {
    logSecurityEvent('ADMIN_ACTION', { userId: user.id, reason: `ATTENDANCE_LIST_RECTIFIED: ${meetingId} (${result.changes.map(c => c.field).join(',')})` });
  }
  return NextResponse.json({
    success: true,
    changed: result.changes.length,
    message: result.changes.length ? 'Lista retificada. Envie o link para os participantes confirmarem a nova versão.' : 'Nada mudou.'
  }, { headers: noStore });
}
