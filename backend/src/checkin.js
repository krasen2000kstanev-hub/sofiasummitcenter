// Чекиране на входа за всички събития. Страница: /events/checkin/.
// POST /api/checkin        — екипът на входа, с ПИН (secret CHECKIN_PIN).
// POST /api/checkin/import — билети, издадени извън сайта (Bulgarian HR Network, tickets.py), с админ парола.

const MAX_BAD_PIN = 30;
const LOCK_MS = 10 * 60 * 1000;
const clean = (value, max = 240) => String(value ?? '').trim().slice(0, max);
const norm = (value) => clean(value).toLocaleLowerCase('bg');
const json = (data, status, headers) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const sofiaTime = (iso) => (iso ? new Intl.DateTimeFormat('bg-BG', { timeZone: 'Europe/Sofia', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)) : '');
const sofiaDate = (iso) => new Intl.DateTimeFormat('bg-BG', { timeZone: 'Europe/Sofia', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso));

const TICKET_SQL = `SELECT a.id, a.full_name, a.organization, a.ticket_token, a.checked_in_at, a.checked_in_by, a.table_no, e.id event_id, e.slug, e.name event_name, e.starts_at, e.tables, e.seats
  FROM attendees a JOIN orders o ON o.id = a.order_id JOIN events e ON e.id = o.event_id WHERE o.status = 'paid'`;

/** Маса за новодошъл: само маси със свободно място; без колега от същата организация, после най-празната.
 *  null = всички маси са пълни. seats = 0 → без ограничение. */
export function pickTable(peers, organization, tables, seats = 0) {
  const org = norm(organization);
  let best = null, bestScore = Infinity;
  for (let n = 1; n <= tables; n++) {
    const at = peers.filter((p) => Number(p.table_no) === n);
    if (seats > 0 && at.length >= seats) continue;
    const clash = org ? at.filter((p) => norm(p.organization) === org).length : 0;
    const score = clash * 1000 + at.length;
    if (score < bestScore) { best = n; bestScore = score; }
  }
  return best;
}

export async function pinCheck(env, pin) {
  const row = await env.DB.prepare('SELECT count, reset_at FROM checkin_fails WHERE id = 1').first();
  const active = row && row.reset_at > new Date().toISOString();
  if (active && row.count >= MAX_BAD_PIN) return 'locked';
  if (env.CHECKIN_PIN && clean(pin, 100) === env.CHECKIN_PIN) return 'ok';
  const resetAt = new Date(Date.now() + LOCK_MS).toISOString();
  await env.DB.prepare('INSERT INTO checkin_fails (id, count, reset_at) VALUES (1, 1, ?) ON CONFLICT(id) DO UPDATE SET count = CASE WHEN reset_at > ? THEN count + 1 ELSE 1 END, reset_at = CASE WHEN reset_at > ? THEN reset_at ELSE excluded.reset_at END')
    .bind(resetAt, new Date().toISOString(), new Date().toISOString()).run();
  return 'pin';
}

async function eventRows(env, slug) {
  return (await env.DB.prepare(`${TICKET_SQL} AND e.slug = ?`).bind(slug).all()).results || [];
}
const countOf = (rows) => ({ in: rows.filter((r) => r.checked_in_at).length, total: rows.length });

// Събитие отпреди повече от 2 дни е минало: гледа се, но вече не се чекира в него.
const cutoff = () => new Date(Date.now() - 2 * 86400e3).toISOString().slice(0, 10);

async function check(env, body) {
  const code = clean(body.code, 20).toUpperCase();
  const rows = await eventRows(env, clean(body.event, 120));
  const count = countOf(rows);
  const ticket = code && await env.DB.prepare(`${TICKET_SQL} AND a.ticket_token = ?`).bind(code).first();
  if (!ticket) return { status: 'unknown', code, count };
  if (ticket.slug !== clean(body.event, 120)) return { status: 'otherdate', code, name: ticket.full_name, date: `${ticket.event_name}, ${sofiaDate(ticket.starts_at)}`, count };
  if (ticket.starts_at.slice(0, 10) < cutoff()) return { status: 'past', code, name: ticket.full_name, count };
  if (ticket.checked_in_at) return { status: 'already', code, name: ticket.full_name, time: sofiaTime(ticket.checked_in_at), by: ticket.checked_in_by || '', table: ticket.table_no || '', count };
  const table = pickTable(rows.filter((r) => r.checked_in_at), ticket.organization, Number(ticket.tables) || 6, Number(ticket.seats) || 0);
  // Офлайн чекиране идва по-късно с часа на идване (at); приема се само ако е от последните 12 часа.
  const at = Date.parse(body.at);
  const when = at && at <= Date.now() && Date.now() - at < 12 * 3600e3 ? new Date(at).toISOString() : new Date().toISOString();
  const updated = await env.DB.prepare('UPDATE attendees SET checked_in_at = ?, checked_in_by = ?, table_no = ? WHERE id = ? AND checked_in_at IS NULL')
    .bind(when, clean(body.by, 40), table, ticket.id).run();
  if (!updated.meta?.changes) return check(env, body); // друг телефон го чекира в същия миг
  return { status: 'ok', code, name: ticket.full_name, company: ticket.organization || '', time: sofiaTime(when), by: clean(body.by, 40), table: table || '', full: !table, count: { in: count.in + 1, total: count.total } };
}

