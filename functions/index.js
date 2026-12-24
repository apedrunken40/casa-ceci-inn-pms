// v3 · Funciones de Casa Ceci Inn: crear y cancelar en Cloudbeds las reservas capturadas en la app (walk-in, teléfono, etc.).
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const admin = require('firebase-admin');
admin.initializeApp();
const db = admin.firestore();

const BASE = 'https://api.cloudbeds.com/api/v1.3';
const OWNERS = ['guadalupecardo@gmail.com'];
const FRONT = ['admin', 'recepcion', 'recmant'];
let cache = null;

async function cb(method, params, httpMethod) {
  const KEY = (process.env.CLOUDBEDS_API_KEY || '').trim();
  if (!KEY) throw new HttpsError('failed-precondition', 'Falta la llave de Cloudbeds en el servidor.');
  const body = new URLSearchParams(params).toString();
  const isGet = !httpMethod || httpMethod === 'GET';
  const r = await fetch(`${BASE}/${method}${isGet ? '?' + body : ''}`, {
    method: httpMethod || 'GET',
    headers: Object.assign({ 'x-api-key': KEY, accept: 'application/json' }, isGet ? {} : { 'content-type': 'application/x-www-form-urlencoded' }),
    body: isGet ? undefined : body,
  });
  const j = await r.json().catch(() => ({}));
  if (r.status !== 200 || j.success === false) throw new HttpsError('aborted', `Cloudbeds: ${j.message || 'error ' + r.status}`);
  return j;
}

// Habitación de la app → tipo y habitación de Cloudbeds (cada habitación es su propio tipo en Cloudbeds).
function appRoomOf(name) {
  const l = String(name || '').toLowerCase();
  const m = l.match(/room\s*(\d+)/) || l.match(/^c?\s*(\d+)\b/);
  if (m) return m[1];
  if (l.includes('san jos')) return '1'; if (l.includes('miraflores')) return '2';
  if (l.includes('studio') || l.includes('galer')) return '11'; if (l.includes('petit')) return 'Petit';
  return '';
}
async function setup() {
  if (cache && Date.now() - cache.at < 6 * 3600e3) return cache;
  const pid = (await cb('getHotels', {})).data[0].propertyID;
  const rooms = (((await cb('getRooms', { propertyIDs: pid, pageSize: 100 })).data || [])[0] || {}).rooms || [];
  const map = {};
  rooms.forEach(r => { const a = appRoomOf(r.roomTypeName); if (a && !map[a]) map[a] = { roomTypeID: String(r.roomTypeID), roomID: String(r.roomID) }; });
  let sources = [];
  try {
    const s = await cb('getSources', { propertyIDs: pid });
    const walk = o => { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === 'object') { if (o.sourceName && o.sourceID) sources.push(o); Object.values(o).forEach(v => typeof v === 'object' && walk(v)); } };
    walk(s.data);
  } catch (e) { sources = []; }
  cache = { at: Date.now(), pid, map, sources };
  return cache;
}
function sourceFor(c, src) {
  const find = re => (c.sources.find(s => re.test(s.sourceName)) || {}).sourceID;
  const l = String(src || '').toLowerCase();
  if (l.includes('tel')) return find(/tel|phone/i) || find(/walk/i);
  return find(/walk/i);
}

async function checkUser(auth) {
  if (!auth || !auth.token || !auth.token.email) throw new HttpsError('unauthenticated', 'Inicia sesión.');
  const em = auth.token.email.toLowerCase();
  if (OWNERS.includes(em)) return 'Administración';
  const s = await db.doc('staff/' + em).get();
  if (!s.exists || !FRONT.includes(s.data().role || 'recepcion')) throw new HttpsError('permission-denied', 'Tu puesto no puede crear reservas.');
  return s.data().name || em;
}

