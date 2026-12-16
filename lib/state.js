const access = require('./access');
const {paymentInfo} = require('./billing');
const db = require('./db');

function parseJsonSafe(text, fallback) {
  try {
    const v = JSON.parse(text);
    return v === undefined ? fallback : v;
  } catch {
    return fallback;
  }
}

function getSiteStatus() {
  const row = db.prepare('SELECT mode, vacation_until, closed_today_date FROM site_state WHERE id = 1').get();
  return {
    mode: row.mode,
    vacationUntil: row.vacation_until,
    closedTodayDate: row.closed_today_date
  };
}

function getFidelitySettings() {
  const row = db.prepare('SELECT fidelity_threshold, fidelity_reward FROM site_state WHERE id = 1').get();
  return {
    threshold: row.fidelity_threshold,
    reward: row.fidelity_reward
  };
}

function getOverloadThreshold() {
  const row = db.prepare('SELECT overload_threshold FROM site_state WHERE id = 1').get();
  return row.overload_threshold;
}

function bumpVersion() {
  db.prepare('UPDATE site_state SET version = version + 1 WHERE id = 1').run();
}

function rowToVehicule(v) {
  return {
    id: v.id,
    marque: v.marque, modele: v.modele, annee: v.annee, km: v.km, immat: v.immat,
    carburant: v.carburant, vin: v.vin, prochainCT: v.prochain_ct, derniereRevision: v.derniere_revision,
    lastRevision: v.last_revision
  };
}

function rowToDoc(d) {
  return {
    id: d.id,
    vehiculeId: d.vehicule_id,
    vehiculeKm: d.vehicule_km,
    ...('due_date' in d ? paymentInfo(d) : {}),
    ...('source_quote_id' in d ? {sourceQuoteId:d.source_quote_id} : {}),
    ...('invoice_id' in d ? {invoiceId:d.invoice_id} : {}),
    date: d.date,
    statut: d.statut,
    items: parseJsonSafe(d.items, []),
    discountType: d.discount_type || null,
    discountValue: d.discount_value || 0
  };
}

function getAppointments() {
  const rows = db.prepare('SELECT * FROM appointments ORDER BY created_at DESC').all();
  return rows.map((a) => ({
    id: a.id,
    createdAt: a.created_at,
    nom: a.nom, tel: a.tel, email: a.email,
    marque: a.marque, modele: a.modele, annee: a.annee, km: a.km, immat: a.immat,
    services: parseJsonSafe(a.services, []),
    message: a.message,
    pret: !!a.pret,
    date: a.date, creneau: a.creneau,
    flexible: !!a.flexible,
    contactpref: a.contactpref,
    status: a.status,
    attendance: a.attendance,
    clientId: a.client_id,
    clientVerified: !!a.client_verified,
    reminderSent: !!a.reminder_sent
  }));
}

function rowToCommunication(c) {
  return {
    id: c.id,
    createdAt: c.created_at,
    channel: c.channel,
    kind: c.kind,
    recipient: c.recipient,
    status: c.status,
    detail: c.detail
  };
}

function rowToNps(n) {
  return {
    id: n.id,
    createdAt: n.created_at,
    score: n.score,
    rawMessage: n.raw_message,
    signatureVerified: !!n.message_sid
  };
}

const lastRevisionSql = "MAX(COALESCE(v.derniere_revision,''), COALESCE((SELECT MAX(m.date) FROM maintenance m WHERE m.vehicule_id=v.id AND m.revision=1),'')) AS last_revision";
function getClients(has) {
  const clientRows = db.prepare('SELECT * FROM clients ORDER BY created_at DESC').all();
  const vehStmt = db.prepare('SELECT v.*, ' + lastRevisionSql + ' FROM vehicules v WHERE v.client_id = ?');
  const quoteStmt = db.prepare('SELECT q.*,i.id AS invoice_id FROM quotes q LEFT JOIN invoices i ON i.source_quote_id=q.id WHERE q.client_id=? ORDER BY q.date DESC');
  const invoiceStmt = db.prepare('SELECT * FROM invoices WHERE client_id = ? ORDER BY date DESC');
  const commStmt = db.prepare('SELECT * FROM communications WHERE client_id = ? ORDER BY created_at DESC');
  const npsStmt = db.prepare('SELECT * FROM nps_responses WHERE client_id = ? ORDER BY created_at DESC');

  return clientRows.map((c) => ({
    id: c.id,
    createdAt: c.created_at,
    nom: c.nom, tel: c.tel, email: c.email, adresse: c.adresse,
    tags: parseJsonSafe(c.tags, []),
    notes: c.notes,
    vehicules: vehStmt.all(c.id).map(rowToVehicule),
    quotes: has('billing') ? quoteStmt.all(c.id).map(rowToDoc) : [],
    invoices: has('billing') ? invoiceStmt.all(c.id).map(rowToDoc) : [],
    communications: has('billing') && has('agenda') ? commStmt.all(c.id).map(rowToCommunication) : [],
    npsResponses: has('reviews') ? npsStmt.all(c.id).map(rowToNps) : []
  }));
}

