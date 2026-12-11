// Игра за запознанства на събитията. Страници: /events/bulgarian-hr-network/igra/ (играчи), /events/checkin/igra/ (екип с ПИН).
// POST /api/game — играчите (без ПИН, с ключ token от входа) и екипът (action staff-*, с CHECKIN_PIN).
// Точки за едно запознанство: 1 за верен таен отговор + 2 за снимка + 3 за одобрен пост = до 6.
import { pinCheck } from './checkin.js';

// Въпроси с кратък отговор (една-две думи или число), за да може другият да го познае и играта да го признае.
export const QUESTIONS = [
  'В кой град си роден/а?',
  'Как се казва домашният ти любимец (или как би го кръстил/а)?',
  'Коя е любимата ти храна?',
  'Кой спорт тренираш или обичаш да гледаш?',
  'В коя държава би заминал/а на почивка утре?',
  'Какъв беше прякорът ти като дете?',
  'На колко езика говориш?',
  'Колко години работиш в професията си?',
  'Кое е любимото ти питие?',
  'На какъв инструмент свириш или би искал/а да свириш?',
  'Кой е любимият ти град в България?',
  'Кое е любимото ти животно?'
];
export const BONUS = [
  'Кое е най-интересното, което каза лекторът?',
  'Какво разбра от лекцията?',
  'Кой лектор ти беше най-интересен?',
  'Доволен ли си от срещата? Оцени от 1 до 5.',
  'Обратна връзка към нас: какво да подобрим?'
];
const BONUS_POINTS = 1.5;
const MAX_ATTEMPTS = 3;
const MAX_PHOTO = 450000; // data URL, телефонът смалява снимката преди качване

const clean = (value, max = 240) => String(value ?? '').trim().slice(0, max);
const json = (data, status, headers) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const now = () => new Date().toISOString();

const LAT = { a: 'а', b: 'б', c: 'ц', d: 'д', e: 'е', f: 'ф', g: 'г', h: 'х', i: 'и', j: 'дж', k: 'к', l: 'л', m: 'м', n: 'н', o: 'о', p: 'п', q: 'к', r: 'р', s: 'с', t: 'т', u: 'у', v: 'в', w: 'в', x: 'кс', y: 'й', z: 'з' };
/** Отговор за сравнение: малки букви, латиница → кирилица, без пунктуация и излишни интервали. */
export function normAnswer(value) {
  return clean(value, 300).toLocaleLowerCase('bg')
    .replace(/sht|sh|ch|zh|yu|ya|ts/g, (m) => ({ sht: 'щ', sh: 'ш', ch: 'ч', zh: 'ж', yu: 'ю', ya: 'я', ts: 'ц' }[m]))
    .replace(/[a-z]/g, (c) => LAT[c])
    .replace(/[ъь]/g, 'а').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
}
function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}
/** Верен отговор с толеранс: дребни печатни грешки, или едното съдържа другото (поне 4 букви). */
export function answersMatch(given, secret) {
  const a = normAnswer(given), b = normAnswer(secret);
  if (!a || !b) return false;
  if (a === b) return true;
  const short = a.length < b.length ? a : b, long = a.length < b.length ? b : a;
  if (short.length >= 4 && long.includes(short)) return true;
  return distance(a, b) <= (long.length <= 5 ? 1 : long.length <= 12 ? 2 : 3);
}

const TICKET_SQL = `SELECT a.full_name, a.ticket_token, a.email, o.buyer_email, e.slug, e.name event_name, e.starts_at
  FROM attendees a JOIN orders o ON o.id = a.order_id JOIN events e ON e.id = o.event_id WHERE o.status = 'paid' AND a.ticket_token = ?`;
const points = (m) => (m.answer_ok ? 1 : 0) + (m.photo ? 2 : 0) + (m.post_status === 'approved' ? 3 : 0);
/** Публично име: „Мария П.“ */
export const shortName = (name) => { const [first, ...rest] = clean(name, 80).split(/\s+/); return rest.length ? `${first} ${rest[rest.length - 1][0]}.` : first; };

