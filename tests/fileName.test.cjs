// tests/fileName.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const mod = { exports: {} };
const { outputText } = ts.transpileModule(fs.readFileSync('lib/fileName.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
new Function('exports', 'module', outputText)(mod.exports, mod);
const { ddsPdfName, shortTopic } = mod.exports;
const day = new Date(2026, 11, 30, 23, 30);

test('temas reais ficam curtos e legíveis', () => {
  const cases = {
    'DEZEMBRO VERMELHO E LARANJA': 'Dezembro-vermelho-e-laranja',
    'DDS – COMUNICAÇÃO IMEDIATA – IDENTIFICOU UM RISCO? COMUNIQUE!': 'Comunicacao-imediata',
    'DDS – DOENÇAS RESPIRATÓRIAS – PREVENIR TAMBÉM É CUIDAR DO PRÓXIMO': 'Doencas-respiratorias',
    'DDS – LIMITES DE VELOCIDADE – RESPEITAR O LIMITE É PROTEGER VIDAS': 'Limites-de-velocidade',
    'DDS – ETC – ESCORREGAR, TROPEÇAR E CAIR': 'Etc-escorregar-tropecar-e-cair'
  };
  for (const [topic, expected] of Object.entries(cases)) assert.equal(ddsPdfName(topic, day), `DDS_2026-12-30_${expected}.pdf`);
});

test('tema longo corta em palavra inteira, sem conectivo sobrando', () => {
  assert.equal(shortTopic('Uso correto de equipamentos de proteção individual em altura'), 'Uso-correto-de-equipamentos-de-protecao');
  assert.equal(shortTopic('Uso correto dos equipamentos do setor de proteção'), 'Uso-correto-dos-equipamentos-do-setor');
  assert.equal(shortTopic('A'.repeat(90)).length, 40);
});

test('retificada, sem tema e data inválida', () => {
  assert.equal(ddsPdfName('Uso de EPI', day, 2), 'DDS_2026-12-30_Uso-de-EPI_Retificada-2.pdf');
  assert.equal(ddsPdfName('  ', day), 'DDS_2026-12-30_Sem-tema.pdf');
  assert.equal(ddsPdfName('DDS', day), 'DDS_2026-12-30_Dds.pdf');
  assert.match(ddsPdfName('Tema', 'xx'), /^DDS_\d{4}-\d{2}-\d{2}_Tema\.pdf$/);
});
