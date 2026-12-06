// Genera el archivo contable del día y lo envía por correo.
// Lo ejecuta GitHub Actions todos los días a las 11:00 p. m. (hora de San José del Cabo).
const admin = require('firebase-admin');
const nodemailer = require('nodemailer');
const XLSX = require('xlsx');
const { buildDaily } = require('../report.js');

const need = k => { const v = (process.env[k] || '').trim(); if (!v) { console.error(`Falta el secreto ${k} en GitHub (Settings → Secrets and variables → Actions).`); process.exit(1); } return v; };

(async () => {
  const sa = JSON.parse(need('FIREBASE_SA'));
  admin.initializeApp({ credential: admin.credential.cert(sa) });
  const db = admin.firestore();

  const tz = process.env.TZ_HOTEL || 'America/Mazatlan';
  const date = (process.env.REPORT_DATE || '').trim() || new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

  const [h, o, rs, vs] = await Promise.all([db.doc('cfg/hotel').get(), db.doc('cfg/ops').get(), db.collection('rooms').get(), db.collection('res').get()]);
  if (!h.exists) { console.error('El hotel no está configurado en Firebase.'); process.exit(1); }
  const cfg = Object.assign({}, h.data(), o.exists ? o.data() : {});
  const rooms = rs.docs.map(d => Object.assign({}, d.data(), { id: d.id }));
  const res = vs.docs.map(d => Object.assign({ folio: [] }, d.data(), { id: d.id }));

  const rep = buildDaily({ cfg, rooms, res }, date);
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

  const fecha = new Date(date + 'T12:00:00Z').toLocaleDateString('es-MX', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const info = await transport.sendMail({
    from: `"${cfg.name || 'Hotel'}" <${user}>`,
    to,
    subject: `Archivo contable · ${cfg.name || 'Hotel'} · ${fecha}`,
    html: rep.html,
    attachments: [{ filename: rep.filename, content: xlsx }],
  });
  await db.collection('log').add({ at: new Date().toISOString(), u: 'Envío automático', a: 'Archivo contable enviado', d: `${date} · a ${to}` });
  console.log('Enviado:', info.messageId, 'para', to, 'fecha', date);
})().catch(e => { console.error('Error al generar o enviar el archivo contable:', e.message); process.exit(1); });