async function getConf(env, key, fallback = {}) {
  const row = await env.DB.prepare('SELECT value FROM game_config WHERE key = ?').bind(key).first();
  try { return row ? JSON.parse(row.value) : fallback; } catch { return fallback; }
}
async function setConf(env, key, value) {
  await env.DB.prepare('INSERT INTO game_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .bind(key, JSON.stringify(value), now()).run();
}

async function player(env, token) {
  return clean(token, 80) && env.DB.prepare('SELECT * FROM game_players WHERE token = ?').bind(clean(token, 80)).first();
}
async function scores(env, slug) {
  const players = (await env.DB.prepare('SELECT code, name FROM game_players WHERE event_slug = ?').bind(slug).all()).results || [];
  const meets = (await env.DB.prepare('SELECT code, answer_ok, photo, post_status FROM game_meets WHERE event_slug = ?').bind(slug).all()).results || [];
  const bonus = (await env.DB.prepare('SELECT code, COUNT(*) n FROM game_bonus WHERE event_slug = ? GROUP BY code').bind(slug).all()).results || [];
  const total = Object.fromEntries(players.map((p) => [p.code, 0]));
  for (const m of meets) total[m.code] = (total[m.code] || 0) + points(m);
  for (const b of bonus) total[b.code] = (total[b.code] || 0) + b.n * BONUS_POINTS;
  return players.map((p) => ({ code: p.code, name: p.name, points: total[p.code] || 0 }))
    .sort((x, y) => y.points - x.points || x.name.localeCompare(y.name, 'bg'));
}
const top = (list) => list.slice(0, 10).map(({ name, points: p }, i) => ({ place: i + 1, name, points: p }));

/** Името от входа съвпада ли с името на билета: всяка написана дума (поне 2) е близка до дума от билета. */
export function nameMatch(given, ticketName) {
  const want = normAnswer(given).split(' ').filter(Boolean), have = normAnswer(ticketName).split(' ').filter(Boolean);
  return want.length >= 2 && want.every((w) => have.some((h) => h === w || (w.length > 3 && distance(w, h) <= 1)));
}

/** Билет по имейл + име: за хората, които не помнят кода (и за +1, +2…, купени от друг, ако имат свой имейл). */
async function ticketByEmail(env, email, name) {
  const from = new Date(Date.now() - 86400e3).toISOString().slice(0, 10);
  const rows = (await env.DB.prepare(`SELECT a.full_name, a.ticket_token, e.slug, e.starts_at FROM attendees a JOIN orders o ON o.id = a.order_id JOIN events e ON e.id = o.event_id
    WHERE o.status = 'paid' AND (lower(a.email) = ? OR lower(o.buyer_email) = ?) AND substr(e.starts_at, 1, 10) >= ? ORDER BY e.starts_at`).bind(email, email, from).all()).results || [];
  return rows.find((r) => nameMatch(name, r.full_name)) || null;
}

/** Гост (+1), записан без свой имейл (билетът е на имейла на купувача): търси се по името, само ако е точно един
 *  и още не играе. Не важи, ако имейлът е на друг билет – тогава човекът има свой билет и трябва да е с него. */
async function guestByName(env, email, name) {
  const from = new Date(Date.now() - 86400e3).toISOString().slice(0, 10);
  const own = await env.DB.prepare(`SELECT 1 FROM attendees a JOIN orders o ON o.id = a.order_id WHERE o.status = 'paid' AND (lower(a.email) = ? OR lower(o.buyer_email) = ?) LIMIT 1`).bind(email, email).first();
  if (own) return null;
  const rows = ((await env.DB.prepare(`SELECT a.full_name, a.ticket_token, e.slug FROM attendees a JOIN orders o ON o.id = a.order_id JOIN events e ON e.id = o.event_id
    WHERE o.status = 'paid' AND (a.email IS NULL OR a.email = '' OR lower(a.email) = lower(o.buyer_email)) AND substr(e.starts_at, 1, 10) >= ?
      AND NOT EXISTS (SELECT 1 FROM game_players g WHERE g.event_slug = e.slug AND g.code = a.ticket_token)`).bind(from).all()).results || []).filter((r) => nameMatch(name, r.full_name));
  return rows.length === 1 ? rows[0] : null;
}

/** Вход: име + личен имейл (задължителен – за покани и класирането за годината) + код от билета по желание.
 *  Без код билетът се търси по личния имейл, после по имейла на човека, който е купил билета (за +1). */
async function join(env, body) {
  let code = clean(body.code, 20).toUpperCase();
  const name = clean(body.name, 80), email = clean(body.email, 160).toLowerCase(), buyer = clean(body.buyerEmail, 160).toLowerCase();
  if (name.split(/\s+/).length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { status: 'invalid', error: 'Напиши име и фамилия и своя имейл.' };
  if (!code) {
    const found = (await ticketByEmail(env, email, name)) || (buyer && await ticketByEmail(env, buyer, name)) || (body.noBuyer && await guestByName(env, email, name));
    if (!found) return buyer || body.noBuyer
      ? { status: 'unknown', error: 'Не намерихме билет. Опитай с кода от билета или се обърни към екипа на входа.' }
      : { status: 'needbuyer', error: 'Не намерихме билет на този имейл. Ако някой друг ти е купил билета, напиши неговия имейл.' };
    code = found.ticket_token;
  }
  const ticket = await env.DB.prepare(TICKET_SQL).bind(code).first();
  if (!ticket) return { status: 'unknown', error: 'Няма такъв билет. Провери кода.' };
  const found = await env.DB.prepare('SELECT * FROM game_players WHERE event_slug = ? AND code = ?').bind(ticket.slug, code).first();
  if (found) {
    // Същият човек от нов телефон: пуска се само със същото име, с което е влязъл първия път.
    if (normAnswer(found.name) !== normAnswer(name)) return { status: 'taken', error: 'С този код вече играе друг човек. Обърни се към екипа.' };
    await env.DB.prepare('UPDATE game_players SET email = ?, invite_ok = MAX(invite_ok, ?), photo_ok = MAX(photo_ok, ?) WHERE token = ?').bind(email, body.invite ? 1 : 0, body.photoOk ? 1 : 0, found.token).run();
    return { status: 'ok', token: found.token, ...(await me(env, { token: found.token })) };
  }
  const used = (await env.DB.prepare('SELECT question, COUNT(*) n FROM game_players WHERE event_slug = ? GROUP BY question').bind(ticket.slug).all()).results || [];
  const counts = QUESTIONS.map((_, i) => used.find((u) => u.question === i)?.n || 0);
  const min = Math.min(...counts), pool = counts.map((n, i) => (n === min ? i : -1)).filter((i) => i >= 0);
  const question = pool[crypto.getRandomValues(new Uint32Array(1))[0] % pool.length];
  const token = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO game_players (event_slug, code, name, email, invite_ok, photo_ok, token, question, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
    .bind(ticket.slug, code, name, email, body.invite ? 1 : 0, body.photoOk ? 1 : 0, token, question, now()).run();
  return join(env, { ...body, code }); // при едновременен вход от два телефона печели първият запис
}

async function me(env, body) {
  const p = await player(env, body.token);
  if (!p) return { status: 'login' };
  const meets = (await env.DB.prepare('SELECT m.other, m.attempts, m.answer_ok, m.photo, m.post_status, g.name FROM game_meets m JOIN game_players g ON g.event_slug = m.event_slug AND g.code = m.other WHERE m.event_slug = ? AND m.code = ? ORDER BY m.updated_at DESC')
    .bind(p.event_slug, p.code).all()).results || [];
  const list = await scores(env, p.event_slug);
  const place = list.findIndex((s) => s.code === p.code) + 1;
  const ev = await getConf(env, `event:${p.event_slug}`), season = await getConf(env, 'season');
  const done = new Set(((await env.DB.prepare('SELECT qid FROM game_bonus WHERE event_slug = ? AND code = ?').bind(p.event_slug, p.code).all()).results || []).map((r) => r.qid));
  return {
    status: 'ok', code: p.code, name: p.name, question: QUESTIONS[p.question], answered: Boolean(p.answer), photoOk: Boolean(p.photo_ok),
    bonusOpen: Boolean(ev.bonusOpen), bonusPoints: BONUS_POINTS, bonus: BONUS.map((q, qid) => ({ qid, question: q, answered: done.has(qid) })),
    prizes: ev.prizes || '', yearPrize: season.yearPrize || '', promo: season.promo || null,
    points: list[place - 1]?.points || 0, place, players: list.length, top: top(list),
    meets: meets.map((m) => ({ code: m.other, name: m.name, answerOk: Boolean(m.answer_ok), attemptsLeft: MAX_ATTEMPTS - m.attempts, photo: Boolean(m.photo), post: m.post_status, points: points(m) }))
  };
}

async function answer(env, body) {
  const p = await player(env, body.token);
  if (!p) return { status: 'login' };
  const text = clean(body.answer, 200);
  if (!text) return { status: 'invalid', error: 'Напиши отговор.' };
  // След като някой вече го е познал, тайният отговор не се сменя.
  const guessed = await env.DB.prepare('SELECT 1 FROM game_meets WHERE event_slug = ? AND other = ? AND answer_ok = 1').bind(p.event_slug, p.code).first();
  if (p.answer && guessed) return { status: 'locked', error: 'Някой вече позна отговора ти, не може да се сменя.' };
  await env.DB.prepare('UPDATE game_players SET answer = ? WHERE token = ?').bind(text, p.token).run();
  return me(env, body);
}

async function otherOf(env, p, code) {
  const other = clean(code, 20).toUpperCase();
  if (!other || other === p.code) return [null, { status: 'invalid', error: 'Въведи кода на човека, с когото се запознаваш.' }];
  const o = await env.DB.prepare('SELECT * FROM game_players WHERE event_slug = ? AND code = ?').bind(p.event_slug, other).first();
  if (!o) return [null, { status: 'unknown', error: 'Този човек още не е влязъл в играта.' }];
  if (!o.answer) return [null, { status: 'unanswered', error: `${o.name} още не е отговорил/а на тайния си въпрос.` }];
  return [o, null];
}

async function lookup(env, body) {
  const p = await player(env, body.token);
  if (!p) return { status: 'login' };
  const [o, err] = await otherOf(env, p, body.other);
  if (err) return err;
  const m = await env.DB.prepare('SELECT * FROM game_meets WHERE event_slug = ? AND code = ? AND other = ?').bind(p.event_slug, p.code, o.code).first();
  return { status: 'ok', other: o.code, name: o.name, question: QUESTIONS[o.question], answerOk: Boolean(m?.answer_ok), attemptsLeft: MAX_ATTEMPTS - (m?.attempts || 0) };
}

async function guess(env, body) {
  const p = await player(env, body.token);
  if (!p) return { status: 'login' };
  const [o, err] = await otherOf(env, p, body.other);
  if (err) return err;
  const m = await env.DB.prepare('SELECT * FROM game_meets WHERE event_slug = ? AND code = ? AND other = ?').bind(p.event_slug, p.code, o.code).first();
  if (m?.answer_ok) return { status: 'already', name: o.name };
  if ((m?.attempts || 0) >= MAX_ATTEMPTS) return { status: 'noattempts', name: o.name };
  const ok = answersMatch(body.answer, o.answer) ? 1 : 0;
  await env.DB.prepare(`INSERT INTO game_meets (event_slug, code, other, attempts, answer_ok, updated_at) VALUES (?, ?, ?, 1, ?, ?)
    ON CONFLICT(event_slug, code, other) DO UPDATE SET attempts = attempts + 1, answer_ok = MAX(answer_ok, excluded.answer_ok), updated_at = excluded.updated_at`)
    .bind(p.event_slug, p.code, o.code, ok, now()).run();
  return { status: ok ? 'correct' : 'wrong', name: o.name, attemptsLeft: MAX_ATTEMPTS - (m?.attempts || 0) - 1 };
}

/** Снимка и пост се дават само за вече познат човек (верен таен отговор). */
async function meetFor(env, body) {
  const p = await player(env, body.token);
  if (!p) return [null, null, { status: 'login' }];
  const m = await env.DB.prepare('SELECT * FROM game_meets WHERE event_slug = ? AND code = ? AND other = ? AND answer_ok = 1').bind(p.event_slug, p.code, clean(body.other, 20).toUpperCase()).first();
  if (!m) return [null, null, { status: 'invalid', error: 'Първо познай тайния отговор на този човек.' }];
  return [p, m, null];
}

const isImage = (data) => /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data) && data.length <= MAX_PHOTO;

async function photo(env, body) {
  const [p, m, err] = await meetFor(env, body);
  if (err) return err;
  const data = String(body.photo || '');
  if (!isImage(data)) return { status: 'invalid', error: 'Снимката не стана. Опитай пак.' };
  await env.DB.prepare('UPDATE game_meets SET photo = ?, updated_at = ? WHERE event_slug = ? AND code = ? AND other = ?').bind(data, now(), p.event_slug, p.code, m.other).run();
  return me(env, body);
}

async function post(env, body) {
  const [p, m, err] = await meetFor(env, body);
  if (err) return err;
  // Скрийншот на поста (пази се в post_url): екипът го проверява по-лесно от линк.
  const shot = String(body.shot || '');
  if (!isImage(shot)) return { status: 'invalid', error: 'Скрийншотът не стана. Опитай пак.' };
  // Точките идват веднага; екипът може да откаже поста по-късно и тогава 3-те точки падат.
  if (m.post_status === 'approved') return { status: 'already' };
  if (m.post_status === 'rejected') return { status: 'rejected', error: 'Екипът отказа този пост и отне точките за него.' };
  await env.DB.prepare("UPDATE game_meets SET post_url = ?, post_status = 'approved', updated_at = ? WHERE event_slug = ? AND code = ? AND other = ?").bind(shot, now(), p.event_slug, p.code, m.other).run();
  return me(env, body);
}

/** Бонус въпрос за лекцията / обратна връзка: 1,5 точки, само докато екипът ги е отворил. */
async function bonus(env, body) {
  const p = await player(env, body.token);
  if (!p) return { status: 'login' };
  if (!(await getConf(env, `event:${p.event_slug}`)).bonusOpen) return { status: 'closed', error: 'Бонус въпросите още не са отворени.' };
  const qid = Math.trunc(Number(body.qid)), text = clean(body.answer, 1000);
  if (!(qid >= 0 && qid < BONUS.length)) return { status: 'invalid' };
  if (qid === 3 ? !/^[1-5]$/.test(text) : text.length < 3) return { status: 'invalid', error: qid === 3 ? 'Избери оценка от 1 до 5.' : 'Напиши малко повече.' };
  await env.DB.prepare('INSERT INTO game_bonus (event_slug, code, qid, answer, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(event_slug, code, qid) DO UPDATE SET answer = excluded.answer')
    .bind(p.event_slug, p.code, qid, text, now()).run();
  return me(env, body);
}

/** История: всяка среща с игра и нейните първи трима (публично, със съкратени имена). */
async function results(env) {
  const events = (await env.DB.prepare(`SELECT DISTINCT g.event_slug slug, e.name, e.starts_at FROM game_players g JOIN events e ON e.slug = g.event_slug ORDER BY e.starts_at DESC`).all()).results || [];
  const out = [];
  for (const e of events) {
    const list = await scores(env, e.slug);
    out.push({ slug: e.slug, name: e.name, date: e.starts_at.slice(0, 10), players: list.length, top: list.slice(0, 3).map((r, i) => ({ place: i + 1, name: shortName(r.name), points: r.points })) });
  }
  return { status: 'ok', events: out };
}

/** Класиране за годината: точките от всички срещи на човек (по имейл, иначе по име). */
async function season(env, body) {
  const year = clean(body.year, 4) || new Date().toISOString().slice(0, 4);
  const events = (await env.DB.prepare(`SELECT DISTINCT g.event_slug slug FROM game_players g JOIN events e ON e.slug = g.event_slug WHERE substr(e.starts_at, 1, 4) = ?`).bind(year).all()).results || [];
  const people = {};
  for (const e of events) {
    const players = Object.fromEntries(((await env.DB.prepare('SELECT code, email FROM game_players WHERE event_slug = ?').bind(e.slug).all()).results || []).map((p) => [p.code, p.email]));
    for (const r of await scores(env, e.slug)) {
      const key = clean(players[r.code], 160).toLowerCase() || normAnswer(r.name);
      const person = people[key] || (people[key] = { name: r.name, points: 0, events: 0 });
      person.points += r.points; person.events += 1; person.name = r.name;
    }
  }
  const top = Object.values(people).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'bg')).slice(0, 20)
    .map((p, i) => ({ place: i + 1, name: shortName(p.name), points: p.points, events: p.events }));
  return { status: 'ok', year, top, yearPrize: (await getConf(env, 'season')).yearPrize || '' };
}

