// node --experimental-strip-types --test tests/liveQuiz.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { pointsFor, autoTransition, controlTransition, answerWindow, effectiveState, rankPlayers, randomLiveCode, liveQuestionProblem, COUNTDOWN_MS, ANSWER_GRACE_MS } from '../lib/liveQuiz.ts';

const t0 = new Date('2026-11-30T19:00:00.000Z');
const at = ms => new Date(t0.getTime() + ms);
const state = (over = {}) => ({ phase: 'LOBBY', questionIndex: -1, phaseStartedAt: t0, phaseEndsAt: null, questionSeconds: 20, version: 0, ...over });

test('pontuação de 500 a 1000 conforme a rapidez', () => {
  assert.equal(pointsFor(true, 0, 20), 1000);
  assert.equal(pointsFor(true, 2000, 20), 950);
  assert.equal(pointsFor(true, 10000, 20), 750);
  assert.equal(pointsFor(true, 19000, 20), 525);
  assert.equal(pointsFor(true, 25000, 20), 500); // dentro da tolerância, nunca abaixo de 500
  assert.equal(pointsFor(false, 1000, 20), 0);
});

test('fluxo completo de 2 perguntas', () => {
  let s = state();
  let p = controlTransition(s, 'start', 2, t0);
  assert.equal(p.phase, 'COUNTDOWN'); assert.equal(p.questionIndex, 0);
  s = { ...s, ...p };
  assert.equal(autoTransition(s, at(1000), 0, 3), null);
  p = autoTransition(s, at(COUNTDOWN_MS), 0, 3);
  assert.equal(p.phase, 'QUESTION');
  assert.equal(p.phaseStartedAt.getTime(), at(COUNTDOWN_MS).getTime()); // abre exatamente no fim da contagem
  assert.equal(p.phaseEndsAt.getTime() - p.phaseStartedAt.getTime(), 20000);
  s = { ...s, ...p };
  assert.equal(autoTransition(s, at(COUNTDOWN_MS + 5000), 1, 3), null);
  p = autoTransition(s, at(COUNTDOWN_MS + 5000), 3, 3); // todos responderam
  assert.equal(p.phase, 'REVEAL');
  s = { ...s, ...p };
  s = { ...s, ...controlTransition(s, 'leaderboard', 2, at(30000)) };
  assert.equal(s.phase, 'LEADERBOARD');
  s = { ...s, ...controlTransition(s, 'next', 2, at(31000)) };
  assert.equal(s.phase, 'COUNTDOWN'); assert.equal(s.questionIndex, 1);
  s = { ...s, ...autoTransition(s, at(40000), 0, 3) };
  s = { ...s, ...autoTransition(s, at(40000 + 20000 + ANSWER_GRACE_MS + 100), 0, 3) }; // tempo + tolerância
  assert.equal(s.phase, 'REVEAL');
  p = controlTransition(s, 'next', 2, at(70000));
  assert.equal(p.phase, 'FINISHED'); // última pergunta
  assert.ok(p.finishedAt);
});

test('pergunta não fecha antes da tolerância nem sem participantes', () => {
  const s = state({ phase: 'QUESTION', questionIndex: 0, phaseStartedAt: t0, phaseEndsAt: at(20000) });
  assert.equal(autoTransition(s, at(20000 + ANSWER_GRACE_MS - 100), 0, 0), null);
  assert.equal(autoTransition(s, at(20000 + ANSWER_GRACE_MS + 100), 0, 0).phase, 'REVEAL');
});

test('comandos fora de hora são recusados', () => {
  assert.ok('error' in controlTransition(state(), 'next', 3, t0));
  assert.ok('error' in controlTransition(state({ phase: 'QUESTION', questionIndex: 0 }), 'start', 3, t0));
  assert.ok('error' in controlTransition(state(), 'start', 0, t0));
  assert.equal(controlTransition(state({ phase: 'QUESTION', questionIndex: 1 }), 'close', 3, t0).phase, 'REVEAL');
  assert.equal(controlTransition(state({ phase: 'LOBBY' }), 'finish', 3, t0).phase, 'FINISHED');
});

test('janela de resposta medida pelo servidor', () => {
  const s = state({ phase: 'QUESTION', questionIndex: 2, phaseStartedAt: t0, phaseEndsAt: at(20000) });
  assert.deepEqual(answerWindow(s, 2, at(3500)), { ok: true, elapsedMs: 3500 });
  assert.equal(answerWindow(s, 2, at(20000 + ANSWER_GRACE_MS - 100)).ok, true); // tolerância
  assert.equal(answerWindow(s, 2, at(20000 + ANSWER_GRACE_MS + 100)).ok, false);
  assert.equal(answerWindow(s, 1, at(1000)).ok, false); // pergunta antiga
  assert.equal(answerWindow({ ...s, phase: 'REVEAL' }, 2, at(1000)).ok, false);
});

test('desempate: pontos, acertos, tempo, entrada', () => {
  const r = rankPlayers([
    { id: 'a', name: 'Ana', score: 1800, correctCount: 2, correctTimeMs: 9000, joinedAt: at(5) },
    { id: 'b', name: 'Bia', score: 1800, correctCount: 2, correctTimeMs: 7000, joinedAt: at(9) },
    { id: 'c', name: 'Caio', score: 1900, correctCount: 2, correctTimeMs: 4000, joinedAt: at(1) },
    { id: 'd', name: 'Duda', score: 1800, correctCount: 2, correctTimeMs: 7000, joinedAt: at(2) }
  ]);
  assert.deepEqual(r.map(p => p.id), ['c', 'd', 'b', 'a']);
  assert.deepEqual(r.map(p => p.rank), [1, 2, 3, 4]);
});

test('código e validação de perguntas', () => {
  assert.match(randomLiveCode(), /^[1-9]\d{5}$/);
  assert.equal(randomLiveCode(() => 0), '100000');
  assert.equal(liveQuestionProblem({ options: [{ correct: true }, { correct: false }] }, 0), null);
  assert.match(liveQuestionProblem({ options: [{ correct: true }, { correct: true }] }, 4), /Pergunta 5/);
  assert.match(liveQuestionProblem({ options: Array.from({ length: 7 }, (_, i) => ({ correct: i === 0 })) }, 0), /2 a 6/);
});

test('resposta vale logo após a contagem, mesmo sem a transição gravada', () => {
  const s = state({ phase: 'COUNTDOWN', questionIndex: 0, phaseStartedAt: t0, phaseEndsAt: at(4000) });
  assert.equal(answerWindow(s, 0, at(3000)).ok, false); // ainda na contagem
  assert.deepEqual(answerWindow(s, 0, at(6500)), { ok: true, elapsedMs: 2500 }); // tempo contado do fim da contagem
  const e = effectiveState(s, at(5000));
  assert.equal(e.phase, 'QUESTION');
  assert.equal(e.phaseEndsAt.getTime(), at(24000).getTime());
  assert.equal(effectiveState(s, at(1000)).phase, 'COUNTDOWN');
});
