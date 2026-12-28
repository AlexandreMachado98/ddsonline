// lib/signedContent.ts
// Diz se um pedido de edição muda o que os participantes assinaram.

type Attachment = { id?: string | null; fileName?: string | null; displayName?: string | null; description?: string | null; fileData?: string | null };
type Signed = {
  createdAt: Date; endedAt: Date | null; instructorName: string | null; classification: string | null;
  objective: string | null; programmaticContent: string | null; attachments: Attachment[];
};

const text = (v: unknown) => (v == null ? '' : String(v).replace(/\r\n/g, '\n').trim());
// Os formulários trabalham em minutos.
const minute = (v: unknown) => (v ? Math.floor(new Date(v as string).getTime() / 60000) : null);
const attachmentKey = (a: Attachment) => [a.id || '', text(a.displayName || a.fileName), text(a.description)].join('\u0000');

export function changesSignedContent(signed: Signed, body: Record<string, unknown>): boolean {
  // Voltar a lista para "ao vivo" abriria caminho para editar sem registro.
  if (body.status && body.status !== 'ENDED') return true;
  if (body.createdAt && minute(body.createdAt) !== minute(signed.createdAt)) return true;
  if (body.endedAt !== undefined && minute(body.endedAt) !== minute(signed.endedAt)) return true;
  for (const field of ['instructorName', 'objective', 'programmaticContent'] as const) {
    if (body[field] !== undefined && text(body[field]) !== text(signed[field])) return true;
  }
  if (body.classification !== undefined && text(body.classification) !== text(signed.classification || 'DDS')) {
    // O formulário do Histórico não conhece "Comunicado" e pode devolver outro valor: também é mudança.
    return true;
  }
  if (Array.isArray(body.attachments)) {
    const next = (body.attachments as Attachment[]).filter(Boolean);
    const saved = new Set(signed.attachments.map(a => a.id));
    if (next.some(a => !a.id || !saved.has(a.id))) return true;
    const files = new Map(signed.attachments.map(a => [a.id, a.fileData || '']));
    if (next.some(a => a.fileData && a.fileData !== files.get(a.id))) return true;
    if (next.map(attachmentKey).join('\u0001') !== signed.attachments.map(attachmentKey).join('\u0001')) return true;
  }
  return false;
}
