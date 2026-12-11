// Записване на няколко души наведнъж за Bulgarian HR Network (до 5 билета, едно плащане през ДСК).
// POST /api/hr-group      — формата на /events/bulgarian-hr-network/ (публично): купувач + допълнителните хора.
// POST /api/hr-group/list — сутрешната задача за билетите (tickets.py, админ парола): хората по имейла на купувача.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (value, max = 160) => String(value ?? '').trim().slice(0, max);
const json = (data, status, headers) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

/** Проверка: 2–5 билета; за всеки допълнителен човек е задължително само името (позиция и имейл – ако купувачът ги знае). */
export function validateGroup(body) {
  const quantity = Math.trunc(Number(body.quantity));
  const buyerEmail = clean(body.buyerEmail).toLowerCase(), buyerName = clean(body.buyerName, 120);
  const attendees = (Array.isArray(body.attendees) ? body.attendees : []).slice(0, 4).map((a) => ({
    name: clean(a?.name, 120), position: clean(a?.position, 120), email: clean(a?.email).toLowerCase()
  }));
  const errors = [];
  if (!(quantity >= 2 && quantity <= 5)) errors.push('Броят билети е от 2 до 5.');
  if (!EMAIL_RE.test(buyerEmail) || buyerName.length < 2) errors.push('Липсват данните на купувача.');
  if (attendees.length !== quantity - 1) errors.push('Попълни данните за всеки човек.');
  attendees.forEach((a, i) => {
    if (a.name.split(/\s+/).length < 2) errors.push(`Човек ${i + 2}: напиши име и фамилия.`);
    if (a.email && !EMAIL_RE.test(a.email)) errors.push(`Човек ${i + 2}: имейлът не изглежда правилен (или го остави празен).`);
  });
  return { data: { quantity, buyerEmail, buyerName, attendees }, errors };
}

export async function handleHrGroup(request, env, url, headers, isAdmin) {
  if (request.method !== 'POST' || !url.pathname.startsWith('/api/hr-group')) return null;
  const body = await request.json().catch(() => ({}));
  if (url.pathname === '/api/hr-group/list') {
    if (!isAdmin) return json({ error: 'Authentication required' }, 401, headers);
    const rows = (await env.DB.prepare('SELECT * FROM hr_groups WHERE buyer_email = ? ORDER BY created_at DESC LIMIT 5').bind(clean(body.email).toLowerCase()).all()).results || [];
    return json({ groups: rows.map((r) => ({ id: r.id, buyerName: r.buyer_name, buyerEmail: r.buyer_email, quantity: r.quantity, attendees: JSON.parse(r.attendees), createdAt: r.created_at })) }, 200, headers);
  }
  if (url.pathname !== '/api/hr-group') return null;
  const { data, errors } = validateGroup(body);
  if (errors.length) return json({ status: 'invalid', errors }, 400, headers);
  const id = `grp_${crypto.randomUUID()}`;
  await env.DB.prepare('INSERT INTO hr_groups (id, buyer_email, buyer_name, quantity, attendees, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, data.buyerEmail, data.buyerName, data.quantity, JSON.stringify(data.attendees), new Date().toISOString()).run();
  return json({ status: 'ok', id }, 201, headers);
}
