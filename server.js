
// SERVER: Manages complaints, database and admin login.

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

// SERVER SETTINGS.
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;

// EMAIL SETTINGS: Resend API.
const RESEND_API_KEY = process.env.RESEND_API_KEY;

// Send email using Resend.
async function sendComplaintEmail(email, subject, message) {
  if (!RESEND_API_KEY) {
    console.error('RESEND_API_KEY is missing.');
    return;
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',

      headers: {
        'Authorization': `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },

      body: JSON.stringify({
        from: 'Complaint Management <onboarding@resend.dev>',
        to: [email],
        subject: subject,
        text: message
      })
    });

    const responseText = await response.text();

    let result = {};

    try {
      result = responseText ? JSON.parse(responseText) : {};
    } catch {
      result = { message: responseText };
    }

    if (!response.ok) {
      console.error('Resend email error:', result);
      return;
    }

    console.log('Email sent successfully:', result.id);

  } catch (error) {
    console.error('Email sending failed:', error.message);
  }
}

// CHECK ADMIN PASSWORD AND SESSION SECRET.
if (
  !ADMIN_PASSWORD ||
  ADMIN_PASSWORD.length < 14 ||
  !SESSION_SECRET ||
  SESSION_SECRET.length < 32
) {
  console.error(
    'Set ADMIN_PASSWORD (14+ characters) and SESSION_SECRET (32+ characters) in .env.'
  );

  process.exit(1);
}

// CREATE SECURE ADMIN PASSWORD HASH.
const adminPasswordHash = bcrypt.hashSync(ADMIN_PASSWORD, 12);

// AVAILABLE COMPLAINT OPTIONS.
const CATEGORIES = [
  'Hostel',
  'Library',
  'Canteen',
  'Academics',
  'Transport',
  'IT / Wi-Fi',
  'Other'
];

const PRIORITIES = ['Low', 'Medium', 'High'];

const STATUSES = [
  'Pending',
  'In-Progress',
  'Resolved',
  'Rejected'
];

// BASIC SECURITY SETTINGS.
app.use(helmet());

// READ DATA SENT FROM FORMS.
app.use(express.json({ limit: '20kb' }));
app.use(express.urlencoded({ extended: false, limit: '20kb' }));

app.set('trust proxy', 1);

// CREATE FOLDER FOR DATABASE AND SESSIONS.
const sessionFolder = path.dirname(
  process.env.DATABASE_FILE || './data/complaints.db'
);

fs.mkdirSync(sessionFolder, { recursive: true });

// MANAGE ADMIN LOGIN SESSIONS.
app.use(session({
  name: 'complaint_admin_session',

  secret: SESSION_SECRET,

  store: new SQLiteStore({
    db: 'sessions.sqlite',
    dir: sessionFolder
  }),

  resave: false,
  saveUninitialized: false,

  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: 30 * 60 * 1000
  }
}));

// CREATE A SECURITY TOKEN.
app.get('/api/csrf', (req, res) => {
  req.session.csrfToken = crypto.randomBytes(32).toString('hex');

  res.json({
    token: req.session.csrfToken
  });
});

// CHECK THE SECURITY TOKEN.
function checkCsrf(req, res, next) {
  const token = req.get('x-csrf-token');

  if (
    !token ||
    !req.session.csrfToken ||
    token !== req.session.csrfToken
  ) {
    return res.status(403).json({
      error: 'Security check failed. Refresh the page and try again.'
    });
  }

  next();
}

// CHECK IF ADMIN IS LOGGED IN.
function requireAdmin(req, res, next) {
  if (!req.session.isAdmin) {
    return res.status(401).json({
      error: 'Please log in as admin.'
    });
  }

  next();
}

// LIMIT ADMIN LOGIN ATTEMPTS.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,

  message: {
    error: 'Too many login attempts. Try again after 15 minutes.'
  }
});

// LIMIT COMPLAINT SUBMISSIONS.
const complaintLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,

  message: {
    error: 'Too many complaints submitted. Please try again later.'
  }
});

// CLEAN AND LIMIT TEXT ENTERED BY USERS.
function cleanText(value, maxLength) {
  return typeof value === 'string'
    ? value.trim().slice(0, maxLength)
    : '';
}

// CREATE A UNIQUE COMPLAINT ID.
function makeComplaintId() {
  return 'CMP-' +
    Date.now().toString().slice(-8) +
    '-' +
    crypto.randomBytes(2).toString('hex').toUpperCase();
}

// GET COMPLAINT DETAILS AND HISTORY.
function getComplaint(id) {
  const complaint = db
    .prepare('SELECT * FROM complaints WHERE id = ?')
    .get(id);

  if (!complaint) {
    return null;
  }

  complaint.history = db
    .prepare(`
      SELECT status, note, created_at AS date
      FROM complaint_history
      WHERE complaint_id = ?
      ORDER BY history_id
    `)
    .all(id);

  return complaint;
}

// PUBLIC: SUBMIT A NEW COMPLAINT.
app.post(
  '/api/complaints',
  complaintLimiter,
  checkCsrf,
  async (req, res) => {

    const name = req.body.anonymous
      ? 'Anonymous'
      : cleanText(req.body.name, 80);

    const email = cleanText(req.body.email, 120).toLowerCase();
    const category = cleanText(req.body.category, 40);
    const priority = cleanText(req.body.priority, 10);
    const description = cleanText(req.body.description, 1000);

    // CHECK COMPLAINT DETAILS.
    if (
      (!req.body.anonymous && !name) ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !CATEGORIES.includes(category) ||
      !PRIORITIES.includes(priority) ||
      description.length < 10
    ) {
      return res.status(400).json({
        error: 'Please enter valid details. Description must be at least 10 characters.'
      });
    }

    // SAVE COMPLAINT IN DATABASE.
    const id = makeComplaintId();
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO complaints
      (id, name, email, category, priority, description, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?)
    `).run(
      id,
      name,
      email,
      category,
      priority,
      description,
      now
    );

    // SAVE COMPLAINT HISTORY.
    db.prepare(`
      INSERT INTO complaint_history
      (complaint_id, status, note, created_at)
      VALUES (?, 'Pending', 'Complaint submitted', ?)
    `).run(id, now);

    // SEND CONFIRMATION EMAIL.
    await sendComplaintEmail(
      email,
      'Complaint Submitted Successfully',
      `Hello ${name},

Your complaint has been submitted successfully.

Complaint ID: ${id}
Category: ${category}
Priority: ${priority}
Status: Pending

Please save your Complaint ID to track your complaint.

Thank you.`
    );

    // RETURN COMPLAINT ID.
    res.status(201).json({
      id: id
    });
  }
);

