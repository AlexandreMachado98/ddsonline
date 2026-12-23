// lib/ddsNotice.ts
// Regras dos comunicados do DDS Semanal. Funções puras, sem acesso a banco,
// para serem testadas isoladamente (tests/ddsNotice.test.cjs).
//
// Um comunicado (aviso, notícia ou treinamento importante) aparece no link fixo
// das programações escolhidas, junto com o tema do dia, sem substituí-lo.

export const NOTICE_KINDS = ['URGENTE', 'AVISO', 'TREINAMENTO'] as const;
export type NoticeKind = typeof NOTICE_KINDS[number];
export type NoticeState = 'SCHEDULED' | 'OPEN' | 'CLOSED';

export const NOTICE_KIND_LABEL: Record<NoticeKind, string> = {
  URGENTE: 'Comunicado urgente',
  AVISO: 'Comunicado',
  TREINAMENTO: 'Treinamento'
};

/** Classificação gravada no DDS (Meeting) do comunicado: aparece na ata, no Histórico e no BI. */
export const NOTICE_CLASSIFICATION: Record<NoticeKind, string> = {
  URGENTE: 'Comunicado',
  AVISO: 'Comunicado',
  TREINAMENTO: 'Treinamento'
};

export const MIN_NOTICE_HOURS = 1;
export const MAX_NOTICE_DAYS = 60;
export const MAX_NOTICE_ATTACHMENTS = 10;

const HOUR_MS = 60 * 60 * 1000;
const toDate = (value: Date | string) => (value instanceof Date ? value : new Date(value));

export function isNoticeKind(value: unknown): value is NoticeKind {
  return typeof value === 'string' && (NOTICE_KINDS as readonly string[]).includes(value);
}

/** Situação do comunicado num instante: agendado, aberto (aceita assinaturas) ou encerrado. */
export function getNoticeState(notice: { opensAt: Date | string; closesAt: Date | string }, now: Date): NoticeState {
  const t = now.getTime();
  if (t < toDate(notice.opensAt).getTime()) return 'SCHEDULED';
  if (t < toDate(notice.closesAt).getTime()) return 'OPEN';
  return 'CLOSED';
}

/** Valida o período do comunicado. Retorna a mensagem de erro ou null. */
export function validateNoticeWindow(opensAt: Date, closesAt: Date): string | null {
  if (Number.isNaN(opensAt.getTime())) return 'Informe a data e o horário de início.';
  if (Number.isNaN(closesAt.getTime())) return 'Informe a data e o horário de encerramento.';
  const span = closesAt.getTime() - opensAt.getTime();
  if (span < MIN_NOTICE_HOURS * HOUR_MS) return 'O comunicado precisa ficar disponível por pelo menos 1 hora.';
  if (span > MAX_NOTICE_DAYS * 24 * HOUR_MS) return `O comunicado pode ficar disponível por no máximo ${MAX_NOTICE_DAYS} dias.`;
  return null;
}

/** Ordem no link fixo: urgentes primeiro; depois os que encerram antes. */
export function sortNoticesForDisplay<T extends { kind: string; closesAt: Date | string }>(notices: T[]): T[] {
  const weight = (kind: string) => (kind === 'URGENTE' ? 0 : 1);
  return [...notices].sort((a, b) =>
    weight(a.kind) - weight(b.kind) || toDate(a.closesAt).getTime() - toDate(b.closesAt).getTime());
}

/** Local gravado no DDS do comunicado: as unidades das programações, sem repetir. */
export function noticeFarmLabel(farms: string[]): string {
  const unique = [...new Set(farms.map(f => f.trim()).filter(Boolean))];
  const label = unique.join(', ');
  return (label || 'Comunicado').slice(0, 150);
}

/** Alerta piscante no link: escolha do organizador ou, se não escolheu, ligado só no Urgente. */
export function noticeHighlighted(notice: { kind: string; highlight?: boolean | null }): boolean {
  return typeof notice.highlight === 'boolean' ? notice.highlight : notice.kind === 'URGENTE';
}
