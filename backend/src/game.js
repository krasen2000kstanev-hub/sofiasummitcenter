// Игра за запознанства на събитията. Страници: /events/bulgarian-hr-network/igra/ (играчи), /events/checkin/igra/ (екип с ПИН).
// POST /api/game — играчите (без ПИН, с ключ token от входа) и екипът (action staff-*, с CHECKIN_PIN).
// Точки за едно запознанство: 1 за верен таен отговор + 2 за снимка + 3 за одобрен пост = до 6.
import { pinCheck } from './checkin.js';

export const QUESTIONS = [
  'Каква е твоята работа?',
  'Какво би правил/а, ако не беше в сферата, в която си?',
  'Кой е най-странният въпрос, който са ти задавали на интервю?',
  'Какво не знаят колегите за теб?',
  'Любима книга или подкаст за работа?',
  'Кое умение искаш да научиш през следващата година?',
  'Кой е най-добрият съвет, който си получил/а в кариерата?',
  'Коя дума описва екипа ти?',
  'Кое приложение ползваш най-много в работата?',
  'Ако офисът ти беше филм, кой би бил?',
  'Как се казва кучето ти?',
  'Какъв беше прякорът ти като дете?'
];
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

const TICKET_SQL = `SELECT a.full_name, a.ticket_token, e.slug, e.name event_name, e.starts_at
  FROM attendees a JOIN orders o ON o.id = a.order_id JOIN events e ON e.id = o.event_id WHERE o.status = 'paid' AND a.ticket_token = ?`;
const points = (m) => (m.answer_ok ? 1 : 0) + (m.photo ? 2 : 0) + (m.post_status === 'approved' ? 3 : 0);

async function player(env, token) {
  return clean(token, 80) && env.DB.prepare('SELECT * FROM game_players WHERE token = ?').bind(clean(token, 80)).first();
}
async function scores(env, slug) {
  const players = (await env.DB.prepare('SELECT code, name FROM game_players WHERE event_slug = ?').bind(slug).all()).results || [];
  const meets = (await env.DB.prepare('SELECT code, answer_ok, photo, post_status FROM game_meets WHERE event_slug = ?').bind(slug).all()).results || [];
  const total = Object.fromEntries(players.map((p) => [p.code, 0]));
  for (const m of meets) total[m.code] = (total[m.code] || 0) + points(m);
  return players.map((p) => ({ code: p.code, name: p.name, points: total[p.code] || 0 }))
    .sort((x, y) => y.points - x.points || x.name.localeCompare(y.name, 'bg'));
}
const top = (list) => list.slice(0, 10).map(({ name, points: p }, i) => ({ place: i + 1, name, points: p }));