async function events(env) {
  const load = async (when, order) => (await env.DB.prepare(`SELECT e.slug, e.name, e.starts_at, COUNT(*) total, COUNT(a.checked_in_at) came
    FROM events e JOIN orders o ON o.event_id = e.id AND o.status = 'paid' JOIN attendees a ON a.order_id = o.id
    WHERE substr(e.starts_at, 1, 10) ${when} ? GROUP BY e.id ORDER BY e.starts_at ${order} LIMIT 100`).bind(cutoff()).all()).results || [];
  const today = sofiaDate(new Date().toISOString());
  const view = (r) => ({ slug: r.slug, name: r.name, date: sofiaDate(r.starts_at), total: r.total, in: r.came });
  const list = (await load('>=', 'ASC')).map(view), past = (await load('<', 'DESC')).map(view);
  return { status: 'ok', events: list, past, current: (list.find((e) => e.date === today) || list[0] || {}).slug || '' };
}

async function hall(env, body) {
  const slug = clean(body.event, 120);
  const ev = await env.DB.prepare('SELECT tables, seats FROM events WHERE slug = ?').bind(slug).first();
  if (!ev) return { status: 'ok', count: { in: 0, total: 0 }, tables: [], setup: { tables: 0, seats: 0 } };
  const rows = await eventRows(env, slug);
  const tables = {};
  for (let n = 1; n <= ev.tables; n++) tables[n] = []; // празните маси също се виждат
  for (const r of rows.filter((x) => x.checked_in_at).sort((a, b) => (a.checked_in_at < b.checked_in_at ? -1 : 1))) {
    (tables[r.table_no || '?'] ||= []).push({ name: r.full_name, company: r.organization || '', time: sofiaTime(r.checked_in_at), by: r.checked_in_by || '' });
  }
  const order = (n) => (n === '?' ? Infinity : Number(n));
  return { status: 'ok', count: countOf(rows), setup: { tables: ev.tables, seats: ev.seats },
    tables: Object.keys(tables).sort((a, b) => order(a) - order(b)).map((n) => ({ n, people: tables[n] })) };
}

/** Брой маси и места за събитието. Вече седналите остават по местата си. */
async function setup(env, body) {
  const tables = Math.trunc(Number(body.tables)), seats = Math.trunc(Number(body.seats));
  if (!(tables >= 1 && tables <= 200) || !(seats >= 0 && seats <= 100)) return { status: 'invalid' };
  await env.DB.prepare('UPDATE events SET tables = ?, seats = ? WHERE slug = ?').bind(tables, seats, clean(body.event, 120)).run();
  return hall(env, body);
}

async function search(env, body) {
  const q = norm(body.q);
  if (q.length < 2) return { status: 'ok', results: [] };
  const rows = await eventRows(env, clean(body.event, 120));
  return { status: 'ok', results: rows.filter((r) => norm(r.full_name).includes(q)).slice(0, 8)
    .map((r) => ({ code: r.ticket_token, name: r.full_name, time: sofiaTime(r.checked_in_at), table: r.table_no || '' })) };
}

