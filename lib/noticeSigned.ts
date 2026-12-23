// lib/noticeSigned.ts
// Lembra, neste aparelho, quais comunicados já foram assinados, para o alerta
// piscante parar depois da assinatura. Fica no navegador (localStorage): outro
// celular continua vendo o alerta até assinar.

const KEY = 'dds-notices-signed';
const MAX = 200;

function read(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
  } catch { return []; }
}

export function signedNoticeMeetings(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  return new Set(read());
}

export function markNoticeMeetingSigned(meetingId: string) {
  if (typeof window === 'undefined' || !meetingId) return;
  try {
    const list = read().filter(id => id !== meetingId);
    list.push(meetingId);
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)));
  } catch { /* navegador sem armazenamento: o alerta só continua aparecendo */ }
}

export const NOTICE_ALERT_KINDS = ['URGENTE', 'AVISO', 'TREINAMENTO'] as const;
export type NoticeAlertKind = typeof NOTICE_ALERT_KINDS[number];
export function parseNoticeAlert(value: string | null): NoticeAlertKind | null {
  return value && (NOTICE_ALERT_KINDS as readonly string[]).includes(value) ? value as NoticeAlertKind : null;
}
