const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data.sqlite');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS site_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    mode TEXT NOT NULL DEFAULT 'open',
    vacation_until TEXT,
    closed_today_date TEXT,
    version INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS admin_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    nom TEXT NOT NULL,
    tel TEXT NOT NULL,
    email TEXT NOT NULL,
    marque TEXT DEFAULT '',
    modele TEXT DEFAULT '',
    annee TEXT DEFAULT '',
    km TEXT DEFAULT '',
    immat TEXT DEFAULT '',
    services TEXT NOT NULL DEFAULT '[]',
    message TEXT DEFAULT '',
    pret INTEGER NOT NULL DEFAULT 0,
    date TEXT NOT NULL,
    creneau TEXT NOT NULL,
    flexible INTEGER NOT NULL DEFAULT 0,
    contactpref TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'en_attente',
    client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    nom TEXT NOT NULL,
    tel TEXT DEFAULT '',
    email TEXT DEFAULT '',
    adresse TEXT DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    notes TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS vehicules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    marque TEXT DEFAULT '',
    modele TEXT DEFAULT '',
    annee TEXT DEFAULT '',
    km TEXT DEFAULT '',
    immat TEXT DEFAULT '',
    carburant TEXT DEFAULT '',
    vin TEXT DEFAULT '',
    prochain_ct TEXT DEFAULT '',
    derniere_revision TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS quotes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    vehicule_id INTEGER REFERENCES vehicules(id) ON DELETE SET NULL,
    date TEXT NOT NULL,
    statut TEXT NOT NULL DEFAULT 'envoyé',
    items TEXT NOT NULL DEFAULT '[]'
  );

  CREATE TABLE IF NOT EXISTS invoices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    vehicule_id INTEGER REFERENCES vehicules(id) ON DELETE SET NULL,
    date TEXT NOT NULL,
    statut TEXT NOT NULL DEFAULT 'impayée',
    items TEXT NOT NULL DEFAULT '[]'
  );

  CREATE TABLE IF NOT EXISTS testimonials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    nom TEXT NOT NULL,
    note INTEGER NOT NULL DEFAULT 5,
    texte TEXT NOT NULL DEFAULT '',
    published INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS doc_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    nom TEXT NOT NULL,
    items TEXT NOT NULL DEFAULT '[]'
  );

  CREATE TABLE IF NOT EXISTS communications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
    appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
    invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
    channel TEXT NOT NULL,
    kind TEXT NOT NULL,
    recipient TEXT DEFAULT '',
    status TEXT NOT NULL,
    detail TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS nps_responses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
    tel TEXT NOT NULL,
    score INTEGER,
    raw_message TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS waitlist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    phone TEXT NOT NULL,
    date TEXT NOT NULL,
    slot TEXT NOT NULL,
    details TEXT NOT NULL,
    UNIQUE(phone, date, slot)
  );
  CREATE INDEX IF NOT EXISTS appt_date ON appointments(date);

  CREATE TABLE IF NOT EXISTS maintenance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vehicule_id INTEGER NOT NULL REFERENCES vehicules(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    label TEXT NOT NULL,
    km TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS maintenance_vehicle ON maintenance(vehicule_id, date);
  CREATE TABLE IF NOT EXISTS booklet_links (
    vehicule_id INTEGER PRIMARY KEY REFERENCES vehicules(id) ON DELETE CASCADE,
    digest TEXT NOT NULL UNIQUE,
    expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS portal_accounts (
    client_id INTEGER PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
    login TEXT NOT NULL UNIQUE,
    invite_digest TEXT UNIQUE,
    invite_expires INTEGER,
    password_hash TEXT,
    password_salt TEXT
  );
  CREATE TABLE IF NOT EXISTS portal_sessions (
    digest TEXT PRIMARY KEY,
    client_id INTEGER NOT NULL REFERENCES portal_accounts(client_id) ON DELETE CASCADE,
    expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS website (
    id INTEGER PRIMARY KEY CHECK(id=1),
    revision INTEGER NOT NULL DEFAULT 0,
    content TEXT
  );
  INSERT OR IGNORE INTO website(id) VALUES(1);
  CREATE TABLE IF NOT EXISTS website_photos (
    id TEXT PRIMARY KEY,
    bytes BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS appointment_parts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    appointment_id INTEGER NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    received_on TEXT
  );
  CREATE INDEX IF NOT EXISTS parts_by_appointment ON appointment_parts(appointment_id);
  CREATE TABLE IF NOT EXISTS daily_checks (
    task TEXT PRIMARY KEY,
    day TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS catalog (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK(kind IN ('part','service')),
    label TEXT NOT NULL, reference TEXT NOT NULL, supplier TEXT NOT NULL,
    price REAL NOT NULL CHECK(price>=0), revision INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS drivers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    name TEXT NOT NULL, phone TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS driver_vehicles (
    driver_id INTEGER NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
    vehicle_id INTEGER NOT NULL REFERENCES vehicules(id) ON DELETE CASCADE,
    PRIMARY KEY(driver_id,vehicle_id)
  );
  CREATE TABLE IF NOT EXISTS referral_program (
    id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0,
    goal INTEGER NOT NULL DEFAULT 1, reward TEXT NOT NULL DEFAULT ''
  );
  INSERT OR IGNORE INTO referral_program(id) VALUES(1);
  CREATE TABLE IF NOT EXISTS referral_codes (
    client_id INTEGER PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
    code TEXT UNIQUE NOT NULL
  );
  CREATE TABLE IF NOT EXISTS referrals (
    client_id INTEGER PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
    sponsor_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    date TEXT NOT NULL, CHECK(client_id<>sponsor_id)
  );
  CREATE TABLE IF NOT EXISTS referral_awards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    date TEXT NOT NULL, reward TEXT NOT NULL, cost INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS workshop_papers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, date TEXT NOT NULL, snapshot TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS papers_client ON workshop_papers(client_id);
`);

db.exec(`
  INSERT INTO site_state (id, mode, vacation_until, closed_today_date, version)
  SELECT 1, 'open', NULL, NULL, 1
  WHERE NOT EXISTS (SELECT 1 FROM site_state WHERE id = 1);
`);

/* migrations: add columns that may not exist yet on an older database file */
function addColumnIfMissing(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}
addColumnIfMissing('quotes', 'discount_type', "discount_type TEXT");
addColumnIfMissing('quotes', 'discount_value', "discount_value REAL NOT NULL DEFAULT 0");
addColumnIfMissing('invoices', 'discount_type', "discount_type TEXT");
addColumnIfMissing('invoices', 'discount_value', "discount_value REAL NOT NULL DEFAULT 0");
addColumnIfMissing('appointments', 'reminder_sent', "reminder_sent INTEGER NOT NULL DEFAULT 0");
addColumnIfMissing('site_state', 'fidelity_threshold', "fidelity_threshold INTEGER NOT NULL DEFAULT 5");
addColumnIfMissing('site_state', 'fidelity_reward', "fidelity_reward TEXT NOT NULL DEFAULT 'une remise fidélité'");
addColumnIfMissing('site_state', 'overload_threshold', "overload_threshold INTEGER NOT NULL DEFAULT 6");
addColumnIfMissing('communications', 'invoice_id', "invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL");

addColumnIfMissing('nps_responses', 'message_sid', 'message_sid TEXT');
addColumnIfMissing('invoices', 'vehicule_km', 'vehicule_km TEXT');
addColumnIfMissing('invoices', 'due_date', 'due_date TEXT');
addColumnIfMissing('invoices','source_quote_id','source_quote_id INTEGER REFERENCES quotes(id) ON DELETE SET NULL');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS invoice_from_quote ON invoices(source_quote_id) WHERE source_quote_id IS NOT NULL');
addColumnIfMissing('quotes', 'vehicule_km', 'vehicule_km TEXT');
addColumnIfMissing('appointments', 'attendance', "attendance TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('admin_users', 'permissions', 'permissions TEXT');
addColumnIfMissing('appointments', 'client_verified', 'client_verified INTEGER NOT NULL DEFAULT 0');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS nps_message_sid ON nps_responses(message_sid)');

module.exports = db;
