// tests/ddsFeedback.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync('lib/ddsFeedback.ts', 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.Preserve }
});
const moduleObj = { exports: {} };
vm.runInNewContext(compiled.outputText, { require, console, exports: moduleObj.exports, module: moduleObj }, { filename: 'ddsFeedback.js' });
const {
  normalizeTopic, buildRecallOptions, isRecallCorrect, validateFeedback, aggregateByTheme, percent,
  RECALL_DONT_REMEMBER, POSITIVE_OPTIONS
} = moduleObj.exports;

// Normalização
assert.equal(normalizeTopic('  Uso de EPI  na  Colheita '), 'uso de epi na colheita');
assert.equal(normalizeTopic('Prevenção'), normalizeTopic('PREVENCAO'));

// Opções: certo + 3 distratores sem repetir, "Não lembro" sempre por último
let seed = 0.42;
const rnd = () => { seed = (seed * 9301 + 0.49297) % 1; return seed; };
const opts = buildRecallOptions('Trabalho em altura', ['trabalho em ALTURA', 'Uso de EPI', 'Uso de epi', 'Ergonomia', 'Animais peçonhentos', 'Calor', '', 'Não lembro'], rnd);
assert.equal(opts.length, 5);
assert.equal(opts[opts.length - 1], RECALL_DONT_REMEMBER);
assert.ok(opts.includes('Trabalho em altura'));
assert.equal(new Set(opts.map(normalizeTopic)).size, opts.length, 'sem opções repetidas');
assert.equal(opts.filter(o => normalizeTopic(o) === 'trabalho em altura').length, 1);

// Poucos temas na empresa: só o certo e "Não lembro"
assert.equal(buildRecallOptions('Tema A', []).join('|'), 'Tema A|Não lembro');
assert.equal(buildRecallOptions('Tema A', ['Tema B']).length, 3);

// Correção
assert.equal(isRecallCorrect('trabalho em altura ', 'Trabalho em Altura'), true);
assert.equal(isRecallCorrect('Ergonomia', 'Trabalho em altura'), false);
assert.equal(isRecallCorrect(RECALL_DONT_REMEMBER, RECALL_DONT_REMEMBER), false);
assert.equal(isRecallCorrect('', 'Tema'), false);

// Validação
const ok = validateFeedback({ recallChoice: 'Ergonomia', description: '  Falamos  sobre postura ao levantar peso ', positives: ['Aprendi algo novo', 'xyz', 'Aprendi algo novo'] });
assert.equal(ok.error, undefined);
assert.equal(ok.value.description, 'Falamos sobre postura ao levantar peso');
assert.equal(ok.value.positives.join('|'), 'Aprendi algo novo');
assert.match(validateFeedback({ recallChoice: '', description: 'x'.repeat(20), positives: [POSITIVE_OPTIONS[0]] }).error, /tema do DDS anterior/);
assert.match(validateFeedback({ recallChoice: 'A', description: 'curto', positives: [POSITIVE_OPTIONS[0]] }).error, /pelo menos 15/);
assert.match(validateFeedback({ recallChoice: 'A', description: 'x'.repeat(1001), positives: [POSITIVE_OPTIONS[0]] }).error, /no máximo/);
assert.match(validateFeedback({ recallChoice: 'A', description: 'x'.repeat(20), positives: ['inventado'] }).error, /pelo menos uma opção/);
assert.match(validateFeedback({ recallChoice: 'A', description: 'x'.repeat(20), positives: 'Aprendi algo novo' }).error, /pelo menos uma opção/);

// Agregação por tema avaliado
const agg = aggregateByTheme([
  { previousMeetingId: 'm1', previousTopic: 'Altura', recallCorrect: true, positives: ['Aprendi algo novo'] },
  { previousMeetingId: 'm1', previousTopic: 'Altura', recallCorrect: false, positives: ['Aprendi algo novo', 'Fiquei mais atento aos riscos'] },
  { previousMeetingId: 'm1', previousTopic: 'Altura', recallCorrect: true, positives: ['Fiquei mais atento aos riscos'] },
  { previousMeetingId: 'm2', previousTopic: 'EPI', recallCorrect: false, positives: ['Já sabia, mas foi bom relembrar'] }
]);
assert.equal(agg.length, 2);
assert.equal(agg[0].topic, 'Altura');
assert.equal(agg[0].responses, 3);
assert.equal(agg[0].recalled, 2);
assert.equal(agg[0].recallRate, 67);
assert.equal(agg[0].positives.map(p => `${p.label}:${p.count}`).join('|'), 'Aprendi algo novo:2|Fiquei mais atento aos riscos:2');
assert.equal(agg[1].recallRate, 0);

assert.equal(percent(1, 3), 33);
assert.equal(percent(0, 0), 0);

console.log('ddsFeedback: todos os testes passaram.');
