/* Archivo contable diario de Casa Ceci Inn.
   Se usa en la app (Reportes) y en el envío automático por correo (scripts/archivo-contable.js). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ArchivoContable = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DEPT = { HAB: 'Hospedaje', IVA: 'IVA', ISH: 'ISH', DSA: 'Saneamiento ambiental', AYB: 'Alimentos y bebidas', COC: 'Cocina', MIN: 'Minibar', LAV: 'Lavandería', SPA: 'Spa', EST: 'Estacionamiento', TEL: 'Teléfono', OTR: 'Otros', PAG: 'Pago' };
  const ORDER = ['HAB', 'IVA', 'ISH', 'DSA', 'AYB', 'COC', 'MIN', 'LAV', 'SPA', 'EST', 'TEL', 'OTR'];
  const r2 = n => Math.round((+n || 0) * 100) / 100;
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fdate = (s, o) => { try { return new Date(s + 'T00:00:00Z').toLocaleDateString('es-MX', Object.assign({ timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }, o || {})); } catch (e) { return s; } };
  const money = (n, cur) => { try { return new Intl.NumberFormat('es-MX', { style: 'currency', currency: cur || 'MXN' }).format(+n || 0); } catch (e) { return '$' + (+n || 0).toFixed(2); } };
  const bal = r => r2((r.folio || []).reduce((s, l) => s + (l.k === 'p' ? -l.amt : l.amt), 0));
  const splitBase = (P, c) => { P = +P || 0; const iva = +c.iva || 0, ish = +c.ish || 0, d = Math.min(+c.dsa || 0, P); return c.incl !== true ? r2(P) : r2((P - d) / (1 + (iva + ish) / 100)); };
  const meth = l => l.meth || String(l.desc || '').replace(/^Devolución /, '').split(' · ')[0] || 'Otro';

  function buildDaily(data, date) {
    const cfg = data.cfg || {}, cur = cfg.cur || 'MXN', m = n => money(n, cur);
    const all = data.rooms || [], rooms = all.filter(x => !x.area), res = data.res || [];
    const num = id => { const x = all.find(y => y.id === id); return x ? x.num : (id || '—'); };

    const lines = [];
    res.forEach(r => (r.folio || []).forEach(l => { if (l.d === date) lines.push({ r, l }); }));
    const byDept = {}, byPay = {};
    let tc = 0, tp = 0;
    lines.forEach(({ l }) => {
      if (l.k === 'p') { const k = meth(l); byPay[k] = r2((byPay[k] || 0) + l.amt); tp += l.amt; }
      else { byDept[l.dept] = r2((byDept[l.dept] || 0) + l.amt); tc += l.amt; }
    });
    tc = r2(tc); tp = r2(tp);

    const avail = rooms.filter(x => x.hk !== 'fuera').length;
    const night = res.filter(r => (r.status === 'in' || r.status === 'out') && r.arr <= date && date < r.dep);
    const audited = (cfg.audits || []).some(a => a.d === date);
    const pending = res.filter(r => r.status === 'in' && r.arr <= date && date < r.dep && !(r.folio || []).some(l => l.auto && l.d === date));
    const projected = r2(pending.reduce((s, r) => s + splitBase(r.rate, r.inclRate ? Object.assign({}, cfg, { incl: true }) : cfg), 0));
    const roomRev = r2((byDept.HAB || 0) + projected);
    const occ = avail ? Math.round(night.length / avail * 1000) / 10 : 0;
    const adr = night.length ? r2(roomRev / night.length) : 0;
    const revpar = avail ? r2(roomRev / avail) : 0;

    const arrivals = res.filter(r => r.arr === date && (r.status === 'in' || r.status === 'out'));
    const departures = res.filter(r => r.status === 'out' && r.dep === date);
    const noshows = res.filter(r => r.status === 'ns' && r.arr === date);
    const cancels = res.filter(r => r.status === 'cxl' && r.cxlD === date);
    const created = res.filter(r => r.createdD === date);
    const pendDep = res.filter(r => r.status === 'in' && r.dep <= date);
    const inh = res.filter(r => r.status === 'in').sort((a, b) => String(num(a.room)).localeCompare(String(num(b.room)), 'es', { numeric: true }));
    const receivable = r2(res.filter(r => r.status === 'in' || r.status === 'out').reduce((s, r) => s + Math.max(0, bal(r)), 0));
    const deptRows = Object.keys(byDept).sort((a, b) => (ORDER.indexOf(a) + 99) % 99 - (ORDER.indexOf(b) + 99) % 99);
    const payRows = Object.keys(byPay).sort();

    const summary = { date, name: cfg.name || 'Hotel', audited, avail, occupied: night.length, occ, adr, revpar, roomRev, projected, tc, tp, receivable,
      counts: { arrivals: arrivals.length, departures: departures.length, noshows: noshows.length, cancels: cancels.length, created: created.length, inhouse: inh.length } };

    /* ---------- hojas de Excel ---------- */
    const resumen = [
      ['Archivo contable', summary.name],
      ['Fecha', fdate(date, { weekday: 'long', month: 'long' })],
      ['Auditoría nocturna', audited ? 'Realizada' : 'Pendiente (hospedaje de esta noche estimado)'],
      [],
      ['Indicadores', ''],
      ['Habitaciones disponibles', avail],
      ['Habitaciones ocupadas', night.length],
      ['Ocupación %', occ],
      ['Tarifa promedio (ADR)', adr],
      ['RevPAR', revpar],
      [],
      ['Cargos por concepto', 'Importe'],
      ...deptRows.map(k => [DEPT[k] || k, byDept[k]]),
      ['Total cargos registrados', tc],
    ];
    if (projected) resumen.push(['Hospedaje de esta noche por cargar (sin impuestos)', projected]);
    resumen.push([], ['Cobros por forma de pago', 'Importe'], ...payRows.map(k => [k, byPay[k]]), ['Total cobrado', tp], [],
      ['Movimientos', ''], ['Llegadas', arrivals.length], ['Salidas', departures.length], ['No show', noshows.length], ['Cancelaciones', cancels.length], ['Reservas nuevas', created.length], ['Huéspedes en casa', inh.length], [],
      ['Saldo pendiente de cobro (huéspedes)', receivable]);

    const detalle = [['Reserva', 'Huésped', 'Habitación', 'Concepto', 'Descripción', 'Forma de pago', 'Cargo', 'Abono']]
      .concat(lines.map(({ r, l }) => [r.id, (r.guest || {}).name || '', num(r.room), DEPT[l.dept] || l.dept, l.desc || '', l.k === 'p' ? meth(l) : '', l.k === 'p' ? '' : l.amt, l.k === 'p' ? l.amt : '']));
    detalle.push(['', '', '', '', '', 'Totales', tc, tp]);

    const encasa = [['Habitación', 'Huésped', 'Llegada', 'Salida', 'Tarifa por noche', 'Saldo']]
      .concat(inh.map(r => [num(r.room), (r.guest || {}).name || '', r.arr, r.dep, +r.rate || 0, bal(r)]));

    const mov = [['Tipo', 'Reserva', 'Huésped', 'Habitación', 'Llegada', 'Salida', 'Origen', 'Tarifa']];
    const push = (t, list) => list.forEach(r => mov.push([t, r.id, (r.guest || {}).name || '', num(r.room), r.arr, r.dep, r.src || '', +r.rate || 0]));
    push('Llegada', arrivals); push('Salida', departures); push('No show', noshows); push('Cancelación', cancels); push('Reserva nueva', created);

    const sheets = [['Resumen', resumen], ['Movimientos del día', detalle], ['Huéspedes en casa', encasa], ['Llegadas y salidas', mov]];

    /* ---------- HTML (correo y vista en la app) ---------- */
    const th = 'style="text-align:left;padding:6px 8px;border-bottom:1px solid #dbe4ef;color:#5a6b80;font-size:12px;font-weight:600"';
    const td = 'style="padding:6px 8px;border-bottom:1px solid #eef2f7;font-size:14px"';
    const tdr = 'style="padding:6px 8px;border-bottom:1px solid #eef2f7;font-size:14px;text-align:right;white-space:nowrap"';
    const table = (head, rows, right) => `<table style="border-collapse:collapse;width:100%;margin:6px 0 18px">${head ? '<tr>' + head.map((h, i) => `<th ${right && right.includes(i) ? th.replace('text-align:left', 'text-align:right') : th}>${esc(h)}</th>`).join('') + '</tr>' : ''}${rows.map(r => '<tr>' + r.map((c, i) => `<td ${right && right.includes(i) ? tdr : td}>${c}</td>`).join('') + '</tr>').join('')}</table>`;
    const kpi = (l, v) => `<td style="padding:10px 12px;background:#f4f7fb;border-radius:8px"><div style="font-size:12px;color:#5a6b80">${esc(l)}</div><div style="font-size:20px;font-weight:700;color:#0f1d33">${esc(v)}</div></td>`;
    const h2 = t => `<h2 style="font-size:16px;color:#1d4e89;margin:18px 0 4px">${esc(t)}</h2>`;
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#0f1d33;max-width:760px">
<div style="background:#3a97d4;color:#fff;padding:16px 18px;border-radius:10px 10px 0 0"><div style="font-size:20px;font-weight:700">${esc(summary.name)} · Archivo contable</div><div style="opacity:.9">${esc(fdate(date, { weekday: 'long', month: 'long' }))}</div></div>
<div style="border:1px solid #dbe4ef;border-top:0;padding:14px 18px;border-radius:0 0 10px 10px">
${pendDep.length ? `<p style="background:#ffe3e3;padding:8px 10px;border-radius:6px;font-size:13px"><b>Salidas sin check-out:</b> ${pendDep.map(r => esc(num(r.room) + ' · ' + ((r.guest || {}).name || ''))).join(', ')}. Recepción debe hacer el check-out o extender la estancia; estas habitaciones no se cargaron esta noche.</p>` : ''}
${audited ? '' : '<p style="background:#fff4e5;padding:8px 10px;border-radius:6px;font-size:13px">La auditoría nocturna de este día aún no se ha ejecutado: el hospedaje de esta noche se muestra estimado con las tarifas de los huéspedes en casa.</p>'}
<table style="border-collapse:separate;border-spacing:6px;width:100%"><tr>${kpi('Ocupación', occ + '%')}${kpi('Ocupadas', night.length + ' de ' + avail)}${kpi('ADR', m(adr))}${kpi('RevPAR', m(revpar))}</tr><tr>${kpi('Total cargos', m(tc))}${kpi('Total cobrado', m(tp))}${kpi('Por cobrar', m(receivable))}${kpi('En casa', inh.length)}</tr></table>
${h2('Cargos por concepto')}${table(['Concepto', 'Importe'], deptRows.map(k => [esc(DEPT[k] || k), m(byDept[k])]).concat([['<b>Total cargos</b>', '<b>' + m(tc) + '</b>']]).concat(projected ? [['Hospedaje de esta noche por cargar', m(projected)]] : []), [1])}
${h2('Cobros por forma de pago')}${table(['Forma de pago', 'Importe'], payRows.map(k => [esc(k), m(byPay[k])]).concat([['<b>Total cobrado</b>', '<b>' + m(tp) + '</b>']]), [1])}
${h2('Movimientos')}${table(null, [['Llegadas', arrivals.length], ['Salidas', departures.length], ['No show', noshows.length], ['Cancelaciones', cancels.length], ['Reservas nuevas', created.length]].map(r => [r[0], r[1]]), [1])}
${h2('Huéspedes en casa')}${inh.length ? table(['Hab.', 'Huésped', 'Salida', 'Saldo'], inh.map(r => [esc(num(r.room)), esc((r.guest || {}).name), esc(fdate(r.dep)), m(bal(r))]), [3]) : '<p style="color:#5a6b80">Sin huéspedes en casa.</p>'}
<p style="color:#5a6b80;font-size:12px">El detalle de cada cargo y pago está en el archivo de Excel.</p>
</div></div>`;

    return { summary, sheets, html, filename: `Archivo-contable-${date}.xlsx` };
  }

  /* Auditoría nocturna automática: devuelve los cambios a aplicar para el día `date`. */
  function splitRoom(P, c) {
    P = +P || 0; const iva = +c.iva || 0, ish = +c.ish || 0, dsa = +c.dsa || 0;
    if (c.incl !== true) return { base: r2(P), iva: r2(P * iva / 100), ish: r2(P * ish / 100), dsa: r2(dsa) };
    const d = Math.min(dsa, P), base = r2((P - d) / (1 + (iva + ish) / 100)), vi = r2(base * iva / 100);
    return { base, iva: vi, ish: r2(P - d - base - vi), dsa: r2(d) };
  }
  function planAudit(data, date, newId) {
    const cfg = data.cfg || {}, all = data.rooms || [], res = data.res || [];
    const num = id => { const x = all.find(y => y.id === id); return x ? x.num : (id || '—'); };
    const fd = fdate(date, { year: undefined });
    const updates = [], dirty = [], pendingDep = [];
    let hab = 0, rev = 0, ns = 0;
    res.filter(r => r.status === 'conf' && r.arr <= date).forEach(r => { updates.push({ id: r.id, data: Object.assign({}, r, { status: 'ns' }) }); ns++; });
    res.filter(r => r.status === 'in').forEach(r => {
      if (r.dep <= date) { pendingDep.push(r); return; }
      if ((r.folio || []).some(l => l.auto && l.d === date)) return;
      const sp = splitRoom(r.rate, r.inclRate ? Object.assign({}, cfg, { incl: true }) : cfg), f = (r.folio || []).slice(), L = (dept, desc, amt) => ({ id: newId(), d: date, dept, desc, amt: r2(amt), k: 'c', auto: 1 });
      f.push(L('HAB', `Habitación ${num(r.room)} · noche del ${fd}`, sp.base));
      if (sp.iva) f.push(L('IVA', `IVA ${cfg.iva}% hospedaje`, sp.iva));
      if (sp.ish) f.push(L('ISH', `ISH ${cfg.ish}% hospedaje`, sp.ish));
      if (sp.dsa) f.push(L('DSA', 'Derecho de saneamiento ambiental', sp.dsa));
      updates.push({ id: r.id, data: Object.assign({}, r, { folio: f }) }); hab++; rev += sp.base;
      const x = all.find(y => y.id === r.room); if (x && !x.area && x.hk !== 'fuera' && x.hk !== 'sucia') dirty.push(x.id);
    });
    const avail = all.filter(x => !x.area && x.hk !== 'fuera').length;
    const inh = res.filter(r => r.status === 'in').length;
    return { updates, dirty, pendingDep, audit: { d: date, at: new Date().toISOString(), hab, rev: r2(rev), ns, occ: avail ? Math.round(inh / avail * 100) : 0, auto: 1 } };
  }


  /* ================= Archivo contable semanal (formato Casa Ceci) ================= */
  const addD = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const weekStart = s => { const d = new Date(s + 'T00:00:00Z'), w = (d.getUTCDay() + 6) % 7; return addD(s, -w); };
  const COLS = { J: 'Transferencia', K: 'Airbnb', L: 'Cloud/Stripe', M: 'MercadoPago', O: 'Efectivo', P: 'Dólares' };
  function payCol(l) {
    const m = meth(l).toLowerCase();
    if (l.usd || m.startsWith('dólar') || m.startsWith('dolar')) return 'P';
    if (m.startsWith('efectivo')) return 'O';
    if (m.startsWith('transfer')) return 'J';
    if (m.startsWith('airbnb')) return 'K';
    if (m.includes('stripe') || m.startsWith('cloud')) return 'L';
    if (m.includes('mercado') || m.includes('tarjeta') || m.includes('débito') || m.includes('crédito')) return 'M';
    return null;
  }
  const cardType = l => { const m = meth(l).toLowerCase(); return m.includes('crédito') || m.includes('credito') ? 'CREDITO' : m.includes('débito') || m.includes('debito') ? 'DEBITO' : ''; };
  const srcType = s => { const k = String(s || '').toLowerCase(); if (k.includes('booking')) return 'BOOKING'; if (k.includes('expedia')) return 'EXPEDIA'; if (k.includes('airbnb')) return 'AIRBNB'; if (k.includes('agencia')) return 'AGENCIA'; if (k.includes('corporativo')) return 'CORPORATIVO'; return 'RECEPCION'; };
  const MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
  const DIAS = ['LUNES', 'MARTES', 'MIERCOLES', 'JUEVES', 'VIERNES', 'SABADO', 'DOMINGO'];
  const comm = cfg => Object.assign({ airbnb: 3.71, stripe: 10.6, mp: 3.76 }, cfg.com || {});
  const workers = cfg => (cfg.parkStaff && cfg.parkStaff.length ? cfg.parkStaff : ['LUIS', 'JESUS', 'ANDRES', 'CHRISTOPER']);
  const titleOf = ws => { const we = addD(ws, 6), a = new Date(ws + 'T00:00:00Z'), b = new Date(we + 'T00:00:00Z');
    return `Conta. Semana ${a.getUTCDate()}${a.getUTCMonth()!==b.getUTCMonth()?' '+MESES[a.getUTCMonth()]:''} AL ${b.getUTCDate()} ${MESES[b.getUTCMonth()]} ${b.getUTCFullYear()}`; };

  function weekData(data, ws, upTo) {
    const cfg = data.cfg || {}, all = data.rooms || [], we = addD(ws, 6), end = upTo && upTo < we ? upTo : we;
    const num = id => { const x = all.find(y => y.id === id); return x ? String(x.num).toUpperCase() : (id || ''); };
    const inW = d => d >= ws && d <= end;
    const rows = [];
    (data.res || []).forEach(r => (r.folio || []).forEach(l => {
      if (l.k !== 'p' || !inW(l.d)) return; const col = payCol(l); if (!col) return;
      rows.push({ d: l.d, tipo: srcType(r.src), name: (r.guest || {}).name || '', fac: r.fac ? 'F' : '', n: Math.max(0, Math.round((new Date(r.dep) - new Date(r.arr)) / 864e5)), hab: num(r.room),
        ant: l.ant ? l.amt : '', rest: '', col, v: col === 'P' ? r2(l.usd || 0) : l.amt, card: col === 'M' ? cardType(l) : '' });
    }));
    const park = (data.park || []).filter(p => inW(p.d));
    park.forEach(p => { if (+p.banos) rows.push({ d: p.d, tipo: 'BAÑOS', name: 'Baños', fac: '', n: '', hab: '', ant: '', rest: '', col: 'Q', v: +p.banos, card: '' }); });
    rows.sort((a, b) => a.d.localeCompare(b.d));
    const exp = (data.exp || []).filter(e => inW(e.d)).sort((a, b) => a.d.localeCompare(b.d) || String(a.at || '').localeCompare(String(b.at || '')));
    return { cfg, ws, we, end, rows, park, exp };
  }

  function weekSaldo(data, ws, upTo, depth) {
    depth = depth || 0;
    const W = weekData(data, ws, upTo), cfg = W.cfg, c = comm(cfg), wk = (data.week || []).find(w => w.id === ws) || {};
    const sum = col => r2(W.rows.filter(r => r.col === col).reduce((s, r) => s + (+r.v || 0), 0));
    let prev = null;
    const getPrev = () => { if (prev === null) prev = depth < 8 && ((data.res || []).length || (data.park || []).length || (data.exp || []).length) ? weekSaldo(data, addD(ws, -7), null, depth + 1) : { total: 0, usd: 0, empty: true }; return prev; };
    const usdPrev = wk.usdPrev != null && wk.usdPrev !== '' ? +wk.usdPrev : (depth < 8 ? getPrev().usd : 0);
    const saldoFavor = wk.saldoFavor != null && wk.saldoFavor !== '' ? +wk.saldoFavor : (depth < 8 ? getPrev().total : 0);
    const cajaChica = +wk.cajaChica || 0, ref = wk.ref != null && wk.ref !== '' ? +wk.ref : (cfg.transRef != null ? +cfg.transRef : 15000);
    const ws_ = workers(cfg);
    const parkDays = [0, 1, 2, 3, 4, 5, 6].map(i => { const d = addD(ws, i), p = W.park.find(x => x.d === d) || {}; const pays = ws_.map(n => +((p.pay || {})[n]) || 0); const ing = +p.ing || 0; return { d, ing, pays, sub: r2(ing - pays.reduce((a, b) => a + b, 0)), usd: +p.usd || 0, banos: +p.banos || 0 }; });
    const parkTotal = r2(parkDays.reduce((s, x) => s + x.sub, 0)), parkUSD = r2(parkDays.reduce((s, x) => s + x.usd, 0));
    const expMXN = r2(W.exp.reduce((s, e) => s + (+e.mxn || 0), 0)), expUSD = r2(W.exp.reduce((s, e) => s + (+e.usd || 0), 0));
    const J = sum('J'), K = r2(sum('K') * (1 - c.airbnb / 100)), L = r2(sum('L') * (1 - c.stripe / 100)), M = r2(sum('M') * (1 - c.mp / 100)), O = sum('O'), P = r2(sum('P') + usdPrev), Q = sum('Q');
    const C10 = r2(O + parkTotal), C12 = r2(C10 + saldoFavor), C14 = r2(C12 - expMXN), usd = r2(P + parkUSD - expUSD), total = r2(C14 + cajaChica), trans = r2(J + K + M + L);
    return { W, c, ws, we: W.we, title: titleOf(ws), usdPrev, saldoFavor, cajaChica, ref, parkDays, parkTotal, parkUSD, expMXN, expUSD,
      gross: { J, K: sum('K'), L: sum('L'), M: sum('M'), O, P: sum('P'), Q }, net: { J, K, L, M }, hotelCash: O, C10, C12, C14, usd, total, trans, diff: r2(trans - ref), banos: Q };
  }

  function buildConta(data, ws, upTo) {
    const S = weekSaldo(data, ws, upTo), W = S.W, cfg = W.cfg, c = S.c, wk = workers(cfg);
    const D = s => { const d = new Date(s + 'T12:00:00Z'); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
    const F = (f, v) => ({ t: 'n', f, v: v || 0 });
    const grid = (h, w) => Array.from({ length: h }, () => Array(w).fill(null));
    const set = (g, ref, val) => { const m = ref.match(/^([A-Z]+)(\d+)$/), col = m[1].split('').reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1, row = +m[2] - 1; while (g.length <= row) g.push(Array(g[0].length).fill(null)); g[row][col] = val; };
    const colL = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

    /* Hoja 1: CASA CECI INN */
    const n = W.rows.length, totRow = Math.max(58, 10 + n + 2), last = totRow - 1;
    const h1 = grid(totRow + 6, 17);
    set(h1, 'D3', 'Fecha Inicial Período de Pago'); set(h1, 'G3', D(ws));
    set(h1, 'D4', 'Fecha Final Período de Pago'); set(h1, 'G4', D(W.we));
    set(h1, 'D5', 'Días de Contabilidad'); set(h1, 'G5', 7);
    ['DÍA', 'TIPO DE RESERVA', 'NOMBRE DEL HUESPED', 'FACTURA (F)', 'NUMERO DE NOCHES', 'HABITACIÓN', 'ANTICIPO', 'RESTANTE', 'TRANSFERENCIA', 'AIRBNB', 'CLOUD/STRIPE', 'MERCADOPAGO', 'DEBITO/CREDITO', 'PAGO EFECTIVO', 'DLLS', 'BAÑOS']
      .forEach((t, i) => set(h1, colL(i + 1) + '8', t));
    set(h1, 'B9', D(ws)); set(h1, 'C9', 'RECEPCION'); set(h1, 'D9', 'DOLARES SEMANA PASADA'); set(h1, 'F9', 'DOLARES'); set(h1, 'G9', 'DOLARES'); set(h1, 'P9', S.usdPrev);
    W.rows.forEach((r, i) => { const R = 10 + i;
      set(h1, 'B' + R, D(r.d)); set(h1, 'C' + R, r.tipo); set(h1, 'D' + R, r.name); if (r.fac) set(h1, 'E' + R, r.fac); if (r.n !== '') set(h1, 'F' + R, r.n);
      if (r.hab !== '') set(h1, 'G' + R, /^\d+$/.test(r.hab) ? +r.hab : r.hab); if (r.ant !== '') set(h1, 'H' + R, r.ant);
      set(h1, r.col + R, r.v); if (r.card) set(h1, 'N' + R, r.card); });
    set(h1, 'J' + totRow, F(`SUM(J9:J${last})`, S.net.J));
    set(h1, 'K' + totRow, F(`SUM(K9:K${last})*${(1 - c.airbnb / 100).toFixed(4)}`, S.net.K));
    set(h1, 'L' + totRow, F(`SUM(L9:L${last})*${(1 - c.stripe / 100).toFixed(4)}`, S.net.L));
    set(h1, 'M' + totRow, F(`SUM(M9:M${last})*${(1 - c.mp / 100).toFixed(4)}`, S.net.M));
    set(h1, 'O' + totRow, F(`SUM(O9:O${last})`, S.gross.O)); set(h1, 'P' + totRow, F(`SUM(P9:P${last})`, r2(S.gross.P + S.usdPrev))); set(h1, 'Q' + totRow, F(`SUM(Q9:Q${last})`, S.gross.Q));
    set(h1, 'D' + (totRow + 5), 'Dolares');

    /* Hoja 2: ESTACIONAMIENTO CECI */
    const nw = wk.length, cSub = colL(3 + nw), cTot = colL(4 + nw), cCam = colL(5 + nw), cBan = colL(6 + nw);
    const h2 = grid(21, 7 + nw);
    set(h2, 'B2', 'ESTACIONAMIENTO CECI');
    ['DÍA', 'INGRESO'].concat(wk.map(x => String(x).toUpperCase()), ['SUBTOTAL', 'TOTAL', 'CAMBIO', 'BAÑOS']).forEach((t, i) => set(h2, colL(i + 1) + '4', t));
    S.parkDays.forEach((p, i) => { const R = 5 + i;
      set(h2, 'B' + R, DIAS[i]); if (p.ing) set(h2, 'C' + R, p.ing); p.pays.forEach((v, j) => { if (v) set(h2, colL(3 + j) + R, v); });
      set(h2, cSub + R, F(`C${R}-` + wk.map((_, j) => colL(3 + j) + R).join('-'), p.sub)); set(h2, cTot + R, F(`${cSub}${R}`, p.sub)); set(h2, cCam + R, cfg.parkCambio != null ? +cfg.parkCambio : 250); });
    set(h2, 'B13', 'TOTAL'); ['C'].concat(wk.map((_, j) => colL(3 + j)), [cSub]).forEach(col => set(h2, col + '13', F(`SUM(${col}5:${col}11)`)));
    set(h2, cTot + '13', F(`SUM(${cTot}5:${cTot}12)`, S.parkTotal));
    ['DOLARES'].concat(DIAS, ['sUMA']).forEach((t, i) => set(h2, colL(i + 1) + '16', t));
    S.parkDays.forEach((p, i) => { if (p.usd) set(h2, colL(2 + i) + '17', p.usd); });
    set(h2, 'J20', F('SUM(C17:I20)', S.parkUSD));

    /* Hoja 3: EGRESOS */
    const eLast = Math.max(86, 8 + W.exp.length);
    const h3 = grid(eLast + 2, 9);
    set(h3, 'G2', 'pesos'); set(h3, 'H2', 'dlls'); set(h3, 'B3', S.title);
    set(h3, 'G3', F(`SUM(G7:G${eLast})`, S.expMXN)); set(h3, 'H3', F(`SUM(H7:H${eLast})`, S.expUSD));
    ['PROVEEDOR', 'DESCRIPCIÓN', 'REG 625 PLATAFORMAS', 'REG 621 RIF', 'MONTO', 'DLLS', 'REG 612 ACT. EMPRESARIAL'].forEach((t, i) => set(h3, colL(2 + i) + '6', t));
    W.exp.forEach((e, i) => { const R = 7 + i;
      set(h3, 'B' + R, D(e.d)); if (e.prov) set(h3, 'C' + R, e.prov); set(h3, 'D' + R, e.desc || '');
      if (e.reg === '625') set(h3, 'E' + R, 'X'); if (e.reg === '621') set(h3, 'F' + R, 'X'); if (e.reg === '612') set(h3, 'I' + R, 'X');
      if (+e.mxn) set(h3, 'G' + R, +e.mxn); if (+e.usd) set(h3, 'H' + R, +e.usd); });

    /* Hoja 4: SALDO $ */
    const h4 = grid(25, 4), q = "'CASA CECI INN'!", pq = "'ESTACIONAMIENTO CECI'!";
    set(h4, 'B5', { t: 's', f: 'EGRESOS!B3&" SALDO"', v: S.title + ' SALDO' });
    set(h4, 'B8', 'CASA CECI INN'); set(h4, 'C8', F(`${q}O${totRow}`, S.hotelCash));
    set(h4, 'B9', 'ESTACIONAMIENTO CECI'); set(h4, 'C9', F(`${pq}${cTot}13`, S.parkTotal));
    set(h4, 'B10', '$'); set(h4, 'C10', F('C8+C9', S.C10));
    set(h4, 'B11', 'SALDO A FAVOR'); set(h4, 'C11', S.saldoFavor);
    set(h4, 'B12', '$'); set(h4, 'C12', F('C10+C11', S.C12));
    set(h4, 'B13', 'EGRESOS'); set(h4, 'C13', F('EGRESOS!G3', S.expMXN));
    set(h4, 'B14', 'SUBOTOTAL'); set(h4, 'C14', F('C12-C13', S.C14));
    set(h4, 'B15', 'DOLARES'); set(h4, 'C15', F(`+${q}P${totRow}+${pq}J20-+EGRESOS!H3`, S.usd));
    set(h4, 'B16', 'CAJA CHICA'); if (S.cajaChica) set(h4, 'C16', S.cajaChica);
    set(h4, 'B17', 'TOTAL CASA CECI INN'); set(h4, 'C17', F('C14+C16', S.total));
    set(h4, 'B19', 'TRANSFERENCIA/CLOUDBEDS'); set(h4, 'C19', F(`${q}J${totRow}`, S.net.J));
    set(h4, 'B20', 'AIRBNB'); set(h4, 'C20', F(`${q}K${totRow}`, S.net.K));
    set(h4, 'B21', 'MERCADOPAGO'); set(h4, 'C21', F(`${q}M${totRow}`, S.net.M));
    set(h4, 'B22', 'CLOUD/STRIPE'); set(h4, 'C22', F(`${q}L${totRow}`, S.net.L));
    set(h4, 'B23', 'TOTAL TRANSFERENCIAS'); set(h4, 'C23', F('SUM(C19:C22)', S.trans));
    set(h4, 'B24', 'DIFERENCIA'); set(h4, 'C24', F(`C23-${S.ref}`, S.diff));

    const we = new Date(W.we + 'T00:00:00Z'), a = new Date(ws + 'T00:00:00Z');
    const filename = `CONTA_SEMANA_${a.getUTCDate()}${a.getUTCMonth()!==we.getUTCMonth()?MESES[a.getUTCMonth()]:''}_AL_${we.getUTCDate()}${MESES[we.getUTCMonth()]}DEL${we.getUTCFullYear()}.xlsx`;
    return { saldo: S, filename, sheets: [['CASA CECI INN', h1, [{ wch: 4 }, { wch: 12 }, { wch: 16 }, { wch: 30 }, { wch: 10 }, { wch: 10 }, { wch: 11 }, { wch: 11 }, { wch: 11 }, { wch: 14 }, { wch: 11 }, { wch: 13 }, { wch: 13 }, { wch: 15 }, { wch: 14 }, { wch: 8 }, { wch: 8 }]],
      ['ESTACIONAMIENTO CECI', h2, [{ wch: 4 }, { wch: 12 }].concat(Array(nw + 6).fill({ wch: 12 }))], ['EGRESOS', h3, [{ wch: 4 }, { wch: 12 }, { wch: 18 }, { wch: 40 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 14 }]], ['SALDO $', h4, [{ wch: 4 }, { wch: 30 }, { wch: 16 }, { wch: 6 }]]] };
  }
  function contaToWorkbook(XLSX, conta) {
    const wb = XLSX.utils.book_new();
    const money = { 'CASA CECI INN': /^[H-Q]\d+$/, 'ESTACIONAMIENTO CECI': /^[C-Z]\d+$/, 'EGRESOS': /^[GH]\d+$/, 'SALDO $': /^C\d+$/ };
    conta.sheets.forEach(([name, grid, cols]) => {
      const ser = d => (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86400000;
      grid = grid.map(row => row.map(v => v instanceof Date ? { t: 'n', v: ser(v), z: 'dd/mm/yyyy' } : v));
      const ws = XLSX.utils.aoa_to_sheet(grid, { cellDates: true, dateNF: 'dd/mm/yyyy' });
      Object.keys(ws).forEach(k => { const cell = ws[k]; if (k[0] === '!' || !cell) return;
        if (cell.t === 'd') cell.z = 'dd/mm/yyyy';
        else if (cell.t === 'n' && !cell.z && money[name].test(k) && !(name === 'ESTACIONAMIENTO CECI' && /^[A-Z]17$/.test(k))) cell.z = '#,##0.00'; });
      ws['!cols'] = cols; XLSX.utils.book_append_sheet(wb, ws, name);
    });
    return wb;
  }

  return { buildDaily, planAudit, splitRoom, buildConta, weekSaldo, weekStart, contaToWorkbook, payCol };
});
