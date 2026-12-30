// lib/rectification.ts
// Regras da retificação de listas assinadas (sem banco, para poder testar).
//
// Uma assinatura só vale para a versão que a pessoa viu. Depois de uma retificação,
// quem assinou antes fica PENDENTE até confirmar a versão nova; a assinatura antiga
// continua valendo apenas no PDF da versão em que foi feita.

export type SignatureStatus = 'CURRENT' | 'CONFIRMED' | 'PENDING';

export type RectificationEdit = {
  id: string;
  createdAt: Date | string;
  userId?: string | null;
  userName: string;
  reason?: string | null;
  changes: { field: string; label: string; before: string | null; after: string | null }[];
};
export type Reconfirmation = { editLogId: string; attendanceId: string; signature: string; createdAt: Date | string };

export type RectificationInfo = {
  revision: number;
  rectifiedAt: string;
  rectifiedBy: string;
  reason: string | null;
  changes: RectificationEdit['changes'];
  confirmed: number;
  pending: number;
  /** Código de integridade da lista original, quando ela foi guardada. */
  originalHash?: string | null;
};

export const MIN_REASON = 10;
export const MAX_REASON = 500;
export const LEGACY_REASON = 'Não informado (edição anterior à exigência de motivo)';

const time = (v: Date | string) => new Date(v).getTime();
const iso = (v: Date | string) => new Date(v).toISOString();
export const sortEdits = <E extends { createdAt: Date | string }>(edits: E[]): E[] =>
  [...edits].sort((a, b) => time(a.createdAt) - time(b.createdAt));

/** A pessoa já estava na lista quando esta retificação foi feita? */
export const signedBefore = (attendee: { createdAt: Date | string }, edit: { createdAt: Date | string }) =>
  time(attendee.createdAt) <= time(edit.createdAt);

/**
 * Troca a assinatura de cada participante pela que vale na versão atual (a última
 * retificação de `edits`). Pendentes saem sem assinatura.
 */
export function applyRectification<A extends { id: string; createdAt: Date | string; signature?: string | null }>(
  attendees: A[], edits: RectificationEdit[], confirmations: Reconfirmation[]
): { attendees: (A & { signatureStatus?: SignatureStatus; confirmedAt?: string })[]; rectification: RectificationInfo | null } {
  if (!edits.length) return { attendees, rectification: null };
  const last = sortEdits(edits)[edits.length - 1];
  const byAttendance = new Map(confirmations.filter(c => c.editLogId === last.id).map(c => [c.attendanceId, c]));
  let confirmed = 0, pending = 0;
  const resolved = attendees.map(a => {
    if (!signedBefore(a, last)) return { ...a, signatureStatus: 'CURRENT' as const };
    const c = byAttendance.get(a.id);
    if (c) { confirmed++; return { ...a, signature: c.signature, signatureStatus: 'CONFIRMED' as const, confirmedAt: iso(c.createdAt) }; }
    pending++;
    return { ...a, signature: '', signatureStatus: 'PENDING' as const };
  });
  return {
    attendees: resolved,
    rectification: {
      revision: edits.length, rectifiedAt: iso(last.createdAt), rectifiedBy: last.userName,
      reason: last.reason || null, changes: Array.isArray(last.changes) ? last.changes : [], confirmed, pending
    }
  };
}

/** A lista como estava logo antes da retificação `versionId`: só quem já tinha assinado. */
export function resolveVersion<A extends { id: string; createdAt: Date | string; signature?: string | null }>(
  versionId: string, attendees: A[], edits: RectificationEdit[], confirmations: Reconfirmation[]
) {
  const ordered = sortEdits(edits);
  const index = ordered.findIndex(e => e.id === versionId);
  if (index < 0) return null;
  return applyRectification(attendees.filter(a => signedBefore(a, ordered[index])), ordered.slice(0, index), confirmations);
}
