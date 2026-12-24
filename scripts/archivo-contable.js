// Cierre diario de Casa Ceci Inn: auditoría nocturna automática + archivo contable por correo.
// Lo ejecuta GitHub Actions todos los días a las 11:00 p. m. (hora de San José del Cabo).
const crypto = require('crypto');
const admin = require('firebase-admin');
const nodemailer = require('nodemailer');
const XLSX = require('xlsx');
const { buildDaily, planAudit, buildConta, weekStart, contaToWorkbook } = require('../report.js');

const need = k => { const v = (process.env[k] || '').trim(); if (!v) throw new Error(`Falta el secreto ${k}`); return v; };
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const diffDays = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5);
const newId = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');

async function main() {
  if (!admin.apps.length) { if (process.env.FIREBASE_SA) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SA)) }); else admin.initializeApp(); }
  const db = admin.firestore();
  const log = (a, d) => db.collection('log').add({ at: new Date().toISOString(), u: 'Cierre automático', a, d });

  // Día que se cierra: la fecha local de hace 3 horas (si GitHub se retrasa pasada la medianoche, sigue siendo el mismo día).
  const tz = process.env.TZ_HOTEL || 'America/Mazatlan';
  // GitHub a veces ejecuta tarde las tareas programadas. Si corre a partir de las 9 p. m. se cierra el día de hoy;
  // si corre más tarde (madrugada o al día siguiente) se cierra el día anterior. Nunca se cierra un día antes del cierre del hotel.
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).formatToParts(new Date()).map(p => [p.type, p.value]));
  const localDay = `${parts.year}-${parts.month}-${parts.day}`, hour = +parts.hour % 24;
  const manual = (process.env.REPORT_DATE || '').trim();
  const date = manual || (hour >= 21 ? localDay : addDays(localDay, -1));
  const since = addDays(date, -45);

  const load = async () => {
    const [h, o, rs, vs, pk, ex, wk] = await Promise.all([db.doc('cfg/hotel').get(), db.doc('cfg/ops').get(), db.collection('rooms').get(), db.collection('res').where('dep', '>=', since).get(),
      db.collection('park').where('d', '>=', since).get(), db.collection('exp').where('d', '>=', since).get(), db.collection('week').get()]);
    const docs = q => q.docs.map(d => Object.assign({}, d.data(), { id: d.id }));
    if (!h.exists) throw new Error('El hotel no está configurado en Firebase.');
    return {
      cfg: Object.assign({}, h.data(), o.exists && o.data().bdate ? o.data() : {}),
      rooms: rs.docs.map(d => Object.assign({}, d.data(), { id: d.id })),
      res: vs.docs.map(d => Object.assign({ folio: [] }, d.data(), { id: d.id })),
      park: docs(pk), exp: docs(ex), week: docs(wk),
    };
  };

  const mailDoc = db.doc('cfg/mail');
  if (!manual && process.env.FORCE !== '1') { const md = await mailDoc.get(); if (md.exists && md.data().lastSent === date) { console.log('El cierre del', date, 'ya se envió. Nada que hacer.'); return; } }
  let data = await load();

  /* ---------- 1. Auditoría nocturna automática ---------- */
  if ((process.env.AUTO_AUDIT || '1') !== '0' && !(process.env.REPORT_DATE || '').trim()) {
    let b = data.cfg.bdate || date;
    const audits = (data.cfg.audits || []).slice();
    if (b < date && diffDays(b, date) > 7) {
      await log('Fecha de negocio ajustada', `De ${b} a ${date} sin cargos (más de 7 días sin cierre)`);
      b = date;
    }
    while (b <= date) {
      // Si una tablet ya cerró este día, no se vuelve a cerrar.
      const won = await db.runTransaction(async tx => { const ref = db.doc('cfg/ops'), sn = await tx.get(ref); const cur = sn.exists && sn.data().bdate ? sn.data().bdate : (data.cfg.bdate || b); if (cur !== b) return false; tx.set(ref, { bdate: addDays(b, 1), audits: (sn.exists && sn.data().audits) || data.cfg.audits || [] }); return true; });
      if (!won) { data = await load(); if (!data.cfg.bdate || data.cfg.bdate <= b) break; b = data.cfg.bdate; continue; }
      const plan = planAudit(data, b, newId);
      const batch = db.batch();
      plan.updates.forEach(u => { const body = Object.assign({}, u.data); delete body.id; batch.set(db.doc('res/' + u.id), body); });
      plan.dirty.forEach(id => batch.update(db.doc('rooms/' + id), { hk: 'sucia', hkBy: 'Cierre automático', hkAt: new Date().toISOString() }));
      audits.unshift(plan.audit);
      batch.set(db.doc('cfg/ops'), { bdate: addDays(b, 1), audits: audits.slice(0, 40) });
      await batch.commit();
      await log('Auditoría nocturna', `Cierre automático del ${b} · ${plan.audit.hab} hab. · ${plan.audit.ns} no show` + (plan.pendingDep.length ? ` · ${plan.pendingDep.length} salida(s) sin check-out` : ''));
      console.log('Auditoría', b, plan.audit);
      b = addDays(b, 1);
      data = await load();
    }
  }

  /* ---------- 2. Archivo contable (formato de contabilidad de Casa Ceci) ---------- */
  const rep = buildDaily(data, date);
  const conta = buildConta(data, weekStart(date), date);
  const xlsx = XLSX.write(contaToWorkbook(XLSX, conta), { type: 'buffer', bookType: 'xlsx' });
  const sd = conta.saldo, mx = n => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(+n || 0);
  const saldoHtml = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:760px;margin:16px 0;border:1px solid #dbe4ef;border-radius:10px;padding:14px 18px"><div style="font-size:16px;font-weight:700;color:#1d4e89">${sd.title} · SALDO (al ${date})</div><table style="border-collapse:collapse;width:100%;margin-top:8px;font-size:14px">${[['Casa Ceci Inn (efectivo)', mx(sd.hotelCash)], ['Estacionamiento Ceci', mx(sd.parkTotal)], ['Saldo a favor', mx(sd.saldoFavor)], ['Egresos', mx(sd.expMXN)], ['Subtotal', mx(sd.C14)], ['Dólares', sd.usd + ' USD'], ['Caja chica', mx(sd.cajaChica)], ['TOTAL CASA CECI INN', mx(sd.total)], ['Total transferencias (netas)', mx(sd.trans)], ['Diferencia', mx(sd.diff)]].map(r => `<tr><td style="padding:5px 0;border-bottom:1px solid #eef2f7">${r[0]}</td><td style="padding:5px 0;border-bottom:1px solid #eef2f7;text-align:right;font-weight:700">${r[1]}</td></tr>`).join('')}</table><p style="color:#5a6b80;font-size:12px">Adjunto: ${conta.filename} con las hojas CASA CECI INN, ESTACIONAMIENTO CECI, EGRESOS y SALDO $ (semana en curso hasta hoy).</p></div>`;

  const user = need('SMTP_USER'), pass = need('SMTP_PASS').replace(/\s+/g, ''), to = need('REPORT_TO');
  const transport = process.env.SMTP_HOST
    ? nodemailer.createTransport({ host: process.env.SMTP_HOST, port: +(process.env.SMTP_PORT || 465), secure: (process.env.SMTP_PORT || '465') === '465', auth: { user, pass } })
    : nodemailer.createTransport({ service: 'gmail', auth: { user, pass } });
  const name = data.cfg.name || 'Hotel';
  const fecha = new Date(date + 'T12:00:00Z').toLocaleDateString('es-MX', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const info = await transport.sendMail({
    from: `"${name}" <${user}>`, to,
    subject: `Archivo contable · ${name} · ${fecha}`,
    html: saldoHtml + rep.html,
    attachments: [{ filename: conta.filename, content: xlsx }],
  });
  await log('Archivo contable enviado', `${date} · a ${to}`);
  if (!manual) await mailDoc.set({ lastSent: date, at: new Date().toISOString() });
  console.log('Enviado:', info.messageId, 'para', to, 'fecha', date);
}
module.exports = main;
if (require.main === module) main().catch(e => { console.error('Error en el cierre diario:', e.message); process.exit(1); });