/** Голям екран в залата: днешната среща (или последната с играчи) – топ 10, брой играчи, награди. Публично. */
async function live(env) {
  const today = new Date().toISOString().slice(0, 10);
  const ev = await env.DB.prepare(`SELECT e.slug, e.name, e.starts_at FROM events e WHERE substr(e.starts_at, 1, 10) = ? AND EXISTS (SELECT 1 FROM game_players g WHERE g.event_slug = e.slug)
      UNION ALL SELECT e.slug, e.name, e.starts_at FROM events e JOIN game_players g ON g.event_slug = e.slug GROUP BY e.slug ORDER BY 3 DESC LIMIT 1`).bind(today).first();
  if (!ev) return { status: 'ok', event: null, top: [], players: 0, prizes: '', feed: [], photos: [], finale: false };
  const list = await scores(env, ev.slug), conf = await getConf(env, `event:${ev.slug}`);
  const rows = (await env.DB.prepare(`SELECT m.code, m.other, m.photo IS NOT NULL AND m.photo != '' has_photo, m.post_status, a.name name, b.name other_name, a.photo_ok * b.photo_ok ok, m.updated_at
    FROM game_meets m JOIN game_players a ON a.event_slug = m.event_slug AND a.code = m.code JOIN game_players b ON b.event_slug = m.event_slug AND b.code = m.other
    WHERE m.event_slug = ? AND m.answer_ok = 1 ORDER BY m.updated_at DESC LIMIT 40`).bind(ev.slug).all()).results || [];
  const feed = rows.slice(0, 8).map((r) => `${shortName(r.name)} ${r.post_status === 'approved' ? 'сподели пост с' : r.has_photo ? 'се снима с' : 'се запозна с'} ${shortName(r.other_name)}`);
  // Снимки само ако и двамата са се съгласили да се показват на екрана.
  const photos = rows.filter((r) => r.has_photo && r.ok).slice(0, 12).map((r) => ({ id: `${r.code}|${r.other}`, names: `${shortName(r.name)} и ${shortName(r.other_name)}` }));
  return { status: 'ok', event: { slug: ev.slug, name: ev.name, date: ev.starts_at.slice(0, 10) }, players: list.length,
    top: top(list).map((t) => ({ ...t, name: shortName(t.name) })), prizes: conf.prizes || '', feed, photos, finale: Boolean(conf.finale) };
}

