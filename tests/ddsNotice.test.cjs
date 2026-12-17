// tests/ddsNotice.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync('lib/ddsNotice.ts', 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
});
const moduleObj = { exports: {} };
vm.runInNewContext(compiled.outputText, { require, console, exports: moduleObj.exports, module: moduleObj, Date }, { filename: 'ddsNotice.js' });
const {
  isNoticeKind, getNoticeState, validateNoticeWindow, sortNoticesForDisplay, noticeFarmLabel, NOTICE_CLASSIFICATION
} = moduleObj.exports;

const H = 3600 * 1000;
const OPEN = new Date('2026-12-21T09:00:00.000Z');
const CLOSE = new Date(OPEN.getTime() + 72 * H);

// Tipos
assert.equal(isNoticeKind('URGENTE'), true);
assert.equal(isNoticeKind('AVISO'), true);
assert.equal(isNoticeKind('TREINAMENTO'), true);
assert.equal(isNoticeKind('urgente'), false);
assert.equal(isNoticeKind(undefined), false);
assert.equal(NOTICE_CLASSIFICATION.TREINAMENTO, 'Treinamento');
assert.equal(NOTICE_CLASSIFICATION.URGENTE, 'Comunicado');

// Situação: agendado → aberto (inclui a abertura) → encerrado (no instante do encerramento)
const notice = { opensAt: OPEN, closesAt: CLOSE };
assert.equal(getNoticeState(notice, new Date(OPEN.getTime() - 1)), 'SCHEDULED');
assert.equal(getNoticeState(notice, OPEN), 'OPEN');
assert.equal(getNoticeState(notice, new Date(CLOSE.getTime() - 1)), 'OPEN');
assert.equal(getNoticeState(notice, CLOSE), 'CLOSED');
assert.equal(getNoticeState({ opensAt: OPEN.toISOString(), closesAt: CLOSE.toISOString() }, OPEN), 'OPEN');

// Período
assert.equal(validateNoticeWindow(OPEN, CLOSE), null);
assert.equal(validateNoticeWindow(OPEN, new Date(OPEN.getTime() + H)), null);
assert.match(validateNoticeWindow(OPEN, new Date(OPEN.getTime() + H - 1)), /pelo menos 1 hora/);
assert.match(validateNoticeWindow(OPEN, new Date(OPEN.getTime() - H)), /pelo menos 1 hora/);
assert.match(validateNoticeWindow(OPEN, new Date(OPEN.getTime() + 61 * 24 * H)), /no máximo 60 dias/);
assert.match(validateNoticeWindow(new Date('x'), CLOSE), /início/);
assert.match(validateNoticeWindow(OPEN, new Date('x')), /encerramento/);

// Ordem no link: urgentes primeiro, depois os que encerram antes
const sorted = sortNoticesForDisplay([
  { id: 'a', kind: 'AVISO', closesAt: new Date(OPEN.getTime() + 10 * H) },
  { id: 'b', kind: 'URGENTE', closesAt: new Date(OPEN.getTime() + 50 * H) },
  { id: 'c', kind: 'TREINAMENTO', closesAt: new Date(OPEN.getTime() + 5 * H) },
  { id: 'd', kind: 'URGENTE', closesAt: new Date(OPEN.getTime() + 20 * H) }
]).map(n => n.id).join(',');
assert.equal(sorted, 'd,b,c,a');

// Local do DDS do comunicado
assert.equal(noticeFarmLabel(['Fazenda A', ' Fazenda B ', 'Fazenda A', '']), 'Fazenda A, Fazenda B');
assert.equal(noticeFarmLabel([]), 'Comunicado');
assert.equal(noticeFarmLabel(['x'.repeat(200)]).length, 150);

console.log('ddsNotice: todos os testes passaram.');
