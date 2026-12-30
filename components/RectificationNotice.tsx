import Link from 'next/link';

/** Aviso no "Editar DDS": lista encerrada e assinada só muda pela retificação. */
export default function RectificationNotice({ meeting }: { meeting: { id?: string; status?: string; attendees?: unknown[] } | null }) {
  if (!meeting?.id || meeting.status !== 'ENDED' || !meeting.attendees?.length) return null;
  return (
    <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
      Esta lista já foi assinada e encerrada. Para mudar dados ou anexos, use{' '}
      <Link href={`/admin/configuracoes/editor-de-listas?id=${encodeURIComponent(meeting.id)}`} className="font-bold underline">Retificar lista de presença</Link>.
    </p>
  );
}
