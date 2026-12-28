// tests/rectification.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(file) {
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  });
  const moduleObj = { exports: {} };
  vm.runInNewContext(compiled.outputText, { require, console, exports: moduleObj.exports, module: moduleObj, Date }, { filename: file });
  return moduleObj.exports;
}
const { applyRectification, resolveVersion } = load('lib/rectification.ts');
const { changesSignedContent } = load('lib/signedContent.ts');
const plain = v => JSON.parse(JSON.stringify(v));

const at = m => new Date(Date.UTC(2026, 11, 28, 10, m));
const people = [
  { id: 'a', createdAt: at(0), signature: 'A0' },
  { id: 'b', createdAt: at(1), signature: 'B0' },
  { id: 'c', createdAt: at(15), signature: 'C0' } // entrou numa reabertura, depois da 1ª retificação
];
const edit = (id, m) => ({ id, createdAt: at(m), userName: 'Org', reason: 'motivo', changes: [] });
const e1 = edit('e1', 10), e2 = edit('e2', 20);
const conf = (editLogId, attendanceId, signature) => ({ editLogId, attendanceId, signature, createdAt: at(30) });
const summary = r => plain(r.attendees.map(a => [a.id, a.signature, a.signatureStatus]));

// Sem retificação nada muda
assert.equal(applyRectification(people, [], []).rectification, null);
assert.deepEqual(plain(applyRectification(people, [], []).attendees), plain(people));

// Assinatura antiga nunca aparece na versão nova
let r = applyRectification(people, [e1], [conf('e1', 'a', 'A1')]);
assert.deepEqual(summary(r), [['a', 'A1', 'CONFIRMED'], ['b', '', 'PENDING'], ['c', 'C0', 'CURRENT']]);
assert.equal(r.rectification.confirmed, 1);
assert.equal(r.rectification.pending, 1);

// Nova retificação zera as confirmações da anterior (ordem de entrada não importa)
r = applyRectification(people, [e2, e1], [conf('e1', 'a', 'A1')]);
assert.deepEqual(summary(r).map(x => x[2]), ['PENDING', 'PENDING', 'PENDING']);
assert.equal(r.rectification.revision, 2);

// Versões guardadas: original com as assinaturas originais; intermediária com as dela
r = resolveVersion('e1', people, [e1, e2], [conf('e1', 'a', 'A1')]);
assert.deepEqual(plain(r.attendees.map(a => [a.id, a.signature])), [['a', 'A0'], ['b', 'B0']]);
assert.equal(r.rectification, null);
r = resolveVersion('e2', people, [e1, e2], [conf('e1', 'a', 'A1')]);
assert.deepEqual(summary(r), [['a', 'A1', 'CONFIRMED'], ['b', '', 'PENDING'], ['c', 'C0', 'CURRENT']]);
assert.equal(resolveVersion('x', people, [e1], []), null);

// O que o "Editar DDS" pode mandar sem mudar o que foi assinado
const signed = {
  createdAt: new Date('2026-12-28T10:00:42.123Z'), endedAt: new Date('2026-12-28T10:30:10Z'), instructorName: null,
  classification: 'DDS', objective: 'Obj', programmaticContent: 'L1\nL2',
  attachments: [{ id: 'x', fileName: 'f.png', displayName: 'F', description: null, fileData: 'data:1' }]
};
const same = {
  createdAt: '2026-12-28T10:00:00.000Z', endedAt: '2026-12-28T10:30:00.000Z', instructorName: '', classification: 'DDS',
  objective: 'Obj', programmaticContent: 'L1\r\nL2', attachments: [{ id: 'x', fileName: 'f.png', displayName: 'F', fileData: 'data:1' }]
};
assert.equal(changesSignedContent(signed, same), false);
assert.equal(changesSignedContent(signed, { groupPhoto: 'x' }), false);
for (const change of [
  { objective: 'Outro' }, { programmaticContent: 'L1' }, { instructorName: 'Z' }, { classification: 'Treinamento' },
  { createdAt: '2026-12-27T10:00:00Z' }, { endedAt: null }, { status: 'LIVE' }, { attachments: [] },
  { attachments: [{ id: 'x', fileName: 'f.png', displayName: 'F', fileData: 'data:2' }] },
  { attachments: [{ fileName: 'n.png', fileData: 'data:3' }] }
]) assert.equal(changesSignedContent(signed, { ...same, ...change }), true, JSON.stringify(change));

console.log('rectification: ok');
