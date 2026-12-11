import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { handleCheckin } from '../src/checkin.js';
import { handleGame, answersMatch, QUESTIONS } from '../src/game.js';

function makeDb() {
  const db = new DatabaseSync(':memory:');
  const wrap = (sql) => {
    let params = [];
    return {
      sql, get params() { return params; },
      bind(...values) { params = values; return this; },
      async run() { const r = db.prepare(sql).run(...params); return { meta: { changes: Number(r.changes) } }; },
      async first() { return db.prepare(sql).get(...params) || null; },
      async all() { return { results: db.prepare(sql).all(...params) }; }
    };
  };
  return {
    raw: db, prepare: wrap,
    async batch(statements) {
      db.exec('BEGIN');
      try { const r = statements.map((s) => ({ meta: { changes: Number(db.prepare(s.sql).run(...s.params).changes) } })); db.exec('COMMIT'); return r; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    }
  };
}

const today = new Date().toISOString().slice(0, 10);
const ev = 'bulgarian-hr-network-' + today;
async function setup() {
  const env = { DB: makeDb(), CHECKIN_PIN: '4321' };
  env.DB.raw.exec((await readFile(new URL('../schema.sql', import.meta.url), 'utf8')).replace('  organization TEXT,\n', ''));
  for (const m of ['0038_national_youth_summit.sql', '0039_checkin.sql', '0040_tombola.sql', '0041_game.sql']) env.DB.raw.exec(await readFile(new URL(`../migrations/${m}`, import.meta.url), 'utf8'));
  const tickets = [{ code: 'AAA1', name: 'Мария Петрова' }, { code: 'BBB2', name: 'Иван Иванов' }, { code: 'CCC3', name: 'Петя Колева' }];
  const req = new Request('https://api.test/api/checkin/import', { method: 'POST', body: JSON.stringify({ eventSlug: ev, eventName: 'HR', startsAt: `${today}T19:00:00+02:00`, tickets }) });
  await handleCheckin(req, env, new URL(req.url), {}, true);
  return env;
}
const game = async (env, body) => (await handleGame(new Request('https://api.test/api/game', { method: 'POST', body: JSON.stringify(body) }), env, new URL('https://api.test/api/game'), {})).json();

test('answersMatch: толеранс за главни букви, латиница, дребни грешки и част от отговора', () => {
  assert.ok(answersMatch('Рекси', 'рекси '));
  assert.ok(answersMatch('Rexi', 'Рекси'));
  assert.ok(answersMatch('реки', 'Рекси'));             // една буква по-малко
  assert.ok(answersMatch('продавач', 'Бях продавач в книжарница'));
  assert.ok(!answersMatch('Шаро', 'Рекси'));
  assert.ok(!answersMatch('', 'Рекси'));
  assert.equal(QUESTIONS.length, 12);
});

test('игра: вход, таен отговор, запознанство, снимка, пост и класиране', async () => {
  const env = await setup();
  assert.equal((await game(env, { action: 'join', code: 'aaa1', name: 'Мария' })).status, 'invalid'); // иска име и фамилия
  assert.equal((await game(env, { action: 'join', code: 'ZZZZ', name: 'Някой Друг' })).status, 'unknown');

  const a = await game(env, { action: 'join', code: 'aaa1', name: 'Мария Петрова' });
  const b = await game(env, { action: 'join', code: 'BBB2', name: 'Иван Иванов' });
  assert.equal(a.status, 'ok'); assert.ok(a.token); assert.ok(QUESTIONS.includes(a.question));
  assert.notEqual(a.question, b.question);                                              // въпросите се разпределят
  assert.equal((await game(env, { action: 'join', code: 'AAA1', name: 'Друг Човек' })).status, 'taken');
  assert.equal((await game(env, { action: 'join', code: 'AAA1', name: 'мария петрова' })).token, a.token); // същият от нов телефон

  // Още не е отговорил → не може да бъде познат
  assert.equal((await game(env, { action: 'lookup', token: a.token, other: 'BBB2' })).status, 'unanswered');
  await game(env, { action: 'answer', token: b.token, answer: 'Рекси' });
  assert.equal((await game(env, { action: 'lookup', token: a.token, other: 'AAA1' })).status, 'invalid'); // не себе си
  const look = await game(env, { action: 'lookup', token: a.token, other: 'bbb2' });
  assert.equal(look.name, 'Иван Иванов'); assert.equal(look.question, b.question);

  assert.equal((await game(env, { action: 'photo', token: a.token, other: 'BBB2', photo: 'data:image/jpeg;base64,AAAA' })).status, 'invalid'); // първо познай
  assert.equal((await game(env, { action: 'guess', token: a.token, other: 'BBB2', answer: 'Шаро' })).status, 'wrong');
  assert.equal((await game(env, { action: 'guess', token: a.token, other: 'BBB2', answer: 'rexi' })).status, 'correct');
  assert.equal((await game(env, { action: 'guess', token: a.token, other: 'BBB2', answer: 'Рекси' })).status, 'already');
  assert.equal((await game(env, { action: 'answer', token: b.token, answer: 'Друго' })).status, 'locked'); // вече познат

  await game(env, { action: 'photo', token: a.token, other: 'BBB2', photo: 'data:image/jpeg;base64,AAAA' });
  const posted = await game(env, { action: 'post', token: a.token, other: 'BBB2', url: 'https://instagram.com/p/xyz' });
  assert.equal(posted.points, 3);                          // 1 + 2, постът чака одобрение
  assert.equal(posted.meets[0].post, 'pending');

  // Изчерпани опити
  const c = await game(env, { action: 'join', code: 'CCC3', name: 'Петя Колева' });
  for (let i = 0; i < 3; i++) await game(env, { action: 'guess', token: c.token, other: 'BBB2', answer: 'не знам' });
  assert.equal((await game(env, { action: 'guess', token: c.token, other: 'BBB2', answer: 'Рекси' })).status, 'noattempts');

  // Екипът: грешен ПИН, после одобрение на поста → 6 точки
  assert.equal((await game(env, { action: 'staff-list', pin: '0000', event: ev })).status, 'pin');
  const list = await game(env, { action: 'staff-list', pin: '4321', event: ev });
  assert.equal(list.players.find((p) => p.code === 'BBB2').answer, 'Рекси');
  assert.equal(list.posts[0].post_status, 'pending');
  await game(env, { action: 'staff-post', pin: '4321', event: ev, code: 'AAA1', other: 'BBB2', verdict: 'approved' });
  const top = await game(env, { action: 'board', event: ev });
  assert.deepEqual(top.top[0], { place: 1, name: 'Мария Петрова', points: 6 });
  assert.equal((await game(env, { action: 'staff-photo', pin: '4321', event: ev, code: 'AAA1', other: 'BBB2' })).photo, 'data:image/jpeg;base64,AAAA');
  assert.equal((await game(env, { action: 'me', token: 'грешен' })).status, 'login');
});
