// node --experimental-strip-types --test tests/competitionQuizLeague.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQuizLeagueEvents, sortQuizLeague, addLeagueStats, emptyLeagueStats, firstAttempts } from '../lib/competitionQuizLeague.ts';

const comp = { id: 'c1', quizPerformancePoints: 10, quizParticipationPoints: 0, quizSpeedPoints: 0 };
const ans = (ok, total) => Array.from({ length: total }, (_, i) => ({ correct: i < ok }));
const att = (id, reg, quiz, ok, total, time, at) => ({ id, quizId: quiz, participantName: 'P' + reg, participantRegistration: reg, submittedAt: new Date(at), timeSpentSeconds: time, answers: ans(ok, total) });

function rank(attempts, c = comp) {
  const events = buildQuizLeagueEvents(c, attempts);
  const people = new Map();
  for (const e of events) {
    const p = people.get(e.participantRegistration) || { name: e.participantName, totalPoints: 0, quizParticipations: 0, league: emptyLeagueStats() };
    p.totalPoints += e.points;
    if (e.type === 'QUIZ_PARTICIPATION') { p.quizParticipations++; addLeagueStats(p.league, e.details); }
    people.set(e.participantRegistration, p);
  }
  return sortQuizLeague([...people.values()]);
}

test('pontos por acerto', () => {
  const r = rank([att('a', '1001', 'q1', 7, 10, 120, '2026-11-30T10:00:00Z')]);
  assert.equal(r[0].totalPoints, 70);
  assert.equal(r[0].league.correctAnswers, 7);
});

test('vale a primeira tentativa, não a melhor', () => {
  const list = firstAttempts([
    att('b', '1001', 'q1', 10, 10, 60, '2026-11-30T10:05:00Z'),
    att('a', '1001', 'q1', 4, 10, 60, '2026-11-30T10:00:00Z')
  ]);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'a');
});

test('empate em pontos: menor tempo vence', () => {
  const r = rank([
    att('a', '1001', 'q1', 8, 10, 200, '2026-11-30T10:00:00Z'),
    att('b', '1002', 'q1', 8, 10, 95, '2026-11-30T10:03:00Z')
  ]);
  assert.deepEqual(r.map(p => p.name), ['P1002', 'P1001']);
  assert.equal(r[0].tiebreak, 'tempo');
});

test('mais pontos vence mesmo sendo mais lento', () => {
  const r = rank([
    att('a', '1001', 'q1', 9, 10, 500, '2026-11-30T10:00:00Z'),
    att('b', '1002', 'q1', 8, 10, 30, '2026-11-30T10:00:00Z')
  ]);
  assert.equal(r[0].name, 'P1001');
  assert.equal(r[0].tiebreak, null);
});

test('mesmo tempo: quem concluiu primeiro', () => {
  const r = rank([
    att('a', '1001', 'q1', 5, 10, 100, '2026-11-30T10:09:00Z'),
    att('b', '1002', 'q1', 5, 10, 100, '2026-11-30T10:01:00Z')
  ]);
  assert.equal(r[0].name, 'P1002');
  assert.equal(r[0].tiebreak, 'envio');
});

test('sem tempo registrado fica atrás no desempate', () => {
  const r = rank([
    att('a', '1001', 'q1', 5, 10, null, '2026-11-30T10:00:00Z'),
    att('b', '1002', 'q1', 5, 10, 300, '2026-11-30T10:05:00Z')
  ]);
  assert.equal(r[0].name, 'P1002');
});

test('bônus de rapidez opcional e soma de vários questionários', () => {
  const r = rank([
    att('a', '1001', 'q1', 5, 5, 80, '2026-11-30T10:00:00Z'),
    att('b', '1001', 'q2', 3, 5, 120, '2026-11-30T11:00:00Z')
  ], { ...comp, quizSpeedPoints: 5, quizParticipationPoints: 2 });
  // 8 acertos × 10 + 2 participações × 2 + 1 bônus × 5
  assert.equal(r[0].totalPoints, 89);
  assert.equal(r[0].league.totalTimeSeconds, 200);
});
