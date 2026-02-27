const express = require('express');
const initSqlJs = require('sql.js');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = 3001;
const DB_PATH = path.join(__dirname, 'attiq.db');

app.use(cors());
app.use(express.json());

// ─── DB Setup ─────────────────────────────────────────────────────────────────
// sql.js works entirely in memory, so we load from file on startup
// and save back to file after every write.

let db;

async function initDb() {
  const SQL = await initSqlJs();

  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      description TEXT NOT NULL,
      weight INTEGER NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT (datetime('now'))
    )
  `);

  saveDb(); // ensure file exists immediately
  console.log('✅ Database ready');
}

function saveDb() {
  const data = db.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

// Helper: run a SELECT and return rows as array of objects
function queryAll(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

// Helper: run a SELECT returning one row
function queryOne(sql, params = []) {
  const rows = queryAll(sql, params);
  return rows[0] || null;
}

// ─── Routes ───────────────────────────────────────────────────────────────────

// GET all entries (latest first)
app.get('/api/entries', (req, res) => {
  const entries = queryAll('SELECT * FROM entries ORDER BY created_at DESC');
  res.json(entries);
});

// GET score summary
app.get('/api/score', (req, res) => {
  const result = queryOne(`
    SELECT
      COALESCE(SUM(CASE WHEN type = 'good_deed' THEN weight ELSE 0 END), 0) AS good_total,
      COALESCE(SUM(CASE WHEN type = 'sin' THEN weight ELSE 0 END), 0) AS sin_total
    FROM entries
  `);
  const score = result.good_total - result.sin_total;
  res.json({ ...result, score });
});

// POST new entry
app.post('/api/entries', (req, res) => {
  const { type, description, weight = 1 } = req.body;

  if (!type || !description) {
    return res.status(400).json({ error: 'type and description are required' });
  }
  if (!['sin', 'good_deed'].includes(type)) {
    return res.status(400).json({ error: 'type must be "sin" or "good_deed"' });
  }
  if (typeof weight !== 'number' || weight < 1 || weight > 10) {
    return res.status(400).json({ error: 'weight must be a number between 1 and 10' });
  }

  db.run('INSERT INTO entries (type, description, weight) VALUES (?, ?, ?)', [type, description, weight]);
  saveDb();

  const entry = queryOne('SELECT * FROM entries WHERE id = last_insert_rowid()');
  res.status(201).json(entry);
});

// DELETE an entry
app.delete('/api/entries/:id', (req, res) => {
  const { id } = req.params;
  const before = queryOne('SELECT id FROM entries WHERE id = ?', [id]);
  if (!before) return res.status(404).json({ error: 'Entry not found' });

  db.run('DELETE FROM entries WHERE id = ?', [id]);
  saveDb();
  res.json({ success: true });
});

// ─── Start ────────────────────────────────────────────────────────────────────
initDb().then(() => {
  app.listen(PORT, () => {
    console.log(`✨ Attiq Heaven or Hell API running on http://localhost:${PORT}`);
  });
}).catch(err => {
  console.error('Failed to initialize database:', err);
  process.exit(1);
});