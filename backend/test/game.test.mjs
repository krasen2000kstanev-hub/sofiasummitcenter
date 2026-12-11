import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { handleCheckin } from '../src/checkin.js';
import { handleGame, answersMatch, QUESTIONS, shortName } from '../src/game.js';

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
  for (const m of ['0038_national_youth_summit.sql', '0039_checkin.sql', '0040_tombola.sql', '0041_game.sql', '0042_game_season.sql', '0043_hr_groups.sql', '0044_game_photo_ok.sql']) env.DB.raw.exec(await readFile(new URL(`../migrations/${m}`, import.meta.url), 'utf8'));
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
  assert.equal((await game(env, { action: 'join', code: 'aaa1', name: 'Мария', email: 'paaa1@test.bg' })).status, 'invalid'); // иска име и фамилия
  assert.equal((await game(env, { action: 'join', code: 'ZZZZ', name: 'Някой Друг', email: 'pzzzz@test.bg' })).status, 'unknown');

  const a = await game(env, { action: 'join', code: 'aaa1', name: 'Мария Петрова', email: 'paaa1@test.bg' });
  const b = await game(env, { action: 'join', code: 'BBB2', name: 'Иван Иванов', email: 'pbbb2@test.bg' });
  assert.equal(a.status, 'ok'); assert.ok(a.token); assert.ok(QUESTIONS.includes(a.question));
  assert.notEqual(a.question, b.question);                                              // въпросите се разпределят
  assert.equal((await game(env, { action: 'join', code: 'AAA1', name: 'Друг Човек', email: 'paaa1@test.bg' })).status, 'taken');
  assert.equal((await game(env, { action: 'join', code: 'AAA1', name: 'мария петрова', email: 'paaa1@test.bg' })).token, a.token); // същият от нов телефон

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
  assert.equal((await game(env, { action: 'post', token: a.token, other: 'BBB2', url: 'https://instagram.com/p/xyz' })).status, 'invalid'); // само скрийншот
  const posted = await game(env, { action: 'post', token: a.token, other: 'BBB2', shot: 'data:image/png;base64,BBBB' });
  assert.equal(posted.points, 6);                          // 1 + 2 + 3: постът носи точки веднага
  assert.equal(posted.meets[0].post, 'approved');

  // Изчерпани опити
  const c = await game(env, { action: 'join', code: 'CCC3', name: 'Петя Колева', email: 'pccc3@test.bg' });
  for (let i = 0; i < 3; i++) await game(env, { action: 'guess', token: c.token, other: 'BBB2', answer: 'не знам' });
  assert.equal((await game(env, { action: 'guess', token: c.token, other: 'BBB2', answer: 'Рекси' })).status, 'noattempts');

  // Екипът: грешен ПИН, после одобрение на поста → 6 точки
  assert.equal((await game(env, { action: 'staff-list', pin: '0000', event: ev })).status, 'pin');
  const list = await game(env, { action: 'staff-list', pin: '4321', event: ev });
  assert.equal(list.players.find((p) => p.code === 'BBB2').answer, 'Рекси');
  assert.equal(list.posts[0].post_status, 'approved');
  await game(env, { action: 'staff-post', pin: '4321', event: ev, code: 'AAA1', other: 'BBB2', verdict: 'rejected' }); // екипът хваща лъжа
  assert.equal((await game(env, { action: 'board', event: ev })).top[0].points, 3);
  assert.equal((await game(env, { action: 'post', token: a.token, other: 'BBB2', shot: 'data:image/png;base64,CCCC' })).status, 'rejected'); // не може пак
  await game(env, { action: 'staff-post', pin: '4321', event: ev, code: 'AAA1', other: 'BBB2', verdict: 'approved' }); // екипът се отказва от отказа
  const top = await game(env, { action: 'board', event: ev });
  assert.deepEqual(top.top[0], { place: 1, name: 'Мария Петрова', points: 6 });
  assert.equal((await game(env, { action: 'staff-photo', pin: '4321', event: ev, code: 'AAA1', other: 'BBB2' })).photo, 'data:image/jpeg;base64,AAAA');
  assert.equal((await game(env, { action: 'staff-photo', pin: '4321', event: ev, code: 'AAA1', other: 'BBB2', kind: 'post' })).photo, 'data:image/png;base64,BBBB');
  assert.equal((await game(env, { action: 'me', token: 'грешен' })).status, 'login');
});