/** Снимка за големия екран: само ако и двамата са дали съгласие. Публично. */
async function livePhoto(env, body) {
  const [code, other] = clean(body.id, 50).toUpperCase().split('|');
  const row = await env.DB.prepare(`SELECT m.photo FROM game_meets m JOIN game_players a ON a.event_slug = m.event_slug AND a.code = m.code JOIN game_players b ON b.event_slug = m.event_slug AND b.code = m.other
    WHERE m.event_slug = ? AND m.code = ? AND m.other = ? AND a.photo_ok = 1 AND b.photo_ok = 1`).bind(clean(body.event, 120), code || '', other || '').first();
  return { status: 'ok', photo: row?.photo?.startsWith('data:image/') ? row.photo : '' };
}

/** Играчът сменя съгласието си за снимки на големия екран. */
async function consent(env, body) {
  const p = await player(env, body.token);
  if (!p) return { status: 'login' };
  await env.DB.prepare('UPDATE game_players SET photo_ok = ? WHERE token = ?').bind(body.photoOk ? 1 : 0, p.token).run();
  return me(env, body);
}

async function board(env, body) {
  return { status: 'ok', top: top(await scores(env, clean(body.event, 120))) };
}

// ----- Екипът (ПИН) -----
async function staffList(env, body) {
  const slug = clean(body.event, 120);
  const players = (await env.DB.prepare('SELECT code, name, email, invite_ok, question, answer, created_at FROM game_players WHERE event_slug = ? ORDER BY created_at').bind(slug).all()).results || [];
  const posts = (await env.DB.prepare(`SELECT m.code, m.other, m.post_status, a.name name, b.name other_name FROM game_meets m
    JOIN game_players a ON a.event_slug = m.event_slug AND a.code = m.code JOIN game_players b ON b.event_slug = m.event_slug AND b.code = m.other
    WHERE m.event_slug = ? AND m.post_status != 'none' ORDER BY m.post_status = 'pending' DESC, m.updated_at DESC`).bind(slug).all()).results || [];
  const bonusRows = (await env.DB.prepare('SELECT b.code, b.qid, b.answer, g.name FROM game_bonus b JOIN game_players g ON g.event_slug = b.event_slug AND g.code = b.code WHERE b.event_slug = ? ORDER BY b.qid, b.created_at').bind(slug).all()).results || [];
  return {
    status: 'ok', ranking: await scores(env, slug), posts,
    event: await getConf(env, `event:${slug}`), season: await getConf(env, 'season'),
    bonus: BONUS.map((q, qid) => ({ qid, question: q, answers: bonusRows.filter((r) => r.qid === qid).map((r) => ({ name: r.name, code: r.code, answer: r.answer })) })),
    players: players.map((p) => ({ code: p.code, name: p.name, email: p.email || '', invite: Boolean(p.invite_ok), question: QUESTIONS[p.question], answer: p.answer || '' }))
  };
}
async function staffPost(env, body) {
  const verdict = body.verdict === 'approved' ? 'approved' : 'rejected';
  await env.DB.prepare("UPDATE game_meets SET post_status = ?, updated_at = ? WHERE event_slug = ? AND code = ? AND other = ? AND post_status != 'none'")
    .bind(verdict, now(), clean(body.event, 120), clean(body.code, 20).toUpperCase(), clean(body.other, 20).toUpperCase()).run();
  return staffList(env, body);
}
/** Настройки от екипа: бонус въпросите отворени ли са, награди тази вечер, награда за годината, реклама. */
async function staffConfig(env, body) {
  const slug = clean(body.event, 120);
  if (body.eventConf) await setConf(env, `event:${slug}`, { bonusOpen: Boolean(body.eventConf.bonusOpen), prizes: clean(body.eventConf.prizes, 1500), finale: Boolean(body.eventConf.finale) });
  if (body.season) {
    const promo = body.season.promo || {};
    await setConf(env, 'season', { yearPrize: clean(body.season.yearPrize, 500),
      promo: clean(promo.title, 120) ? { title: clean(promo.title, 120), text: clean(promo.text, 400), url: /^https:\/\//.test(clean(promo.url, 400)) ? clean(promo.url, 400) : '' } : null });
  }
  return staffList(env, body);
}

async function staffPhoto(env, body) {
  // kind: 'post' → скрийншотът на поста, иначе снимката заедно
  const row = await env.DB.prepare('SELECT photo, post_url FROM game_meets WHERE event_slug = ? AND code = ? AND other = ?')
    .bind(clean(body.event, 120), clean(body.code, 20).toUpperCase(), clean(body.other, 20).toUpperCase()).first();
  const img = body.kind === 'post' ? row?.post_url : row?.photo;
  return { status: 'ok', photo: img && img.startsWith('data:image/') ? img : '' };
}

const PLAYER = { join, me, answer, lookup, guess, photo, post, board, bonus, results, season, live, 'live-photo': livePhoto, consent };
const STAFF = { 'staff-list': staffList, 'staff-post': staffPost, 'staff-photo': staffPhoto, 'staff-config': staffConfig };

export async function handleGame(request, env, url, headers) {
  if (request.method !== 'POST' || url.pathname !== '/api/game') return null;
  const body = await request.json().catch(() => ({}));
  if (STAFF[body.action]) {
    const auth = await pinCheck(env, body.pin);
    if (auth !== 'ok') return json({ status: auth }, 200, headers);
    return json(await STAFF[body.action](env, body), 200, headers);
  }
  const action = PLAYER[body.action];
  if (!action) return json({ error: 'Unknown action' }, 400, headers);
  return json(await action(env, body), 200, headers);
}
