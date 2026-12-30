import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { handleCheckin, pickTable } from '../src/checkin.js';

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
async function setup() {
  const env = { DB: makeDb(), CHECKIN_PIN: '4321' };
  env.DB.raw.exec((await readFile(new URL('../schema.sql', import.meta.url), 'utf8')).replace('  organization TEXT,\n', ''));
  for (const m of ['0038_national_youth_summit.sql', '0039_checkin.sql', '0040_tombola.sql']) env.DB.raw.exec(await readFile(new URL(`../migrations/${m}`, import.meta.url), 'utf8'));
  return env;
}
const call = async (env, path, body, isAdmin = false) => {
  const res = await handleCheckin(new Request(`https://api.test${path}`, { method: 'POST', body: JSON.stringify(body) }), env, new URL(`https://api.test${path}`), {}, isAdmin);
  return res.headers.get('content-type').includes('json') ? res.json() : res.text();
};
const ev = 'bulgarian-hr-network-' + today;
const staff = (env, body) => call(env, '/api/checkin', { pin: '4321', by: 'Красен', event: ev, ...body });

test('pickTable: колеги от една организация на различни маси, иначе най-празната', () => {
  const peers = [{ table_no: 1, organization: 'Лидл' }, { table_no: 2, organization: 'Kaufland' }];
  assert.equal(pickTable(peers, 'лидл ', 3), 3);
  assert.equal(pickTable(peers, 'Лидл', 2), 2);
  assert.equal(pickTable(peers, '', 2), 1);
  assert.equal(pickTable([], 'X', 4), 1);
  assert.equal(pickTable(peers, 'Лидл', 3, 1), 3);          // маси 1 и 2 са пълни (1 място)
  assert.equal(pickTable(peers, 'X', 2, 1), null);           // всички пълни
  assert.equal(pickTable([{ table_no: 1 }, { table_no: 1 }], '', 2, 2), 2);
});

test('внос на билети от tickets.py: само с админ, създава събитието, не дублира', async () => {
  const env = await setup();
  const body = { eventSlug: ev, eventName: 'Bulgarian HR Network', startsAt: `${today}T19:00:00+02:00`,
    tickets: [{ code: 'ab23', name: 'Мария Тестова', email: 'M@x', company: 'Лидл', order: '1' }, { code: 'GH89', name: 'Георги Тестов', company: 'лидл' }, { code: 'JK45', name: 'Иван Тестов', company: 'Kaufland' }] };
  assert.equal((await call(env, '/api/checkin/import', body)).error, 'Authentication required');
  assert.deepEqual(await call(env, '/api/checkin/import', body, true), { created: 3, exists: 0, conflicts: [] });
  assert.deepEqual(await call(env, '/api/checkin/import', body, true), { created: 0, exists: 3, conflicts: [] });
  const other = { ...body, eventSlug: 'drugo-sabitie', eventName: 'Друго', tickets: [{ code: 'AB23', name: 'X' }] };
  assert.deepEqual((await call(env, '/api/checkin/import', other, true)).conflicts, ['AB23']);
});

