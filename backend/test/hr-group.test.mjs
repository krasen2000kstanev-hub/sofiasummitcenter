import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { handleHrGroup, validateGroup } from '../src/hr-group.js';

const db = new DatabaseSync(':memory:');
db.exec((await readFile(new URL('../migrations/0043_hr_groups.sql', import.meta.url), 'utf8')).split('-- Играта:')[0]); // частта за играта е тествана в game.test
const wrap = (sql) => { let p = []; return { bind(...v) { p = v; return this; }, async run() { db.prepare(sql).run(...p); return {}; }, async all() { return { results: db.prepare(sql).all(...p) }; } }; };
const env = { DB: { prepare: wrap } };
const call = async (path, body, admin = false) => { const r = await handleHrGroup(new Request('https://api.test' + path, { method: 'POST', body: JSON.stringify(body) }), env, new URL('https://api.test' + path), {}, admin); return [r.status, await r.json()]; };

test('validateGroup: 2–5 билета, само име и фамилия са задължителни за колегите', () => {
  const ok = { quantity: 2, buyerEmail: 'M@firma.bg', buyerName: 'Мария Петрова', attendees: [{ name: 'Георги Георгиев', position: 'HR', email: 'g@firma.bg' }] };
  assert.deepEqual(validateGroup(ok).errors, []);
  assert.equal(validateGroup(ok).data.buyerEmail, 'm@firma.bg');
  assert.ok(validateGroup({ ...ok, quantity: 6 }).errors.length);
  assert.ok(validateGroup({ ...ok, quantity: 3 }).errors.length);                                   // липсва човек 3
  assert.ok(validateGroup({ ...ok, attendees: [{ name: 'Георги', email: 'g@firma.bg' }] }).errors.length); // без фамилия
  assert.ok(validateGroup({ ...ok, attendees: [{ name: 'Георги Георгиев', email: 'нещо' }] }).errors.length); // грешен имейл
  assert.deepEqual(validateGroup({ ...ok, attendees: [{ name: 'Георги Георгиев' }] }).errors, []);              // без позиция и имейл е ок
});

test('записване и четене по имейла на купувача само с админ', async () => {
  const [st, r] = await call('/api/hr-group', { quantity: 3, buyerEmail: 'maria@firma.bg', buyerName: 'Мария Петрова', attendees: [{ name: 'Георги Георгиев', position: 'HR', email: 'g@firma.bg' }, { name: 'Ана Иванова', email: 'ana@firma.bg' }] });
  assert.equal(st, 201); assert.equal(r.status, 'ok');
  assert.equal((await call('/api/hr-group', { quantity: 2 }))[0], 400);
  assert.equal((await call('/api/hr-group/list', { email: 'maria@firma.bg' }))[0], 401);
  const [, list] = await call('/api/hr-group/list', { email: 'MARIA@firma.bg' }, true);
  assert.equal(list.groups[0].quantity, 3);
  assert.deepEqual(list.groups[0].attendees.map((a) => a.email), ['g@firma.bg', 'ana@firma.bg']);
});