const CT_WARNING_DAYS = 60;
const REVISION_INTERVAL_MONTHS = 12;

function nextRevision(last) {
  if (!last) return '';
  const due = new Date(last + 'T00:00:00Z');
  if (isNaN(due)) return '';
  const day = due.getUTCDate();
  due.setUTCMonth(due.getUTCMonth() + REVISION_INTERVAL_MONTHS);
  if (due.getUTCDate() !== day) due.setUTCDate(0);
  return due.toISOString().slice(0,10);
}

function daysBetween(a, b) {
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

/** CT et révisions arrivant à échéance (ou déjà dépassées) sur tous les véhicules. */
function getAlerts() {
  const today = new Date();
  today.setHours(0,0,0,0);
  const rows = db.prepare(`
    SELECT v.*, c.nom AS client_nom, ${lastRevisionSql}
    FROM vehicules v JOIN clients c ON c.id = v.client_id
  `).all();

  const alerts = [];
  rows.forEach((v) => {
    const vehicule = [v.marque, v.modele].filter(Boolean).join(' ') || 'Véhicule';

    if (v.prochain_ct) {
      const due = new Date(v.prochain_ct + 'T00:00:00');
      if (!isNaN(due)) {
        const diffDays = daysBetween(today, due);
        if (diffDays <= CT_WARNING_DAYS) {
          alerts.push({
            type: 'ct', clientId: v.client_id, clientNom: v.client_nom,
            vehiculeId: v.id, vehicule, dueDate: v.prochain_ct,
            urgency: diffDays < 0 ? 'overdue' : 'soon'
          });
        }
      }
    }

    if (v.last_revision) {
      const dueDate = nextRevision(v.last_revision);
      if (dueDate) {
        const due = new Date(dueDate + 'T00:00:00');
        const diffDays = daysBetween(today, due);
        if (diffDays <= CT_WARNING_DAYS) {
          alerts.push({
            type: 'revision', clientId: v.client_id, clientNom: v.client_nom,
            vehiculeId: v.id, vehicule, dueDate,
            urgency: diffDays < 0 ? 'overdue' : 'soon'
          });
        }
      }
    }
  });

  alerts.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return alerts;
}

function getTestimonials() {
  return db.prepare('SELECT * FROM testimonials ORDER BY created_at DESC').all().map((t) => ({
    id: t.id,
    createdAt: t.created_at,
    nom: t.nom,
    note: t.note,
    texte: t.texte,
    published: !!t.published
  }));
}

function getDocTemplates() {
  return db.prepare('SELECT * FROM doc_templates ORDER BY nom ASC').all().map((t) => ({
    id: t.id,
    nom: t.nom,
    items: parseJsonSafe(t.items, [])
  }));
}

function getAdminState(grants) {
  const has = key=>grants.permissions.includes(key);
  const clients = has('clients') ? getClients(has) : [];
  const appointments = has('agenda') ? getAppointments() : [];
  if (has('portal')) {
    const records = new Map(clients.map(c=>[c.id,c]));
    for (const a of appointments) {
      const client=records.get(a.clientId);
      if (client) a.portalVisible=a.clientVerified || matchingContact(a,client);
    }
  }
  return {
    access: grants,
    dependencies: grants.owner ? access.dependencies : undefined,
    status: getSiteStatus(),
    appointments,
    clients,
    alerts: has('clients') ? getAlerts() : [],
    testimonials: has('reviews') ? getTestimonials() : [],
    adminUsers: grants.owner ? access.users() : [],
    fidelity: getFidelitySettings(),
    docTemplates: has('billing') ? getDocTemplates() : [],
    overloadThreshold: getOverloadThreshold()
  };
}

/** Normalizes a phone number to bare digits with a leading 0 (so +33612345678 and 06 12 34 56 78 compare equal). */
function normTel(tel) {
  let digits = (tel || '').replace(/\D/g, '');
  digits = digits.replace(/^(?:00)?33(?=\d{9}$)/,'0');
  return digits;
}
function normText(text) {
  return (text || '').trim().toLowerCase();
}

function matchingContact(a,c) {
  const tel=normTel(c.tel), email=normText(c.email);
  return !!((tel && normTel(a.tel)===tel) || (email && normText(a.email)===email));
}

/** Finds an existing client matching by phone, e-mail or exact name. Returns the client row (raw db shape) or null. */
function findMatchingClient(tel, email, nom) {
  const wantTel = normTel(tel);
  const wantEmail = normText(email);
  const wantNom = normText(nom);
  const clients = db.prepare('SELECT * FROM clients').all();
  const contacts = clients.filter(c=>(wantTel && normTel(c.tel)===wantTel) ||
    (wantEmail && normText(c.email)===wantEmail));
  // Avoid assigning a visit (and a possible absence) to an arbitrary duplicate.
  if (contacts.length) return contacts.length===1 ? contacts[0] : null;
  const names = clients.filter(c=>wantNom && normText(c.nom)===wantNom);
  return names.length===1 ? names[0] : null;
}

/** Créneaux already used on a given date by appointments that are not cancelled. */
function getTakenSlots(date,exceptId=0) {
  const rows = db.prepare("SELECT creneau FROM appointments WHERE date = ? AND id != ? AND status != 'annule'").all(date,exceptId);
  return rows.map((r) => r.creneau);
}

function docTotalFromRow(entry) {
  const items = parseJsonSafe(entry.items, []);
  const subtotal = items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.price) || 0), 0);
  let discount = 0;
  if (entry.discount_type === 'percent') discount = subtotal * ((entry.discount_value || 0) / 100);
  else if (entry.discount_type === 'fixed') discount = Math.min(subtotal, entry.discount_value || 0);
  return Math.max(0, subtotal - discount);
}

