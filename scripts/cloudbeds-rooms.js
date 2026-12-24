// Solo lectura: habitaciones, tipos y fuentes de Cloudbeds (sin datos de huéspedes).
const KEY = (process.env.CLOUDBEDS_API_KEY || '').trim();
const BASE = 'https://api.cloudbeds.com/api/v1.3';
const get = async (m, p = {}) => { const r = await fetch(`${BASE}/${m}?${new URLSearchParams(p)}`, { headers: { 'x-api-key': KEY } }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
(async () => {
  const h = await get('getHotels'); const pid = h.j.data[0].propertyID;
  const rt = await get('getRoomTypes', { propertyIDs: pid });
  console.log('getRoomTypes', rt.s); (rt.j.data || []).forEach(t => console.log(`  tipo ${t.roomTypeID} · "${t.roomTypeName}" · corto ${t.roomTypeNameShort} · unidades ${t.roomTypeUnits} · max ${t.maxGuests}`));
  const ro = await get('getRooms', { propertyIDs: pid, pageSize: 100 });
  console.log('getRooms', ro.s, 'keys', Object.keys(ro.j), Array.isArray(ro.j.data) ? 'data[] ' + ro.j.data.length : typeof ro.j.data);
  const blocks = Array.isArray(ro.j.data) ? ro.j.data : [];
  blocks.forEach(b => { console.log('  bloque keys', Object.keys(b)); (b.rooms || []).forEach(r => console.log(`  hab ${r.roomID} · "${r.roomName}" · tipo ${r.roomTypeID} "${r.roomTypeName}"`)); });
  const so = await get('getSources', { propertyIDs: pid });
  console.log('getSources', so.s); (so.j.data || []).forEach(s => console.log(`  fuente ${s.sourceID} · "${s.sourceName}" · ${s.isThirdParty ? 'OTA' : 'propia'}`));
  const pm = await get('getPaymentMethods', { propertyID: pid });
  console.log('getPaymentMethods', pm.s, JSON.stringify(pm.j.data || pm.j).slice(0, 600));
})().catch(e => { console.error(e.message); process.exit(1); });
