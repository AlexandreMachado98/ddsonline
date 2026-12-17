// lib/eventCsv.ts
// Leitura do CSV de perguntas do Modo Evento (mesmo layout de docs/modelo-importacao-questionarios.csv):
//   Pergunta, Alternativa A, Alternativa B, [Alternativa C ... H], Gabarito, [Explicacao]
// Aceita separador vírgula, ponto e vírgula (padrão do Excel em português) ou tabulação,
// campos entre aspas, quebras de linha dentro de aspas e gabarito com várias letras (ex.: "A,C").

export type EventCsvQuestion = {
  text: string;
  type: 'SINGLE_CHOICE' | 'MULTIPLE_CHOICE';
  options: { text: string; correct: boolean }[];
  explanation?: string;
};

const LETTERS = 'ABCDEFGH';

/** Decodifica o arquivo: UTF-8 (com ou sem BOM) e, se inválido, Windows-1252 (CSV salvo pelo Excel). */
export function decodeCsvBytes(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(view).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(view);
  }
}

function detectDelimiter(firstLine: string) {
  const counts = [';', ',', '\t'].map(d => ({ d, n: firstLine.split(d).length }));
  counts.sort((a, b) => b.n - a.n);
  return counts[0].n > 1 ? counts[0].d : ',';
}

/** Divide o texto em linhas/campos respeitando aspas. */
export function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^﻿/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] || '';
  const delimiter = detectDelimiter(firstLine);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === '') quoted = true;
    else if (ch === delimiter) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}

const norm = (h: string) => h.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

/** Converte o CSV em perguntas. Lança Error com mensagem amigável (em português) se algo estiver errado. */
export function parseEventCsv(text: string): EventCsvQuestion[] {
  const rows = parseCsvRows(text);
  if (rows.length < 2) throw new Error('O arquivo precisa ter o cabeçalho e ao menos uma pergunta.');
  const header = rows[0].map(norm);
  const find = (...names: string[]) => header.findIndex(h => names.includes(h));
  const qi = find('pergunta', 'questao', 'enunciado');
  const ai = find('gabarito', 'resposta', 'respostacorreta', 'correta');
  const ei = find('explicacao', 'justificativa', 'comentario');
  const cols = LETTERS.split('').map(l => find(l.toLowerCase(), 'alternativa' + l.toLowerCase(), 'opcao' + l.toLowerCase()));
  if (qi < 0 || ai < 0 || cols[0] < 0 || cols[1] < 0) {
    throw new Error('Cabeçalho inválido. Use as colunas: Pergunta, Alternativa A, Alternativa B, (C, D...), Gabarito.');
  }
  const questions = rows.slice(1).map((row, i) => {
    const line = i + 2;
    const text = (row[qi] || '').trim();
    const options = cols.flatMap((index, pos) => index < 0 || !(row[index] || '').trim() ? [] : [{ letter: LETTERS[pos], text: row[index].trim() }]);
    const answers = [...new Set((row[ai] || '').toUpperCase().match(/[A-H]/g) || [])];
    if (!text) throw new Error(`Linha ${line}: a pergunta está vazia.`);
    if (text.length > 1000) throw new Error(`Linha ${line}: a pergunta passa de 1000 caracteres.`);
    if (options.length < 2) throw new Error(`Linha ${line}: informe pelo menos as alternativas A e B.`);
    if (options.some(o => o.text.length > 500)) throw new Error(`Linha ${line}: alguma alternativa passa de 500 caracteres.`);
    if (!answers.length) throw new Error(`Linha ${line}: informe o gabarito (ex.: A).`);
    const missing = answers.find(a => !options.some(o => o.letter === a));
    if (missing) throw new Error(`Linha ${line}: o gabarito "${missing}" não corresponde a nenhuma alternativa preenchida.`);
    const explanation = ei >= 0 ? (row[ei] || '').trim().slice(0, 1000) : '';
    return {
      text,
      type: answers.length > 1 ? 'MULTIPLE_CHOICE' as const : 'SINGLE_CHOICE' as const,
      options: options.map(o => ({ text: o.text, correct: answers.includes(o.letter) })),
      ...(explanation ? { explanation } : {})
    };
  });
  if (questions.length > 100) throw new Error('O evento aceita no máximo 100 perguntas.');
  return questions;
}
