// lib/ddsFeedback.ts
// Pesquisa de fixação do DDS. Funções puras, sem acesso a banco,
// para serem testadas isoladamente (tests/ddsFeedback.test.cjs).
//
// Depois de assinar um DDS, o colaborador (com matrícula) responde sobre o
// ÚLTIMO DDS que ele mesmo assinou antes deste:
//   1. Qual foi o tema do DDS anterior? (múltipla escolha, corrigida no servidor)
//   2. Descreva com suas palavras o assunto abordado no tema. (texto obrigatório)
//   3. O que esse tema trouxe de positivo para o seu dia a dia? (respostas rápidas)

export const RECALL_DONT_REMEMBER = 'Não lembro';
export const MAX_RECALL_DISTRACTORS = 3;
export const MIN_DESCRIPTION_CHARS = 15;
export const MAX_DESCRIPTION_CHARS = 1000;

export const POSITIVE_OPTIONS = [
  'Mudei um jeito de trabalhar',
  'Passei a usar o EPI corretamente',
  'Aprendi algo novo',
  'Fiquei mais atento aos riscos',
  'Já sabia, mas foi bom relembrar',
  'Não se aplica ao meu trabalho'
] as const;

/** Compara temas sem diferenciar maiúsculas, acentos e espaços extras. */
export function normalizeTopic(value: string): string {
  return String(value || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Opções da pergunta 1: o tema certo, até 3 temas de outros DDS da empresa
 * (sem repetir nem coincidir com o certo), embaralhados, e "Não lembro" no fim.
 * `random` é injetável para os testes.
 */
export function buildRecallOptions(correctTopic: string, candidates: string[], random: () => number = Math.random): string[] {
  const correctKey = normalizeTopic(correctTopic);
  const seen = new Set<string>([correctKey, normalizeTopic(RECALL_DONT_REMEMBER)]);
  const pool: string[] = [];
  for (const candidate of candidates) {
    const label = String(candidate || '').trim();
    const key = normalizeTopic(label);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    pool.push(label);
  }
  const shuffle = <T,>(items: T[]) => {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };
  const distractors = shuffle(pool).slice(0, MAX_RECALL_DISTRACTORS);
  return [...shuffle([correctTopic.trim(), ...distractors]), RECALL_DONT_REMEMBER];
}

export function isRecallCorrect(choice: string, correctTopic: string): boolean {
  const key = normalizeTopic(choice);
  return key !== '' && key !== normalizeTopic(RECALL_DONT_REMEMBER) && key === normalizeTopic(correctTopic);
}

export interface FeedbackInput { recallChoice: unknown; description: unknown; positives: unknown }
export interface FeedbackClean { recallChoice: string; description: string; positives: string[] }

/** Valida as respostas. Retorna os dados limpos ou a mensagem de erro. */
export function validateFeedback(input: FeedbackInput): { value?: FeedbackClean; error?: string } {
  const recallChoice = typeof input.recallChoice === 'string' ? input.recallChoice.trim().slice(0, 200) : '';
  if (!recallChoice) return { error: 'Responda qual foi o tema do DDS anterior.' };
  const description = typeof input.description === 'string' ? input.description.replace(/\s+/g, ' ').trim() : '';
  if (description.length < MIN_DESCRIPTION_CHARS) return { error: `Descreva com suas palavras o assunto do tema (pelo menos ${MIN_DESCRIPTION_CHARS} letras).` };
  if (description.length > MAX_DESCRIPTION_CHARS) return { error: `A descrição pode ter no máximo ${MAX_DESCRIPTION_CHARS} letras.` };
  const allowed = new Set<string>(POSITIVE_OPTIONS);
  const positives = Array.isArray(input.positives)
    ? [...new Set(input.positives.filter((p): p is string => typeof p === 'string' && allowed.has(p)))]
    : [];
  if (!positives.length) return { error: 'Marque pelo menos uma opção sobre o que o tema trouxe de positivo.' };
  return { value: { recallChoice, description, positives } };
}

export interface FeedbackRow { previousMeetingId: string | null; previousTopic: string; recallCorrect: boolean; positives: string[] }
export interface ThemeAggregate { previousMeetingId: string | null; topic: string; responses: number; recalled: number; recallRate: number; positives: { label: string; count: number }[] }

/** Agrupa as respostas pelo DDS avaliado (o anterior de cada colaborador). */
export function aggregateByTheme(rows: FeedbackRow[]): ThemeAggregate[] {
  const map = new Map<string, ThemeAggregate & { counts: Map<string, number> }>();
  for (const row of rows) {
    const key = row.previousMeetingId || 'topic:' + normalizeTopic(row.previousTopic);
    let agg = map.get(key);
    if (!agg) {
      agg = { previousMeetingId: row.previousMeetingId, topic: row.previousTopic, responses: 0, recalled: 0, recallRate: 0, positives: [], counts: new Map() };
      map.set(key, agg);
    }
    agg.responses++;
    if (row.recallCorrect) agg.recalled++;
    for (const p of row.positives) agg.counts.set(p, (agg.counts.get(p) || 0) + 1);
  }
  return [...map.values()].map(({ counts, ...agg }) => ({
    ...agg,
    recallRate: agg.responses ? Math.round((agg.recalled / agg.responses) * 100) : 0,
    positives: [...counts.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'pt-BR'))
  })).sort((a, b) => b.responses - a.responses || a.topic.localeCompare(b.topic, 'pt-BR'));
}

/** Porcentagem inteira (0 quando não há base). */
export function percent(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}