test('чекиране: ПИН, маси, повторно, друго събитие, търсене, зала, експорт', async () => {
  const env = await setup();
  await call(env, '/api/checkin/import', { eventSlug: ev, eventName: 'HR', startsAt: `${today}T19:00:00+02:00`,
    tickets: [{ code: 'AB23', name: 'Мария Тестова', company: 'Лидл' }, { code: 'GH89', name: 'Георги Тестов', company: 'лидл' }, { code: 'JK45', name: 'Иван Тестов', company: '' }] }, true);
  await call(env, '/api/checkin/import', { eventSlug: 'old-event', eventName: 'Старо', startsAt: '2026-01-01T19:00:00+02:00', tickets: [{ code: 'OLD1', name: 'Петя' }] }, true);

  assert.equal((await call(env, '/api/checkin', { pin: 'nope', event: ev })).status, 'pin');
  const evs = await staff(env, { action: 'events' });
  assert.equal(evs.current, ev);
  assert.deepEqual(evs.events.map((e) => e.total), [3]); // старото събитие не е сред предстоящите…
  assert.equal(evs.past.length, 1);                      // …а сред миналите, само за преглед
  const old = evs.past[0];
  const code = env.DB.raw.prepare('SELECT a.ticket_token t FROM attendees a JOIN orders o ON o.id = a.order_id JOIN events e ON e.id = o.event_id WHERE e.slug = ?').get(old.slug).t;
  assert.equal((await staff(env, { event: old.slug, code })).status, 'past');
  assert.match(await staff(env, { event: old.slug, action: 'export' }), new RegExp(code));
  assert.equal((await staff(env, { action: 'events' })).past[0].in, old.in); // нищо не е отбелязано

  let r = await staff(env, { code: 'ab23' });
  assert.deepEqual([r.status, r.name, r.company, r.table, r.by, r.count.in, r.count.total], ['ok', 'Мария Тестова', 'Лидл', 1, 'Красен', 1, 3]);
  r = await staff(env, { code: 'GH89' });
  assert.equal(r.table, 2); // същата фирма → не на маса 1
  r = await staff(env, { code: 'AB23' });
  assert.deepEqual([r.status, r.by, r.table], ['already', 'Красен', 1]);
  assert.equal((await staff(env, { code: 'OLD1' })).status, 'otherdate');
  assert.equal((await staff(env, { code: 'ZZZZ' })).status, 'unknown');

  const offline = new Date(Date.now() - 5 * 60e3).toISOString();
  r = await staff(env, { code: 'JK45', at: offline });
  assert.equal(env.DB.raw.prepare("SELECT checked_in_at FROM attendees WHERE ticket_token='JK45'").get().checked_in_at, offline);

  assert.deepEqual((await staff(env, { action: 'search', q: 'тест' })).results.map((x) => x.code).sort(), ['AB23', 'GH89', 'JK45']);
  assert.deepEqual((await staff(env, { action: 'search', q: 'т' })).results, []);
  const h = await staff(env, { action: 'hall' });
  assert.deepEqual(h.count, { in: 3, total: 3 });
  assert.deepEqual(h.tables.filter((t) => t.people.length).map((t) => `${t.n}:${t.people.map((p) => p.name).join('+')}`), ['1:Мария Тестова', '2:Георги Тестов', '3:Иван Тестов']);
  assert.equal(h.tables.length, 6); // празните маси също се връщат
  const s2 = await staff(env, { action: 'setup', tables: 12, seats: 1 });
  assert.deepEqual([s2.setup.tables, s2.setup.seats, s2.tables.length], [12, 1, 12]);
  assert.equal((await staff(env, { action: 'setup', tables: 0, seats: 1 })).status, 'invalid');
  const csv = await staff(env, { action: 'export' });
  assert.match(csv, /Мария Тестова","Лидл","AB23"/);
  assert.doesNotMatch(csv, /@/); // без имейли и телефони
});

test('след 30 грешни ПИН-а спира и за верния', async () => {
  const env = await setup();
  for (let i = 0; i < 30; i++) await call(env, '/api/checkin', { pin: String(i) });
  assert.equal((await call(env, '/api/checkin', { pin: '4321', action: 'events' })).status, 'locked');
});

test('томбола: записва се на сървъра, по-старо записване не затрива по-новото', async () => {
  const env = await setup();
  assert.deepEqual(await staff(env, { action: 'tombola-get' }), { status: 'ok', state: null, at: 0 });
  const st = { prizes: [{ id: 1, name: 'Книга', count: 2 }], winners: [{ key: 'AB23', name: 'Мария Тестова', prize: 1 }], absent: [] };
  assert.deepEqual((await staff(env, { action: 'tombola-save', state: st, at: 2000 })).state, st);
  await staff(env, { action: 'tombola-save', state: { ...st, winners: [] }, at: 1000 });
  const got = await staff(env, { action: 'tombola-get' });
  assert.equal(got.state.winners[0].name, 'Мария Тестова');
  assert.equal(got.at, 2000);
  assert.equal((await staff(env, { action: 'tombola-save', state: 'x' })).status, 'invalid');
  assert.equal((await call(env, '/api/checkin', { pin: 'грешен', event: ev, action: 'tombola-get' })).status, 'pin');
});
