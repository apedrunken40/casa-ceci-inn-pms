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
    const projected = r2(pending.reduce((s, r) => s + splitBase(r.rate, cfg), 0));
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
      const sp = splitRoom(r.rate, cfg), f = (r.folio || []).slice(), L = (dept, desc, amt) => ({ id: newId(), d: date, dept, desc, amt: r2(amt), k: 'c', auto: 1 });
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

  return { buildDaily, planAudit, splitRoom };
});