test('вход с име + имейл: намира билета, вкл. +1 на същия имейл; грешно име не влиза', async () => {
  const env = await setup();
  const req = new Request('https://api.test/api/checkin/import', { method: 'POST', body: JSON.stringify({ eventSlug: ev, tickets: [
    { code: 'MP01', name: 'Мария Петрова', email: 'maria@firma.bg' },
    { code: 'GG02', name: 'Георги Георгиев', email: 'maria@firma.bg' },   // +1, купен от Мария
    { code: 'EL03', name: 'Елена Димова', email: 'elena@abv.bg' }] }) });
  await handleCheckin(req, env, new URL(req.url), {}, true);
  const g = await game(env, { action: 'join', name: 'георги георгиев', email: 'Maria@Firma.bg' });
  assert.equal(g.status, 'ok'); assert.equal(g.code, 'GG02');
  assert.equal((await game(env, { action: 'join', name: 'Petrova Maria', email: 'maria@firma.bg' })).code, 'MP01'); // латиница, обърнат ред
  assert.equal((await game(env, { action: 'join', name: 'Иван Иванов', email: 'maria@firma.bg', noBuyer: true })).status, 'unknown');
  assert.equal((await game(env, { action: 'join', name: 'Елена Димова', email: 'drug@abv.bg' })).status, 'needbuyer');        // +1 → пита за купувача
  const guest = await game(env, { action: 'join', name: 'Георги Георгиев', email: 'georgi@lichen.bg', buyerEmail: 'maria@firma.bg', invite: true });
  assert.equal(guest.code, 'GG02');                                                                                        // личен имейл + имейла на купувача
  assert.equal((await game(env, { action: 'join', name: 'Елена', email: 'elena@abv.bg' })).status, 'invalid'); // иска име и фамилия
  assert.equal((await game(env, { action: 'join', code: 'EL03', name: 'Елена Димова' })).status, 'invalid');  // без личен имейл не влиза
  const staff = await game(env, { action: 'staff-list', pin: '4321', event: ev });
  const g2 = staff.players.find((p) => p.code === 'GG02');
  assert.equal(g2.email, 'georgi@lichen.bg'); assert.equal(g2.invite, true);
});

test('бонус въпроси (1,5 т.), награди и реклама от екипа, история и класиране за годината', async () => {
  const env = await setup();
  const imp = async (slug, startsAt, tickets) => { const r = new Request('https://api.test/api/checkin/import', { method: 'POST', body: JSON.stringify({ eventSlug: slug, eventName: 'HR ' + slug, startsAt, tickets }) }); await handleCheckin(r, env, new URL(r.url), {}, true); };
  await imp(ev, `${today}T19:00:00+02:00`, [{ code: 'MP01', name: 'Мария Петрова', email: 'maria@firma.bg' }]);
  const a = await game(env, { action: 'join', code: 'AAA1', name: 'Мария Петрова', email: 'paaa1@test.bg' });
  const m = await game(env, { action: 'join', code: 'MP01', name: 'Мария Петрова', email: 'maria@firma.bg' });

  assert.equal((await game(env, { action: 'bonus', token: a.token, qid: 0, answer: 'Че звездите влияят' })).status, 'closed');
  await game(env, { action: 'staff-config', pin: '4321', event: ev, eventConf: { bonusOpen: true, prizes: '1 място: ваучер' }, season: { yearPrize: '', promo: { title: 'HR:Rush', text: 'Стани ментор', url: 'https://sofiasummit.bg/events/hr-rushforpractice/' } } });
  assert.equal((await game(env, { action: 'bonus', token: a.token, qid: 3, answer: '7' })).status, 'invalid');
  await game(env, { action: 'bonus', token: a.token, qid: 3, answer: '5' });
  const me = await game(env, { action: 'bonus', token: a.token, qid: 4, answer: 'Повече време за нетуъркинг' });
  assert.equal(me.points, 3);                        // 2 × 1,5
  assert.equal(me.bonusOpen, true); assert.equal(me.prizes, '1 място: ваучер'); assert.equal(me.promo.title, 'HR:Rush');
  assert.deepEqual(me.bonus.filter((b) => b.answered).map((b) => b.qid), [3, 4]);
  const staff = await game(env, { action: 'staff-list', pin: '4321', event: ev });
  assert.equal(staff.bonus[4].answers[0].answer, 'Повече време за нетуъркинг');

  // История и година: старата среща в същата година + днешната; Мария (по имейл) събира точки от двете
  const old = `${today.slice(0, 4)}-01-05`, oldEv = 'hr-old';
  await imp(oldEv, `${old}T19:00:00+02:00`, [{ code: 'OLD1', name: 'Мария Петрова', email: 'MARIA@firma.bg' }, { code: 'OLD2', name: 'Петър Петров', email: 'p@x.bg' }]);
  env.DB.raw.exec(`INSERT INTO game_config (key, value, updated_at) VALUES ('event:${oldEv}', '{"bonusOpen":true}', 'x')`);
  const o1 = await game(env, { action: 'join', code: 'OLD1', name: 'Мария Петрова', email: 'Maria@Firma.bg' });
  await game(env, { action: 'join', code: 'OLD2', name: 'Петър Петров', email: 'pold2@test.bg' });
  await game(env, { action: 'bonus', token: o1.token, qid: 0, answer: 'Много интересно' });
  await game(env, { action: 'bonus', token: m.token, qid: 1, answer: 'Разбрах много' });
  const res = await game(env, { action: 'results' });
  assert.equal(res.events.length, 2); assert.equal(res.events[0].slug, ev);   // най-новата първа
  assert.equal(res.events[0].top[0].name, 'Мария П.');
  const year = await game(env, { action: 'season', year: today.slice(0, 4) });
  assert.ok(year.top.some((r) => r.name === 'Мария П.' && r.points === 3 && r.events === 2)); // maria@ от две срещи: 1,5 + 1,5; AAA1 е без имейл → отделно, по име
  assert.equal(shortName('Иван Петров Иванов'), 'Иван И.');
});