function monthKey(dateStr) {
  return (dateStr || '').slice(0, 7);
}

/** Last 6 months (oldest first) of RDV activity, nouveaux clients, factures impayées, marques et interventions les plus demandées. */
function getReports() {
  const today = new Date();
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    months.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'));
  }

  let totalUnpaid = 0;
  const unpaidRows = [];

  db.prepare('SELECT * FROM invoices').all().forEach((inv) => {
    if (inv.statut !== 'payée') {
      totalUnpaid += docTotalFromRow(inv);
      unpaidRows.push({ id: inv.id, clientId: inv.client_id, date: inv.date, total: docTotalFromRow(inv), ...paymentInfo(inv,today) });
    }
  });

  const clientStmt = db.prepare('SELECT nom FROM clients WHERE id = ?');
  const unpaidInvoices = unpaidRows
    .sort((a, b) => b.overdueDays-a.overdueDays || (a.date || '').localeCompare(b.date || ''))
    .map((inv) => ({ ...inv, clientNom: (clientStmt.get(inv.clientId) || {}).nom || '—' }));

  const apptsByMonth = {};
  months.forEach((m) => { apptsByMonth[m] = 0; });
  const statusCounts = { en_attente: 0, confirme: 0, annule: 0 };
  const serviceCounts = {};
  const brandCounts = {};

  db.prepare('SELECT * FROM appointments').all().forEach((a) => {
    const m = monthKey(a.date);
    if (m in apptsByMonth) apptsByMonth[m] += 1;
    if (a.status in statusCounts) statusCounts[a.status] += 1;
    if (a.status !== 'annule') {
      parseJsonSafe(a.services, []).forEach((s) => { serviceCounts[s] = (serviceCounts[s] || 0) + 1; });
      if (a.marque) brandCounts[a.marque] = (brandCounts[a.marque] || 0) + 1;
    }
  });

  const newClientsByMonth = {};
  months.forEach((m) => { newClientsByMonth[m] = 0; });
  db.prepare('SELECT created_at FROM clients').all().forEach((c) => {
    const m = monthKey((c.created_at || '').slice(0, 10));
    if (m in newClientsByMonth) newClientsByMonth[m] += 1;
  });

  const topServices = Object.entries(serviceCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([label, count]) => ({ label, count }));

  const topBrands = Object.entries(brandCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([label, count]) => ({ label, count }));

  const nonCancelled = statusCounts.confirme + statusCounts.en_attente + statusCounts.annule;
  const confirmationRate = nonCancelled > 0 ? Math.round((statusCounts.confirme / nonCancelled) * 100) : 0;

  return {
    months,
    apptsByMonth,
    newClientsByMonth,
    totalUnpaid,
    unpaidInvoices,
    statusCounts,
    confirmationRate,
    topServices,
    topBrands,
    legacySms: db.prepare('SELECT COUNT(*) total, COUNT(client_id) linked FROM nps_responses WHERE message_sid IS NULL').get(),
    clientCount: db.prepare('SELECT COUNT(*) n FROM clients').get().n
  };
}

module.exports = {
  nextRevision,
  getSiteStatus,
  getAdminState,
  bumpVersion,
  parseJsonSafe,
  findMatchingClient,
  getTakenSlots,
  getReports,
  getAlerts,
  getTestimonials,
  normTel,
  matchingContact,
  rowToDoc,
  getFidelitySettings,
  getDocTemplates,
  getOverloadThreshold
};