/** Вход: име + код от билета. Първият път дава въпрос (най-рядко раздавания) и ключ за телефона. */
async function join(env, body) {
  const code = clean(body.code, 20).toUpperCase(), name = clean(body.name, 80);
  if (!code || name.split(/\s+/).length < 2) return { status: 'invalid', error: 'Напиши име и фамилия и кода от билета.' };
  const ticket = await env.DB.prepare(TICKET_SQL).bind(code).first();
  if (!ticket) return { status: 'unknown', error: 'Няма такъв билет. Провери кода.' };
  const found = await env.DB.prepare('SELECT * FROM game_players WHERE event_slug = ? AND code = ?').bind(ticket.slug, code).first();
  if (found) {
    // Същият човек от нов телефон: пуска се само със същото име, с което е влязъл първия път.
    if (normAnswer(found.name) !== normAnswer(name)) return { status: 'taken', error: 'С този код вече играе друг човек. Обърни се към екипа.' };
    return { status: 'ok', token: found.token, ...(await me(env, { token: found.token })) };
  }
  const used = (await env.DB.prepare('SELECT question, COUNT(*) n FROM game_players WHERE event_slug = ? GROUP BY question').bind(ticket.slug).all()).results || [];
  const counts = QUESTIONS.map((_, i) => used.find((u) => u.question === i)?.n || 0);
  const min = Math.min(...counts), pool = counts.map((n, i) => (n === min ? i : -1)).filter((i) => i >= 0);
  const question = pool[crypto.getRandomValues(new Uint32Array(1))[0] % pool.length];
  const token = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO game_players (event_slug, code, name, token, question, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
    .bind(ticket.slug, code, name, token, question, now()).run();
  return join(env, body); // при едновременен вход от два телефона печели първият запис
}

async function me(env, body) {
  const p = await player(env, body.token);
  if (!p) return { status: 'login' };
  const meets = (await env.DB.prepare('SELECT m.other, m.attempts, m.answer_ok, m.photo, m.post_status, g.name FROM game_meets m JOIN game_players g ON g.event_slug = m.event_slug AND g.code = m.other WHERE m.event_slug = ? AND m.code = ? ORDER BY m.updated_at DESC')
    .bind(p.event_slug, p.code).all()).results || [];
  const list = await scores(env, p.event_slug);
  const place = list.findIndex((s) => s.code === p.code) + 1;
  return {
    status: 'ok', code: p.code, name: p.name, question: QUESTIONS[p.question], answered: Boolean(p.answer),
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

async function photo(env, body) {
  const [p, m, err] = await meetFor(env, body);
  if (err) return err;
  const data = String(body.photo || '');
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data) || data.length > MAX_PHOTO) return { status: 'invalid', error: 'Снимката не стана. Опитай пак.' };
  await env.DB.prepare('UPDATE game_meets SET photo = ?, updated_at = ? WHERE event_slug = ? AND code = ? AND other = ?').bind(data, now(), p.event_slug, p.code, m.other).run();
  return me(env, body);
}

async function post(env, body) {
  const [p, m, err] = await meetFor(env, body);
  if (err) return err;
  const link = clean(body.url, 500);
  if (!/^https:\/\/\S+\.\S+/.test(link)) return { status: 'invalid', error: 'Постави линк към поста (започва с https://).' };
  if (m.post_status === 'approved') return { status: 'already' };
  await env.DB.prepare("UPDATE game_meets SET post_url = ?, post_status = 'pending', updated_at = ? WHERE event_slug = ? AND code = ? AND other = ?").bind(link, now(), p.event_slug, p.code, m.other).run();
  return me(env, body);
}

async function board(env, body) {
  return { status: 'ok', top: top(await scores(env, clean(body.event, 120))) };
}

// ----- Екипът (ПИН) -----
async function staffList(env, body) {
  const slug = clean(body.event, 120);
  const players = (await env.DB.prepare('SELECT code, name, question, answer, created_at FROM game_players WHERE event_slug = ? ORDER BY created_at').bind(slug).all()).results || [];
  const posts = (await env.DB.prepare(`SELECT m.code, m.other, m.post_url, m.post_status, a.name name, b.name other_name FROM game_meets m
    JOIN game_players a ON a.event_slug = m.event_slug AND a.code = m.code JOIN game_players b ON b.event_slug = m.event_slug AND b.code = m.other
    WHERE m.event_slug = ? AND m.post_status != 'none' ORDER BY m.post_status = 'pending' DESC, m.updated_at DESC`).bind(slug).all()).results || [];
  return {
    status: 'ok', ranking: await scores(env, slug), posts,
    players: players.map((p) => ({ code: p.code, name: p.name, question: QUESTIONS[p.question], answer: p.answer || '' }))
  };
}
async function staffPost(env, body) {
  const verdict = body.verdict === 'approved' ? 'approved' : 'rejected';
  await env.DB.prepare("UPDATE game_meets SET post_status = ?, updated_at = ? WHERE event_slug = ? AND code = ? AND other = ? AND post_status != 'none'")
    .bind(verdict, now(), clean(body.event, 120), clean(body.code, 20).toUpperCase(), clean(body.other, 20).toUpperCase()).run();
  return staffList(env, body);
}
async function staffPhoto(env, body) {
  const row = await env.DB.prepare('SELECT photo FROM game_meets WHERE event_slug = ? AND code = ? AND other = ?')
    .bind(clean(body.event, 120), clean(body.code, 20).toUpperCase(), clean(body.other, 20).toUpperCase()).first();
  return { status: 'ok', photo: row?.photo || '' };
}

const PLAYER = { join, me, answer, lookup, guess, photo, post, board };
const STAFF = { 'staff-list': staffList, 'staff-post': staffPost, 'staff-photo': staffPhoto };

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