// PUBLIC: TRACK COMPLAINT USING ITS ID.
app.get('/api/complaints/:id', (req, res) => {
  const complaint = getComplaint(
    cleanText(req.params.id, 40).toUpperCase()
  );

  if (!complaint) {
    return res.status(404).json({
      error: 'No complaint found with this ID.'
    });
  }

  // DO NOT SHOW EMAIL IN TRACKING DETAILS.
  res.json({
    ...complaint,
    email: undefined
  });
});

// ADMIN: LOGIN.
app.post(
  '/api/admin/login',
  loginLimiter,
  checkCsrf,
  async (req, res) => {

    const password = cleanText(req.body.password, 200);

    // CHECK ENTERED PASSWORD.
    if (!await bcrypt.compare(password, adminPasswordHash)) {
      return res.status(401).json({
        error: 'Incorrect password.'
      });
    }

    // START A NEW ADMIN SESSION.
    req.session.regenerate((error) => {
      if (error) {
        return res.status(500).json({
          error: 'Could not start admin session.'
        });
      }

      req.session.isAdmin = true;

      req.session.csrfToken = crypto.randomBytes(32).toString('hex');

      res.json({
        success: true,
        token: req.session.csrfToken
      });
    });
  }
);

// ADMIN: LOGOUT.
app.post(
  '/api/admin/logout',
  checkCsrf,
  requireAdmin,
  (req, res) => {

    req.session.destroy((error) => {
      if (error) {
        return res.status(500).json({
          error: 'Could not log out.'
        });
      }

      res.json({
        success: true
      });
    });
  }
);

// CHECK ADMIN LOGIN STATUS.
app.get('/api/admin/check', (req, res) => {
  res.json({
    loggedIn: Boolean(req.session.isAdmin)
  });
});

