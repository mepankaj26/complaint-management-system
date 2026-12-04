// Server code: manages complaints, database and admin login.

require('dotenv').config();

const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const SQLiteStore = require('connect-sqlite3')(session);
const rateLimit = require('express-rate-limit');
const db = require('./database');

const app = express();

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;

// Check admin password and session secret.
if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 14 || !SESSION_SECRET || SESSION_SECRET.length < 32) {
  console.error('Set a unique ADMIN_PASSWORD (14+ characters) and SESSION_SECRET (32+ characters) in .env.');
  process.exit(1);
}

// Create a secure password hash.
const adminPasswordHash = bcrypt.hashSync(ADMIN_PASSWORD, 12);

const CATEGORIES = ['Hostel', 'Library', 'Canteen', 'Academics', 'Transport', 'IT / Wi-Fi', 'Other'];
const PRIORITIES = ['Low', 'Medium', 'High'];
const STATUSES = ['Pending', 'In-Progress', 'Resolved', 'Rejected'];

// Add basic security settings.
app.use(helmet());

// Read data sent from forms.
app.use(express.json({ limit: '20kb' }));
app.use(express.urlencoded({ extended: false, limit: '20kb' }));

app.set('trust proxy', 1);

// Create folder for database and sessions.
const sessionFolder = path.dirname(process.env.DATABASE_FILE || './data/complaints.db');
fs.mkdirSync(sessionFolder, { recursive: true });

// Manage admin login sessions.
app.use(session({
  name: 'complaint_admin_session',
  secret: SESSION_SECRET,
  store: new SQLiteStore({ db: 'sessions.sqlite', dir: sessionFolder }),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: 30 * 60 * 1000
  }
}));

// Create a security token.
app.get('/api/csrf', (req, res) => {
  req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  res.json({ token: req.session.csrfToken });
});

// Check the security token.
function checkCsrf(req, res, next) {
  const token = req.get('x-csrf-token');

  if (!token || !req.session.csrfToken || token !== req.session.csrfToken) {
    return res.status(403).json({ error: 'Security check failed. Refresh the page and try again.' });
  }

  next();
}

// Check if admin is logged in.
function requireAdmin(req, res, next) {
  if (!req.session.isAdmin) {
    return res.status(401).json({ error: 'Please log in as admin.' });
  }

  next();
}

// Limit admin login attempts.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again after 15 minutes.' }
});

// Limit complaint submissions.
const complaintLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many complaints submitted. Please try again later.' }
});

// Clean and limit text entered by users.
function cleanText(value, maxLength) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

// Create a unique complaint ID.
function makeComplaintId() {
  return 'CMP-' + Date.now().toString().slice(-8) + '-' + crypto.randomBytes(2).toString('hex').toUpperCase();
}

// Get complaint details and history.
function getComplaint(id) {
  const complaint = db.prepare('SELECT * FROM complaints WHERE id = ?').get(id);

  if (!complaint) return null;

  complaint.history = db.prepare('SELECT status, note, created_at AS date FROM complaint_history WHERE complaint_id = ? ORDER BY history_id').all(id);

  return complaint;
}

// Submit a new complaint.
app.post('/api/complaints', complaintLimiter, checkCsrf, (req, res) => {
  const name = req.body.anonymous ? 'Anonymous' : cleanText(req.body.name, 80);
  const email = cleanText(req.body.email, 120).toLowerCase();
  const category = cleanText(req.body.category, 40);
  const priority = cleanText(req.body.priority, 10);
  const description = cleanText(req.body.description, 1000);

  // Check complaint details.
  if ((!req.body.anonymous && !name) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !CATEGORIES.includes(category) || !PRIORITIES.includes(priority) || description.length < 10) {
    return res.status(400).json({ error: 'Please enter valid details. Description must be at least 10 characters.' });
  }

  // Save complaint in database.
  const id = makeComplaintId();
  const now = new Date().toISOString();

  db.prepare(`INSERT INTO complaints (id, name, email, category, priority, description, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?)`).run(id, name, email, category, priority, description, now);

  // Save complaint history.
  db.prepare(`INSERT INTO complaint_history (complaint_id, status, note, created_at)
    VALUES (?, 'Pending', 'Complaint submitted', ?)`).run(id, now);

  res.status(201).json({ id });
});

