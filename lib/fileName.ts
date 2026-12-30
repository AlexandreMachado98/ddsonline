const MAX_TOPIC = 40;
const CONNECTIVES = /-(?:a|o|e|as|os|de|da|do|das|dos|em|na|no|nas|nos|com|para|por|um|uma|ao|que|ou)$/i;

const slug = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/**
 * Tema curto para nome de arquivo: sem acentos, sem o "DDS" do começo e com no máximo 40 caracteres.
 * Corta entre as partes do tema ("Título – subtítulo") e nunca no meio de uma palavra.
 */
export function shortTopic(topic: string | null | undefined, fallback = 'Sem-tema'): string {
  let text = (topic ?? '').trim();
  // Tema todo em maiúsculas fica em minúsculas: mais fácil de ler na pasta de downloads.
  if (text === text.toUpperCase()) text = text.toLowerCase();
  const parts = text
    .split(/\s+[-–—|/]+\s+|[:;.!?]+(?:\s+|$)|\n+/)
    .map(slug)
    .filter(Boolean);
  if (parts.length > 1 && /^dds$/i.test(parts[0])) parts.shift();
  if (!parts.length) return fallback;
  parts[0] = parts[0].replace(/^dds-(?=.)/i, '');

  let name = parts[0];
  if (name.length > MAX_TOPIC) {
    const cut = name.slice(0, MAX_TOPIC + 1);
    name = cut.includes('-') ? cut.slice(0, cut.lastIndexOf('-')) : name.slice(0, MAX_TOPIC);
    while (CONNECTIVES.test(name)) name = name.replace(CONNECTIVES, '');
  } else {
    for (const part of parts.slice(1)) {
      if (name.length + 1 + part.length > MAX_TOPIC) break;
      name += `-${part}`;
    }
  }
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Nome do PDF da lista: DDS_2026-12-30_Limites-de-velocidade.pdf, com a data em que o DDS foi feito. */
export function ddsPdfName(topic: string | null | undefined, date: number | string | Date | null | undefined, revision?: number | null): string {
  let day = new Date(date || Date.now());
  if (Number.isNaN(day.getTime())) day = new Date();
  const iso = [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-');
  return `DDS_${iso}_${shortTopic(topic)}${revision ? `_Retificada-${revision}` : ''}.pdf`;
}