// ADMIN: GET ALL COMPLAINTS.
app.get('/api/admin/complaints', requireAdmin, (req, res) => {
  const rows = db
    .prepare('SELECT * FROM complaints ORDER BY created_at DESC')
    .all();

  res.json(
    rows.map(row => getComplaint(row.id))
  );
});

// ADMIN: UPDATE COMPLAINT STATUS.
app.put(
  '/api/admin/complaints/:id',
  checkCsrf,
  requireAdmin,
  async (req, res) => {

    const id = cleanText(req.params.id, 40).toUpperCase();

    // GET COMPLAINT DETAILS, INCLUDING EMAIL.
    const complaint = db
      .prepare(`
        SELECT id, name, email, status
        FROM complaints
        WHERE id = ?
      `)
      .get(id);

    if (!complaint) {
      return res.status(404).json({
        error: 'Complaint not found.'
      });
    }

    const status = cleanText(req.body.status, 20);

    const note = cleanText(req.body.note, 500) ||
      ('Status changed to ' + status);

    // CHECK SELECTED STATUS.
    if (!STATUSES.includes(status)) {
      return res.status(400).json({
        error: 'Choose a valid status.'
      });
    }

    const now = new Date().toISOString();

    // UPDATE COMPLAINT STATUS.
    db.prepare(
      'UPDATE complaints SET status = ? WHERE id = ?'
    ).run(status, id);

    // SAVE STATUS HISTORY.
    db.prepare(`
      INSERT INTO complaint_history
      (complaint_id, status, note, created_at)
      VALUES (?, ?, ?, ?)
    `).run(id, status, note, now);

    // SEND STATUS UPDATE EMAIL.
    await sendComplaintEmail(
      complaint.email,
      'Complaint Status Updated',
      `Hello ${complaint.name},

Your complaint status has been updated.

Complaint ID: ${id}
Previous Status: ${complaint.status}
New Status: ${status}

Admin Update:
${note}

Thank you.`
    );

    res.json(getComplaint(id));
  }
);

// ADMIN: DELETE COMPLAINT.
app.delete(
  '/api/admin/complaints/:id',
  checkCsrf,
  requireAdmin,
  (req, res) => {

    const id = cleanText(req.params.id, 40).toUpperCase();

    // DELETE COMPLAINT HISTORY FIRST.
    db.prepare(
      'DELETE FROM complaint_history WHERE complaint_id = ?'
    ).run(id);

    // DELETE COMPLAINT.
    const result = db.prepare(
      'DELETE FROM complaints WHERE id = ?'
    ).run(id);

    if (!result.changes) {
      return res.status(404).json({
        error: 'Complaint not found.'
      });
    }

    res.json({
      success: true
    });
  }
);

// ADMIN: DOWNLOAD COMPLAINTS AS CSV.
app.get('/api/admin/export.csv', requireAdmin, (req, res) => {

  const rows = db.prepare(`
    SELECT id, name, email, category, priority, status, created_at, description
    FROM complaints
    ORDER BY created_at DESC
  `).all();

  // FORMAT DATA FOR CSV FILE.
  const quote = value =>
    '"' + String(value ?? '').replace(/"/g, '""') + '"';

  const csv = [
    [
      'ID',
      'Name',
      'Email',
      'Category',
      'Priority',
      'Status',
      'Date',
      'Description'
    ],

    ...rows.map(c => [
      c.id,
      c.name,
      c.email,
      c.category,
      c.priority,
      c.status,
      c.created_at,
      c.description
    ])
  ]
    .map(row => row.map(quote).join(','))
    .join('\n');

  res.setHeader(
    'Content-Type',
    'text/csv; charset=utf-8'
  );

  res.setHeader(
    'Content-Disposition',
    'attachment; filename="complaints.csv"'
  );

  res.send('\uFEFF' + csv);
});

// SHOW WEBSITE FILES FROM PUBLIC FOLDER.
app.use(express.static(path.join(__dirname, 'public')));

// HANDLE SERVER ERRORS.
app.use((err, req, res, next) => {
  console.error('Server error:', err);

  if (res.headersSent) {
    return next(err);
  }

  res.status(500).json({
    error: 'Something went wrong. Please try again.'
  });
});

// START THE WEBSITE.
app.listen(PORT, () => {
  console.log(`Complaint website running on port ${PORT}`);
});