exports.cbPush = onCall({ region: 'us-central1', timeoutSeconds: 60, maxInstances: 3 }, async req => {
  const who = await checkUser(req.auth);
  const { action, resId } = req.data || {};
  const ref = db.doc('res/' + String(resId || ''));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'No encontré la reserva.');
  const r = snap.data();
  const c = await setup();

  if (action === 'create') {
    if (r.cb && r.cb.num) return { ok: true, num: r.cb.num, already: true };
    if (!(r.status === 'conf' || r.status === 'in')) throw new HttpsError('failed-precondition', 'La reserva no está activa.');
    const m = c.map[r.room];
    if (!m) throw new HttpsError('failed-precondition', `La habitación ${r.room || '(sin asignar)'} no existe en Cloudbeds.`);
    const name = String((r.guest && r.guest.name) || 'Huésped').trim().split(/\s+/);
    const first = name.shift() || 'Huésped', last = name.join(' ') || '-';
    const p = {
      propertyID: c.pid, startDate: r.arr, endDate: r.dep,
      guestFirstName: first, guestLastName: last, guestCountry: 'MX', guestZip: '23400',
      guestEmail: (r.guest && r.guest.email) || `sin-correo+${resId}@casaceciinn.com`,
      guestPhone: (r.guest && r.guest.phone) || '',
      paymentMethod: 'cash', sendEmailConfirmation: 'false',
      'rooms[0][roomTypeID]': m.roomTypeID, 'rooms[0][quantity]': '1',
      'adults[0][roomTypeID]': m.roomTypeID, 'adults[0][quantity]': String(Math.max(1, +r.ad || 1)),
      'children[0][roomTypeID]': m.roomTypeID, 'children[0][quantity]': String(+r.ch || 0),
      thirdPartyIdentifier: 'APP-' + resId,
    };
    const sid = sourceFor(c, r.src); if (sid) p.sourceID = sid;
    const res = await cb('postReservation', p, 'POST');
    const num = String(res.reservationID);
    const sub = (res.unassigned && res.unassigned[0] && res.unassigned[0].subReservationID) || '';
    let assigned = false;
    try { await cb('postRoomAssign', { propertyID: c.pid, reservationID: num, subReservationID: sub, newRoomID: m.roomID }, 'POST'); assigned = true; } catch (e) { assigned = false; }
    await ref.set({ cb: Object.assign({}, r.cb || {}, { num, sub, pushed: 1, linked: 1, at: new Date().toISOString(), total: res.grandTotal || 0, assigned }), cbBlocked: true, cbBy: who + ' (automático)', cbAt: new Date().toISOString() }, { merge: true });
    await db.collection('log').add({ at: new Date().toISOString(), u: who, a: 'Creada en Cloudbeds', d: `Hab. ${r.room} · ${r.arr} a ${r.dep} · Cloudbeds ${num}` });
    return { ok: true, num, assigned };
  }

  if (action === 'cancel') {
    if (!(r.cb && r.cb.num && r.cb.pushed)) return { ok: true, skipped: true };
    await cb('putReservation', { propertyID: c.pid, reservationID: r.cb.num, status: 'canceled' }, 'PUT');
    await ref.set({ cb: Object.assign({}, r.cb, { canceled: 1 }) }, { merge: true });
    await db.collection('log').add({ at: new Date().toISOString(), u: who, a: 'Cancelada en Cloudbeds', d: `Hab. ${r.room} · Cloudbeds ${r.cb.num}` });
    return { ok: true };
  }
  if (action === 'status') {
    // Check-in / check-out hechos en la app → mismo estado en Cloudbeds (reservas creadas en la app o importadas de Cloudbeds).
    const st = { in: 'checked_in', out: 'checked_out' }[(req.data || {}).st];
    if (!st) throw new HttpsError('invalid-argument', 'Estado no válido.');
    if (!(r.cb && r.cb.num) || r.cb.canceled) return { ok: true, skipped: true };
    await cb('putReservation', { propertyID: c.pid, reservationID: r.cb.num, status: st }, 'PUT');
    await ref.set({ cb: Object.assign({}, r.cb, { st }) }, { merge: true });
    await db.collection('log').add({ at: new Date().toISOString(), u: who, a: st === 'checked_in' ? 'Check-in en Cloudbeds' : 'Check-out en Cloudbeds', d: `Hab. ${r.room} · Cloudbeds ${r.cb.num}` });
    return { ok: true };
  }

  if (action === 'update') {
    // Cambio de fechas o habitación de una reserva creada desde la app.
    if (!(r.cb && r.cb.num && r.cb.pushed) || r.cb.canceled) return { ok: true, skipped: true };
    const m = c.map[r.room];
    if (!m) throw new HttpsError('failed-precondition', `La habitación ${r.room || '(sin asignar)'} no existe en Cloudbeds.`);
    const cur = (await cb('getReservation', { propertyID: c.pid, reservationID: r.cb.num })).data || {};
    const leg = (cur.assigned && cur.assigned[0]) || (cur.unassigned && cur.unassigned[0]) || {};
    const sub = leg.subReservationID || r.cb.sub || '';
    const p = { propertyID: c.pid, reservationID: r.cb.num,
      'rooms[0][roomTypeID]': m.roomTypeID, 'rooms[0][checkinDate]': r.arr, 'rooms[0][checkoutDate]': r.dep,
      'rooms[0][adults]': String(Math.max(1, +r.ad || 1)), 'rooms[0][children]': String(+r.ch || 0) };
    if (sub) p['rooms[0][subReservationID]'] = sub;
    const up = await cb('putReservation', p, 'PUT');
    const d = up.data || {};
    const nl = (d.assigned && d.assigned[0]) || (d.unassigned && d.unassigned[0]) || {};
    let assigned = !!(d.assigned && d.assigned[0] && String(d.assigned[0].roomID) === m.roomID);
    if (!assigned) { try { await cb('postRoomAssign', { propertyID: c.pid, reservationID: r.cb.num, subReservationID: nl.subReservationID || sub, newRoomID: m.roomID }, 'POST'); assigned = true; } catch (e) { assigned = false; } }
    await ref.set({ cb: Object.assign({}, r.cb, { sub: nl.subReservationID || sub, assigned, upd: new Date().toISOString() }) }, { merge: true });
    await db.collection('log').add({ at: new Date().toISOString(), u: who, a: 'Cambio enviado a Cloudbeds', d: `Hab. ${r.room} · ${r.arr} a ${r.dep} · Cloudbeds ${r.cb.num}` });
    return { ok: true, assigned };
  }
  throw new HttpsError('invalid-argument', 'Acción no válida.');
});

// Reservas de Cloudbeds → app, cada 10 minutos (antes lo hacía GitHub cada 15).
exports.syncCloudbeds = onSchedule({ schedule: 'every 10 minutes', timeZone: 'America/Mazatlan', region: 'us-central1', timeoutSeconds: 300, maxInstances: 1, retryCount: 0 }, async () => {
  await require('./jobs/cloudbeds-sync.js')();
});

// Cierre diario: auditoría nocturna + archivo contable por correo, 11:05 p. m. hora de San José del Cabo.
exports.cierreDiario = onSchedule({ schedule: '5 23 * * *', timeZone: 'America/Mazatlan', region: 'us-central1', timeoutSeconds: 540, memory: '512MiB', maxInstances: 1, retryCount: 3 }, async () => {
  await require('./jobs/archivo-contable.js')();
});