async function exportCsv(env, body, headers) {
  const rows = await eventRows(env, clean(body.event, 120));
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['Име', 'Организация', 'Код', 'Дошъл в', 'Проверил', 'Маса'],
    ...rows.sort((a, b) => a.full_name.localeCompare(b.full_name, 'bg')).map((r) => [r.full_name, r.organization, r.ticket_token, sofiaTime(r.checked_in_at), r.checked_in_by, r.table_no])];
  return new Response('﻿' + lines.map((l) => l.map(cell).join(',')).join('\n'), { headers: { ...headers, 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store' } });
}

/** Билети, издадени извън сайта: събитието се създава при нужда, вече съществуващите кодове се пропускат. */
async function importTickets(env, body) {
  const slug = clean(body.eventSlug, 80).toLowerCase();
  if (!/^[a-z0-9-]+$/.test(slug)) return [400, { error: 'Невалиден eventSlug' }];
  let event = await env.DB.prepare('SELECT id FROM events WHERE slug = ?').bind(slug).first();
  const stamp = new Date().toISOString();
  if (!event) {
    if (!clean(body.eventName) || Number.isNaN(Date.parse(body.startsAt))) return [400, { error: 'Ново събитие иска eventName и startsAt' }];
    event = { id: `event-${slug}` };
    await env.DB.batch([
      env.DB.prepare("INSERT INTO events (id, slug, name, starts_at, venue, capacity, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'Sofia Summit Center', 1000, 'closed', ?, ?)").bind(event.id, slug, clean(body.eventName, 160), clean(body.startsAt, 40), stamp, stamp),
      env.DB.prepare("INSERT INTO ticket_types (id, event_id, ticket_key, name, price_cents, currency, active) VALUES (?, ?, 'imported', 'Билет', 0, 'EUR', 0)").bind(`ticket-${slug}`, event.id)
    ]);
  }
  const result = { created: 0, exists: 0, conflicts: [] };
  for (const t of (body.tickets || []).slice(0, 500)) {
    const code = clean(t.code, 20).toUpperCase(), name = clean(t.name, 120);
    if (!code || !name) continue;
    const found = await env.DB.prepare('SELECT o.event_id FROM attendees a JOIN orders o ON o.id = a.order_id WHERE a.ticket_token = ?').bind(code).first();
    if (found) { found.event_id === event.id ? result.exists++ : result.conflicts.push(code); continue; }
    const orderId = `ord_${crypto.randomUUID()}`, email = clean(t.email, 160).toLowerCase();
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO orders (id, event_id, ticket_type_id, buyer_name, buyer_email, buyer_phone, attendee_count, amount_cents, currency, status, payment_reference, expires_at, paid_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, '', 1, 0, 'EUR', 'paid', ?, ?, ?, ?, ?)`).bind(orderId, event.id, `ticket-${slug}`, name, email, `import:${clean(t.order, 60)}`, stamp, stamp, stamp, stamp),
      env.DB.prepare('INSERT INTO attendees (id, order_id, attendee_no, full_name, email, organization, ticket_token) VALUES (?, ?, 1, ?, ?, ?, ?)').bind(`att_${crypto.randomUUID()}`, orderId, name, email, clean(t.company, 160), code)
    ]);
    result.created++;
  }
  return [200, result];
}

/** Томбола: цялото състояние (награди, печеливши, извадени) на събитието като JSON. at = кога е променено в браузъра. */
async function tombolaGet(env, body) {
  const row = await env.DB.prepare('SELECT state, updated_at FROM tombola WHERE event_slug = ?').bind(clean(body.event, 120)).first();
  return { status: 'ok', state: row ? JSON.parse(row.state) : null, at: row?.updated_at || 0 };
}
async function tombolaSave(env, body) {
  const state = JSON.stringify(body.state ?? null), at = Math.trunc(Number(body.at)) || Date.now();
  if (!body.state || typeof body.state !== 'object' || state.length > 200000) return { status: 'invalid' };
  // По-старо записване (бавна мрежа, друго устройство) не затрива по-новото.
  await env.DB.prepare('INSERT INTO tombola (event_slug, state, updated_at, updated_by) VALUES (?, ?, ?, ?) ON CONFLICT(event_slug) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at, updated_by = excluded.updated_by WHERE excluded.updated_at >= tombola.updated_at')
    .bind(clean(body.event, 120), state, at, clean(body.by, 40)).run();
  return tombolaGet(env, body);
}

export async function handleCheckin(request, env, url, headers, isAdmin) {
  if (request.method !== 'POST' || !url.pathname.startsWith('/api/checkin')) return null;
  const body = await request.json().catch(() => ({}));
  if (url.pathname === '/api/checkin/import') {
    if (!isAdmin) return json({ error: 'Authentication required' }, 401, headers);
    const [status, data] = await importTickets(env, body);
    return json(data, status, headers);
  }
  if (url.pathname !== '/api/checkin') return null;
  const auth = await pinCheck(env, body.pin);
  if (auth !== 'ok') return json({ status: auth }, 200, headers);
  if (body.action === 'export') return exportCsv(env, body, headers);
  const action = { events, hall, setup, search, check, 'tombola-get': tombolaGet, 'tombola-save': tombolaSave }[body.action || 'check'];
  if (!action) return json({ error: 'Unknown action' }, 400, headers);
  return json(await action(env, body), 200, headers);
}
