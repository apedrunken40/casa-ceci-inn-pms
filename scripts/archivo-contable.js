// Cierre diario de Casa Ceci Inn: auditoría nocturna automática + archivo contable por correo.
// Lo ejecuta GitHub Actions todos los días a las 11:00 p. m. (hora de San José del Cabo).
const crypto = require('crypto');
const admin = require('firebase-admin');
const nodemailer = require('nodemailer');
const XLSX = require('xlsx');
const { buildDaily, planAudit } = require('../report.js');

const need = k => { const v = (process.env[k] || '').trim(); if (!v) { console.error(`Falta el secreto ${k} en GitHub (Settings → Secrets and variables → Actions).`); process.exit(1); } return v; };
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const diffDays = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5);
const newId = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');

(async () => {
  const sa = JSON.parse(need('FIREBASE_SA'));
  admin.initializeApp({ credential: admin.credential.cert(sa) });
  const db = admin.firestore();
  const log = (a, d) => db.collection('log').add({ at: new Date().toISOString(), u: 'Cierre automático', a, d });

  // Día que se cierra: la fecha local de hace 3 horas (si GitHub se retrasa pasada la medianoche, sigue siendo el mismo día).
  const tz = process.env.TZ_HOTEL || 'America/Mazatlan';
  const date = (process.env.REPORT_DATE || '').trim() ||
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - 3 * 3600e3));
  const since = addDays(date, -45);

  const load = async () => {
    const [h, o, rs, vs] = await Promise.all([db.doc('cfg/hotel').get(), db.doc('cfg/ops').get(), db.collection('rooms').get(), db.collection('res').where('dep', '>=', since).get()]);
    if (!h.exists) { console.error('El hotel no está configurado en Firebase.'); process.exit(1); }
    return {
      cfg: Object.assign({}, h.data(), o.exists && o.data().bdate ? o.data() : {}),
      rooms: rs.docs.map(d => Object.assign({}, d.data(), { id: d.id })),
      res: vs.docs.map(d => Object.assign({ folio: [] }, d.data(), { id: d.id })),
    };
  };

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

  /* ---------- 2. Archivo contable ---------- */
  const rep = buildDaily(data, date);
  const wb = XLSX.utils.book_new();
  rep.sheets.forEach(([name, rows]) => {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 34 }, { wch: 26 }, { wch: 14 }, { wch: 22 }, { wch: 30 }, { wch: 18 }, { wch: 14 }, { wch: 14 }];
    XLSX.utils.book_append_sheet(wb, ws, name);
  });
  const xlsx = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  const user = need('SMTP_USER'), pass = need('SMTP_PASS').replace(/\s+/g, ''), to = need('REPORT_TO');
  const transport = process.env.SMTP_HOST
    ? nodemailer.createTransport({ host: process.env.SMTP_HOST, port: +(process.env.SMTP_PORT || 465), secure: (process.env.SMTP_PORT || '465') === '465', auth: { user, pass } })
    : nodemailer.createTransport({ service: 'gmail', auth: { user, pass } });
  const name = data.cfg.name || 'Hotel';
  const fecha = new Date(date + 'T12:00:00Z').toLocaleDateString('es-MX', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const info = await transport.sendMail({
    from: `"${name}" <${user}>`, to,
    subject: `Archivo contable · ${name} · ${fecha}`,
    html: rep.html,
    attachments: [{ filename: rep.filename, content: xlsx }],
  });
  await log('Archivo contable enviado', `${date} · a ${to}`);
  console.log('Enviado:', info.messageId, 'para', to, 'fecha', date);
})().catch(e => { console.error('Error en el cierre diario:', e.message); process.exit(1); });