// Track complaint using its ID.
app.get('/api/complaints/:id', (req, res) => {
  const complaint = getComplaint(cleanText(req.params.id, 40).toUpperCase());

  if (!complaint) {
    return res.status(404).json({ error: 'No complaint found with this ID.' });
  }

  // Do not show email in tracking details.
  res.json({ ...complaint, email: undefined });
});

// Admin login.
app.post('/api/admin/login', loginLimiter, checkCsrf, async (req, res) => {
  const password = cleanText(req.body.password, 200);

  // Check entered password.
  if (!await bcrypt.compare(password, adminPasswordHash)) {
    return res.status(401).json({ error: 'Incorrect password.' });
  }

  // Start a new admin session.
  req.session.regenerate((error) => {
    if (error) return res.status(500).json({ error: 'Could not start admin session.' });

    req.session.isAdmin = true;
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');

    res.json({ success: true, token: req.session.csrfToken });
  });
});

// Admin logout.
app.post('/api/admin/logout', checkCsrf, requireAdmin, (req, res) => {
  req.session.destroy(() => res.json({ success: true }));
});

// Check admin login status.
app.get('/api/admin/check', (req, res) => res.json({ loggedIn: Boolean(req.session.isAdmin) }));

// Get all complaints for admin dashboard.
app.get('/api/admin/complaints', requireAdmin, (req, res) => {
  const rows = db.prepare('SELECT * FROM complaints ORDER BY created_at DESC').all();

  res.json(rows.map(row => getComplaint(row.id)));
});

// Update complaint status.
app.put('/api/admin/complaints/:id', checkCsrf, requireAdmin, (req, res) => {
  const id = cleanText(req.params.id, 40).toUpperCase();

  const complaint = db.prepare('SELECT id, status FROM complaints WHERE id = ?').get(id);

  if (!complaint) {
    return res.status(404).json({ error: 'Complaint not found.' });
  }

  const status = cleanText(req.body.status, 20);
  const note = cleanText(req.body.note, 500) || ('Status changed to ' + status);

  // Check selected status.
  if (!STATUSES.includes(status)) {
    return res.status(400).json({ error: 'Choose a valid status.' });
  }

  // Save new status and history.
  const now = new Date().toISOString();

  db.prepare('UPDATE complaints SET status = ? WHERE id = ?').run(status, id);

  db.prepare('INSERT INTO complaint_history (complaint_id, status, note, created_at) VALUES (?, ?, ?, ?)').run(id, status, note, now);

  res.json(getComplaint(id));
});

// Delete a complaint.
app.delete('/api/admin/complaints/:id', checkCsrf, requireAdmin, (req, res) => {
  const id = cleanText(req.params.id, 40).toUpperCase();

  db.prepare('DELETE FROM complaint_history WHERE complaint_id = ?').run(id);

  const result = db.prepare('DELETE FROM complaints WHERE id = ?').run(id);

  if (!result.changes) {
    return res.status(404).json({ error: 'Complaint not found.' });
  }

  res.json({ success: true });
});

// Download complaints as CSV file.
app.get('/api/admin/export.csv', requireAdmin, (req, res) => {
  const rows = db.prepare('SELECT id, name, email, category, priority, status, created_at, description FROM complaints ORDER BY created_at DESC').all();

  // Format data for CSV file.
  const quote = value => '"' + String(value ?? '').replace(/"/g, '""') + '"';

  const csv = [['ID','Name','Email','Category','Priority','Status','Date','Description'],
    ...rows.map(c => [c.id,c.name,c.email,c.category,c.priority,c.status,c.created_at,c.description])]
    .map(row => row.map(quote).join(',')).join('\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="complaints.csv"');

  res.send('\uFEFF' + csv);
});

// Show website files from public folder.
app.use(express.static('public'));

// Handle server errors.
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

// Start the website.
app.listen(PORT, () => console.log(`Complaint website running on port ${PORT}`));
