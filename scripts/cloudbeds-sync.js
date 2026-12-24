// Sincronización automática Cloudbeds → app de Casa Ceci Inn (solo lee de Cloudbeds).
// Lo ejecuta GitHub Actions cada 15 minutos. Con DRY=1 solo muestra lo que haría, sin escribir nada.
// El repositorio es público: los registros nunca muestran nombres, correos, teléfonos ni montos de huéspedes.
const crypto = require('crypto');
const admin = require('firebase-admin');
const { splitRoom } = require('../report.js');

const need = k => { const v = (process.env[k] || '').trim(); if (!v) throw new Error(`Falta el secreto ${k}`); return v; };
let KEY = '';
const DRY = process.env.DRY === '1';
const BASE = 'https://api.cloudbeds.com/api/v1.3';
const r2 = n => Math.round((+n || 0) * 100) / 100;
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const diffDays = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5);
const uid = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const mask = s => String(s || '').split(/\s+/).map(w => w ? w[0] + '.' : '').join(' ');
const fmtD = s => { const [y, m, d] = s.split('-'); return `${+d}/${+m}`; };

async function cb(method, params) {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`${BASE}/${method}?${new URLSearchParams(params)}`, { headers: { 'x-api-key': KEY, accept: 'application/json' } });
    if (r.status === 429 || r.status >= 500) { await sleep(1500 * (i + 1)); continue; }
    const j = await r.json().catch(() => ({}));
    if (r.status !== 200 || j.success === false) throw new Error(`${method}: HTTP ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
    return j;
  }
  throw new Error(`${method}: Cloudbeds no respondió`);
}

const mapStatus = s => ({ confirmed: 'conf', not_confirmed: 'conf', checked_in: 'in', checked_out: 'out', canceled: 'cxl', cancelled: 'cxl', no_show: 'ns' }[String(s || '').toLowerCase()] || 'conf');
const mapSrc = v => { const l = String(v || '').toLowerCase(); if (l.includes('booking')) return 'Booking.com'; if (l.includes('expedia')) return 'Expedia'; if (l.includes('airbnb')) return 'Airbnb';
  if (l.includes('walk')) return 'Walk-in'; if (l.includes('tel') || l.includes('phone')) return 'Teléfono'; if (l.includes('agen')) return 'Agencia'; if (l.includes('web') || l.includes('motor') || l.includes('engine') || l.includes('direct') || l.includes('correo')) return 'Directo'; return 'Recepción'; };

async function main() {
  KEY = need('CLOUDBEDS_API_KEY');
  if (!admin.apps.length) { if (process.env.FIREBASE_SA) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SA)) }); else admin.initializeApp(); }
  const db = admin.firestore();
  const [h, o, rs] = await Promise.all([db.doc('cfg/hotel').get(), db.doc('cfg/ops').get(), db.collection('rooms').get()]);
  if (!h.exists) throw new Error('El hotel no está configurado en Firebase.');
  const cfg = h.data(), b = (o.exists && o.data().bdate) || new Date(Date.now() - 7 * 3600e3).toISOString().slice(0, 10);
  const rooms = rs.docs.map(d => Object.assign({}, d.data(), { id: d.id }));
  const room = id => rooms.find(x => x.id === id);
  const resSnap = await db.collection('res').where('dep', '>=', addDays(b, -2)).get();
  const RES = resSnap.docs.map(d => Object.assign({ folio: [] }, d.data(), { id: d.id }));

  const mapRoom = (...names) => {
    for (const n of names) {
      const l = String(n || '').trim().toLowerCase(); if (!l) continue;
      const m = l.match(/room\s*(\d+)/) || l.match(/habitaci[oó]n\s*(\d+)/) || l.match(/^(\d+)\b/);
      if (m && room(m[1]) && !room(m[1]).area) return m[1];
      if (l.includes('san jos')) return '1'; if (l.includes('miraflores')) return '2'; if (l.includes('studio') || l.includes('galer')) return '11'; if (l.includes('petit')) return 'Petit';
      const x = rooms.find(y => !y.area && y.name && y.name.toLowerCase().replace(/\s+/g, ' ').startsWith(l)); if (x) return x.id;
    }
    return '';
  };

  // 1. Lista de reservas vigentes en Cloudbeds
  const hotels = await cb('getHotels', {});
  const pid = hotels.data[0].propertyID;
  let list = [], page = 1;
  while (true) {
    const j = await cb('getReservations', { propertyID: pid, checkOutFrom: addDays(b, -1), checkOutTo: addDays(b, 730), pageSize: 100, pageNumber: page });
    list = list.concat(j.data || []);
    if (!j.data || j.data.length < 100 || list.length >= (j.total || 0)) break;
    page++;
  }
  console.log(`Fecha de negocio ${b} · ${list.length} reservas vigentes en Cloudbeds`);

  const out = { nueva: 0, actualizar: 0, pago: 0, 'sin cambios': 0, operada: 0 };
  const writes = [], lines = [];
  for (const it of list) {
    const num = String(it.reservationID), mine = RES.filter(x => x.id === 'CB' + num || x.id.startsWith('CB' + num + '-') || (x.cb && x.cb.linked && x.cb.num === num));
    const st = mapStatus(it.status);
    if (mine.length && mine.every(x => x.cb && x.cb.mod === it.dateModified && x.cb.bal === r2(it.balance) && x.cb.st === it.status)) { out['sin cambios']++; continue; }
    if (mine.length && mine.every(x => x.status !== 'conf')) {
      // Ya se opera en la app (check-in, salida o cancelada aquí): no se toca, solo se guarda la marca para no volver a revisar.
      mine.forEach(x => writes.push([x.id, { cb: Object.assign({}, x.cb, { mod: it.dateModified, bal: r2(it.balance), st: it.status }) }, true]));
      out.operada++; continue;
    }
    const d = (await cb('getReservation', { propertyID: pid, reservationID: num })).data; await sleep(150);
    const legs = (d.assigned && d.assigned.length ? d.assigned : d.unassigned && d.unassigned.length ? d.unassigned : [{ startDate: d.startDate, endDate: d.endDate }]);
    const n = legs.length, total = r2(d.total), paid = r2(d.balanceDetailed && d.balanceDetailed.paid);
    const sumRT = legs.reduce((a, x) => a + (+x.roomTotal || 0), 0);
    const mg = Object.values(d.guestList || {}).find(g => g.isMainGuest) || Object.values(d.guestList || {})[0] || {};
    legs.forEach((a, i) => {
      const id = 'CB' + num + (n > 1 ? '-' + (i + 1) : ''), ex = RES.find(x => x.id === id);
      const arr = (a.startDate || d.startDate).slice(0, 10), dep = (a.endDate || d.endDate).slice(0, 10), nights = Math.max(1, diffDays(arr, dep));
      const share = sumRT > 0 ? (+a.roomTotal || 0) / sumRT : 1 / n;
      const T = r2(total * share), P = r2(paid * share), rn = a.roomTypeName || a.roomName || '';
      const rid = mapRoom(a.roomTypeName, a.roomName);
      const guest = Object.assign({ name: '', email: '', phone: '', doc: '', country: '', company: '' }, ex && ex.guest, {
        name: (d.guestName || mg.guestFirstName && `${mg.guestFirstName} ${mg.guestLastName || ''}` || '').trim() || (ex && ex.guest && ex.guest.name) || 'Sin nombre',
        email: d.guestEmail || mg.guestEmail || (ex && ex.guest && ex.guest.email) || '',
        phone: mg.guestCellPhone || mg.guestPhone || (ex && ex.guest && ex.guest.phone) || '' });
      const o = { guest, arr, dep, ad: Math.max(1, +a.adults || +it.adults || 1), ch: +a.children || +it.children || 0, type: (room(rid) || {}).type || '', room: rid,
        rate: r2(T / nights), inclRate: true, src: mapSrc(d.source || it.sourceName), status: st, notes: (ex && ex.notes) || '',
        cb: { num, room: rn, total: T, paid: P, status: it.status, st: it.status, mod: it.dateModified, bal: r2(it.balance) } };
      if (ex && ex.status !== 'conf') { writes.push([id, { cb: Object.assign({}, ex.cb, { mod: it.dateModified, bal: r2(it.balance), st: it.status }) }, true]); out.operada++; return; }
      if (!ex && st !== 'conf' && st !== 'in') { out.omitida = (out.omitida || 0) + 1; return; }
      // Misma reserva capturada a mano en la app (walk-in o teléfono): se enlaza en lugar de duplicarla.
      const twin = !ex && rid && RES.find(x => !x.id.startsWith('CB') && x.room === rid && x.arr === arr && (x.status === 'conf' || x.status === 'in' || x.status === 'out'));
      if (twin) { if (!(twin.cb && twin.cb.num === num)) { writes.push([twin.id, { cb: Object.assign({}, o.cb, { linked: 1 }) }, true]); out.enlazada = (out.enlazada || 0) + 1; lines.push(`enlazada    ${id.slice(0, 6)}… · ${mask(guest.name)} · ${arr}→${dep} · hab ${rid} · ya estaba en la app`); } else { writes.push([twin.id, { cb: Object.assign({}, twin.cb, { mod: it.dateModified, bal: r2(it.balance), st: it.status }) }, true]); out['sin cambios']++; } return; }
      let act = 'nueva', why = '';
      if (ex) act = ex.arr === arr && ex.dep === dep && ex.room === rid && ex.status === st && ex.rate === o.rate ? 'sin cambios' : 'actualizar';
      if (rid && (st === 'conf' || st === 'in') && RES.some(x => x.id !== id && x.room === rid && (x.status === 'conf' || x.status === 'in') && x.arr < dep && arr < x.dep && !x.id.startsWith('CB' + num))) {
        if (!(ex && ex.room === rid)) { o.room = ''; why = 'habitación ocupada en la app: queda sin asignar'; }
      }
      if (!rid) why = why || `no encontré la habitación "${rn}"`;
      // Folio
      const f = ex ? (ex.folio || []).slice() : [];
      if (!ex && st === 'in') {
        let dd = arr; const last = b < dep ? b : dep;
        const c2 = Object.assign({}, cfg, { incl: true });
        while (dd < last) { const sp = splitRoom(o.rate, c2), rnum = o.room ? (room(o.room) || {}).num || o.room : '';
          f.push({ id: uid(), d: dd, dept: 'HAB', desc: `Habitación ${rnum} · noche del ${fmtD(dd)}`, amt: sp.base, k: 'c', auto: 1 });
          if (sp.iva) f.push({ id: uid(), d: dd, dept: 'IVA', desc: `IVA ${cfg.iva}% hospedaje`, amt: sp.iva, k: 'c', auto: 1 });
          if (sp.ish) f.push({ id: uid(), d: dd, dept: 'ISH', desc: `ISH ${cfg.ish}% hospedaje`, amt: sp.ish, k: 'c', auto: 1 });
          if (sp.dsa) f.push({ id: uid(), d: dd, dept: 'DSA', desc: 'Derecho de saneamiento ambiental', amt: sp.dsa, k: 'c', auto: 1 });
          dd = addDays(dd, 1); }
      }
      if (st === 'conf' || st === 'in') {
        const had = r2(f.filter(l => l.k === 'p' && l.meth === 'Pagado en Cloudbeds' && !l.v && !l.voidOf).reduce((s, l) => s + l.amt, 0));
        const dif = r2(P - had);
        if (Math.abs(dif) >= 0.01) { f.push({ id: uid(), d: arr < b ? arr : b, dept: 'PAG', desc: ex ? 'Pagado en Cloudbeds (actualización)' : 'Pagado en Cloudbeds', amt: dif, k: 'p', meth: 'Pagado en Cloudbeds', ant: st === 'conf' ? 1 : 0 }); if (act === 'sin cambios') act = 'pago'; }
      }
      const doc = Object.assign({}, ex || { id, created: new Date().toISOString(), createdD: b, by: 'Cloudbeds (automático)' }, o, { folio: f });
      if (st === 'cxl' && !doc.cxlD) doc.cxlD = b;
      delete doc.id;
      if (act === 'sin cambios') writes.push([id, { cb: o.cb }, true]); else writes.push([id, doc, false]);
      out[act]++;
      if (act !== 'sin cambios') { lines.push(`${act.padEnd(11)} ${id.slice(0, 6)}… · ${mask(guest.name)} · ${arr}→${dep} · hab ${o.room || '—'} · ${st}${why ? ' · ' + why : ''}`);
        if (!ex) RES.push(Object.assign({ id }, doc)); else Object.assign(ex, doc); }
    });
  }
  lines.forEach(l => console.log(l));
  console.log('Resumen:', JSON.stringify(out));
  if (DRY) { console.log('Modo prueba: no se escribió nada.'); return; }
  for (let i = 0; i < writes.length; i += 400) {
    const bt = db.batch();
    writes.slice(i, i + 400).forEach(([id, data, merge]) => bt.set(db.doc('res/' + id), data, merge ? { merge: true } : {}));
    await bt.commit();
  }
  const ch = out.nueva + out.actualizar + out.pago;
  if (ch) await db.collection('log').add({ at: new Date().toISOString(), u: 'Cloudbeds (automático)', a: 'Sincronización con Cloudbeds', d: `${out.nueva} nuevas · ${out.actualizar} actualizadas · ${out.pago} pagos` });
  console.log(`Listo: ${ch} cambios guardados.`);
}
module.exports = main;
if (require.main === module) main().catch(e => { console.error('Error:', e.message); process.exit(1); });