test('live: голям екран показва днешната среща, топ 10 и наградите', async () => {
  const env = await setup();
  assert.deepEqual((await game(env, { action: 'live' })).top, []);
  const a = await game(env, { action: 'join', code: 'AAA1', name: 'Мария Петрова', email: 'm@x.bg' });
  await game(env, { action: 'join', code: 'BBB2', name: 'Иван Иванов', email: 'i@x.bg' });
  await game(env, { action: 'staff-config', pin: '4321', event: ev, eventConf: { bonusOpen: true, prizes: 'Вечеря' } });
  await game(env, { action: 'bonus', token: a.token, qid: 3, answer: '4' });
  const d = await game(env, { action: 'live' });
  assert.equal(d.event.slug, ev); assert.equal(d.players, 2); assert.equal(d.prizes, 'Вечеря');
  assert.deepEqual(d.top[0], { place: 1, name: 'Мария П.', points: 1.5 });     // кратко име на екрана
  assert.equal(d.finale, false);
});

test('голям екран: лента, снимки само със съгласие на двамата, финал; гост влиза само по име', async () => {
  const env = await setup();
  const a = await game(env, { action: 'join', code: 'AAA1', name: 'Мария Петрова', email: 'm@x.bg', photoOk: true });
  const b = await game(env, { action: 'join', code: 'BBB2', name: 'Иван Иванов', email: 'i@x.bg' });
  assert.equal(a.photoOk, true); assert.equal(b.photoOk, false);
  await game(env, { action: 'answer', token: b.token, answer: 'София' });
  await game(env, { action: 'lookup', token: a.token, other: 'BBB2' });
  assert.equal((await game(env, { action: 'guess', token: a.token, other: 'BBB2', answer: 'sofia' })).status, 'correct');
  await game(env, { action: 'photo', token: a.token, other: 'BBB2', photo: 'data:image/jpeg;base64,AAAA' });
  let d = await game(env, { action: 'live' });
  assert.deepEqual(d.feed, ['Мария П. се снима с Иван И.']);
  assert.deepEqual(d.photos, []);                                                     // Иван не е дал съгласие
  assert.equal((await game(env, { action: 'live-photo', event: ev, id: 'AAA1|BBB2' })).photo, '');
  await game(env, { action: 'consent', token: b.token, photoOk: true });
  d = await game(env, { action: 'live' });
  assert.deepEqual(d.photos, [{ id: 'AAA1|BBB2', names: 'Мария П. и Иван И.' }]);
  assert.equal((await game(env, { action: 'live-photo', event: ev, id: 'AAA1|BBB2' })).photo, 'data:image/jpeg;base64,AAAA');
  await game(env, { action: 'staff-config', pin: '4321', event: ev, eventConf: { finale: true } });
  assert.equal((await game(env, { action: 'live' })).finale, true);
  // Гост без свой имейл в билета: само име + имейл, без код и без въпрос за купувача
  const g = await game(env, { action: 'join', name: 'Петя Колева', email: 'petya@lichen.bg', noBuyer: true });
  assert.equal(g.status, 'ok'); assert.equal(g.code, 'CCC3');
  assert.equal((await game(env, { action: 'join', name: 'Петя Колева', email: 'druga@lichen.bg', noBuyer: true })).status, 'unknown'); // вече играе
});
