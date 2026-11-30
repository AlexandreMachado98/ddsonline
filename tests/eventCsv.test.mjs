// node --experimental-strip-types --test tests/eventCsv.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseEventCsv, decodeCsvBytes } from '../lib/eventCsv.ts';

test('lê o modelo oficial do projeto', () => {
  const qs = parseEventCsv(fs.readFileSync('docs/modelo-importacao-questionarios.csv', 'utf8'));
  assert.ok(qs.length >= 2);
  assert.equal(qs[0].options.filter(o => o.correct).length, 1);
  assert.ok(qs[0].explanation);
});

test('ponto e vírgula, aspas, quebra de linha e gabarito múltiplo', () => {
  const csv = 'Pergunta;Alternativa A;Alternativa B;Alternativa C;Gabarito\n"Qual EPI, para altura?";Cinto;"Luva\n de raspa";Capacete;A,C\n';
  const [q] = parseEventCsv(csv);
  assert.equal(q.text, 'Qual EPI, para altura?');
  assert.equal(q.type, 'MULTIPLE_CHOICE');
  assert.deepEqual(q.options.map(o => o.correct), [true, false, true]);
});

test('Windows-1252 (Excel) é decodificado', () => {
  const bytes = new Uint8Array([0x51, 0x75, 0x65, 0x73, 0x74, 0xE3, 0x6F]); // "Questão" em cp1252
  assert.equal(decodeCsvBytes(bytes), 'Questão');
});

test('erros com número da linha', () => {
  assert.throws(() => parseEventCsv('Pergunta,Alternativa A,Alternativa B,Gabarito\nX,a,b,D\n'), /Linha 2/);
  assert.throws(() => parseEventCsv('Titulo,Opção\nX,a\n'), /Cabeçalho inválido/);
});
