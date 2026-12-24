// Prueba de solo lectura de la API de Cloudbeds.
// Muestra la estructura de los datos (sin datos personales completos) para preparar la sincronización.
const KEY = (process.env.CLOUDBEDS_API_KEY || '').trim();
if (!KEY) { console.error('Falta el secreto CLOUDBEDS_API_KEY'); process.exit(1); }
const BASES = ['https://api.cloudbeds.com/api/v1.3', 'https://hotels.cloudbeds.com/api/v1.3'];
let BASE = BASES[0];

async function get(method, params = {}) {
  const qs = new URLSearchParams(params).toString();
  const r = await fetch(`${BASE}/${method}${qs ? '?' + qs : ''}`, { headers: { 'x-api-key': KEY, accept: 'application/json' } });
  const txt = await r.text();
  let j; try { j = JSON.parse(txt); } catch { j = { raw: txt.slice(0, 300) }; }
  return { status: r.status, j };
}
const mask = s => String(s || '').split(/\s+/).map(w => w ? w[0] + '.' : '').join(' ');
const shape = (o, depth = 0) => {
  if (Array.isArray(o)) return o.length ? [shape(o[0], depth + 1)] : [];
  if (o && typeof o === 'object') { if (depth > 3) return '{…}'; const out = {}; for (const k of Object.keys(o)) out[k] = shape(o[k], depth + 1); return out; }
  return typeof o;
};

(async () => {
  let h;
  for (const b of BASES) { BASE = b; h = await get('getHotels'); console.log(`getHotels @ ${b}: HTTP ${h.status}`); if (h.status === 200 && h.j.success !== false) break; console.log(JSON.stringify(h.j).slice(0, 300)); }
  if (h.status !== 200) process.exit(1);
  const hotels = h.j.data || [];
  hotels.forEach(x => console.log('Propiedad:', x.propertyID, '·', x.propertyName, '·', x.propertyCurrency && x.propertyCurrency.currencyCode));
  const pid = hotels[0] && hotels[0].propertyID;

  const rooms = await get('getRooms', { propertyIDs: pid, pageSize: 100 });
  console.log('\ngetRooms: HTTP', rooms.status);
  const rl = ((rooms.j.data || [])[0] || {}).rooms || [];
  rl.forEach(r => console.log(`  roomID=${r.roomID} · nombre="${r.roomName}" · tipo="${r.roomTypeName}" · roomTypeID=${r.roomTypeID}`));

  const today = new Date(Date.now() - 7 * 3600e3).toISOString().slice(0, 10);
  const res = await get('getReservations', { propertyID: pid, checkOutFrom: today, checkOutTo: '2027-12-31', pageSize: 100, includeGuestsDetails: 'true' });
  console.log('\ngetReservations: HTTP', res.status, '· total', res.j.total, '· en página', (res.j.data || []).length);
  const list = res.j.data || [];
  const st = {}; list.forEach(r => st[r.status] = (st[r.status] || 0) + 1); console.log('Estados:', JSON.stringify(st));
  if (list[0]) console.log('Estructura de una reserva (lista):', JSON.stringify(shape(list[0])));
  list.slice(0, 5).forEach(r => console.log(`  ${r.reservationID} · ${mask(r.guestName)} · ${r.startDate}→${r.endDate} · ${r.status} · ${r.sourceName || r.source || ''}`));

  const pick = list.find(r => r.status === 'checked_in') || list[0];
  if (pick) {
    const one = await get('getReservation', { propertyID: pid, reservationID: pick.reservationID });
    console.log('\ngetReservation: HTTP', one.status);
    const d = one.j.data || {};
    console.log('Estructura (detalle):', JSON.stringify(shape(d)));
    console.log('Totales:', JSON.stringify({ total: d.total, balance: d.balance, balanceDetailed: d.balanceDetailed }));
    (d.assigned || []).forEach(a => console.log('  asignada:', JSON.stringify({ roomName: a.roomName, roomID: a.roomID, roomTypeName: a.roomTypeName, startDate: a.startDate, endDate: a.endDate, roomTotal: a.roomTotal, adults: a.adults, children: a.children })));
    (d.unassigned || []).forEach(a => console.log('  sin asignar:', JSON.stringify({ roomTypeName: a.roomTypeName, startDate: a.startDate, endDate: a.endDate, roomTotal: a.roomTotal })));
  }
})().catch(e => { console.error('Error:', e.message); process.exit(1); });
