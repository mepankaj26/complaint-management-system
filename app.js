// WEBSITE JAVASCRIPT: this file talks to the server. It does NOT contain the admin password.
const app = document.getElementById('app');
const hero = document.getElementById('hero');
const messageBox = document.getElementById('message');

const categories = ['Hostel', 'Library', 'Canteen', 'Academics', 'Transport', 'IT / Wi-Fi', 'Other'];
const priorities = ['Low', 'Medium', 'High'];
const statuses = ['Pending', 'In-Progress', 'Resolved', 'Rejected'];
let currentPage = 'submit';
let csrfToken = '';
let adminComplaints = [];

// Ask the server for a security token before sending forms.
async function loadSecurityToken() {
  const response = await fetch('/api/csrf');
  const data = await response.json();
  csrfToken = data.token;
}


async function api(url, options = {}) {
  const settings = {
    ...options,
    headers: { ...(options.headers || {}) }
  };

  if (settings.body) {
    settings.headers['Content-Type'] = 'application/json';
  }

  if (['POST', 'PUT', 'DELETE'].includes(settings.method)) {
    settings.headers['x-csrf-token'] = csrfToken;
  }

  const response = await fetch(url, settings);

  // Read server response safely.
  const responseText = await response.text();

  let data = {};

  if (responseText.trim()) {
    try {
      data = JSON.parse(responseText);
    } catch {
      throw new Error(
        'Server returned invalid response. Status: ' + response.status
      );
    }
  }

  if (!response.ok) {
    throw new Error(
      data.error || 'Request failed. Status: ' + response.status
    );
  }

  if (!responseText.trim()) {
    throw new Error(
      'Server returned an empty response. Status: ' + response.status
    );
  }

  return data;
}


function showMessage(message) {
  messageBox.textContent = message;
  messageBox.classList.add('show');
  setTimeout(() => messageBox.classList.remove('show'), 3000);
}

function safe(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function changePage(page) {
  currentPage = page;
  document.querySelectorAll('nav button').forEach(button => {
    button.classList.toggle('active', button.dataset.page === page);
  });
  hero.style.display = page === 'submit' ? 'block' : 'none';
  if (page === 'submit') showSubmitPage();
  if (page === 'track') showTrackPage();
  if (page === 'admin') showAdminPage();
}

function showSubmitPage() {
  app.innerHTML = `
    <section class="card">
      <h2>Submit a complaint</h2>
      <form id="complaintForm">
        <div class="grid">
          <div><label for="name">Full name</label><input id="name" maxlength="80" required></div>
          <div><label for="email">Email address</label><input id="email" type="email" maxlength="120" required></div>
          <div><label for="category">Category</label><select id="category">${categories.map(item => `<option>${item}</option>`).join('')}</select></div>
          <div><label for="priority">Priority</label><select id="priority">${priorities.map(item => `<option>${item}</option>`).join('')}</select></div>
        </div>
        <label for="description">Describe the problem</label>
        <textarea id="description" minlength="10" maxlength="1000" required placeholder="What happened, where and when?"></textarea>
        <label class="check-row"><input id="anonymous" type="checkbox"> Submit anonymously (your name will be hidden)</label>
        <p id="formError" class="error"></p>
        <button class="button">Submit complaint</button>
      </form>
      <div id="newComplaint"></div>
    </section>`;

  document.getElementById('complaintForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const details = {
      name: document.getElementById('name').value,
      email: document.getElementById('email').value,
      category: document.getElementById('category').value,
      priority: document.getElementById('priority').value,
      description: document.getElementById('description').value,
      anonymous: document.getElementById('anonymous').checked
    };
    try {
      const result = await api('/api/complaints', { method: 'POST', body: JSON.stringify(details) });
      document.getElementById('newComplaint').innerHTML = `<p class="muted">Complaint submitted. Save this ID to track it: <strong>${safe(result.id)}</strong></p>`;
      form.reset();
      showMessage('Complaint submitted successfully.');
    } catch (error) {
      document.getElementById('formError').textContent = error.message;
    }
  });
}

function complaintCard(complaint, isAdmin = false) {
  const history = (complaint.history || []).map(item => `
    <div class="history-item"><strong>${safe(item.status)}</strong> <span class="muted">${new Date(item.date).toLocaleString()}</span><div>${safe(item.note)}</div></div>
  `).join('');
  let adminControls = '';
  if (isAdmin) {
    adminControls = `
      <div class="admin-actions">
        <div><label for="status-${safe(complaint.id)}">Update status</label>
          <select id="status-${safe(complaint.id)}">${statuses.map(status => `<option ${status === complaint.status ? 'selected' : ''}>${status}</option>`).join('')}</select>
        </div>
        <div><label for="note-${safe(complaint.id)}">Admin response (optional)</label><input id="note-${safe(complaint.id)}" maxlength="500" placeholder="Write a short update"></div>
        <button class="button" data-update="${safe(complaint.id)}">Save update</button>
        <button class="button secondary" data-delete="${safe(complaint.id)}">Delete</button>
      </div>`;
  }
  return `
    <article class="complaint">
      <strong>${safe(complaint.id)}</strong> <span class="pill">${safe(complaint.status)}</span>
      <p class="muted">${safe(complaint.category)} · ${safe(complaint.priority)} priority · ${new Date(complaint.created_at).toLocaleDateString()} · ${safe(complaint.name)}</p>
      <p>${safe(complaint.description)}</p>
      <div class="history">${history}</div>
      ${adminControls}
    </article>`;
}

function showTrackPage() {
  app.innerHTML = `
    <section class="card">
      <h2>Track your complaint</h2>
      <form id="trackForm">
        <label for="complaintId">Complaint ID</label>
        <input id="complaintId" placeholder="Example: CMP-12345678-AB12" required>
        <button class="button">Check status</button>
      </form>
      <div id="trackResult"></div>
    </section>`;
  document.getElementById('trackForm').addEventListener('submit', async event => {
    event.preventDefault();
    const id = document.getElementById('complaintId').value.trim();
    const result = document.getElementById('trackResult');
    try {
      const complaint = await api('/api/complaints/' + encodeURIComponent(id));
      result.innerHTML = complaintCard(complaint);
    } catch (error) {
      result.textContent = error.message;
    }
  });
}

async function showAdminPage() {
  try {
    const loginState = await api('/api/admin/check');
    if (!loginState.loggedIn) showAdminLogin();
    else await loadAdminDashboard();
  } catch (error) {
    app.textContent = error.message;
  }
}

function showAdminLogin() {
  app.innerHTML = `
    <section class="card">
      <h2>Admin login</h2>
      <form id="loginForm">
        <label for="adminPassword">Password</label>
        <input id="adminPassword" type="password" autocomplete="current-password" required>
        <p id="loginError" class="error"></p>
        <button class="button">Log in</button>
      </form>
    </section>`;
  document.getElementById('loginForm').addEventListener('submit', async event => {
    event.preventDefault();
    try {
      const result = await api('/api/admin/login', {
        method: 'POST', body: JSON.stringify({ password: document.getElementById('adminPassword').value })
      });
      csrfToken = result.token;
      await loadAdminDashboard();
    } catch (error) {
      document.getElementById('loginError').textContent = error.message;
    }
  });
}

async function loadAdminDashboard() {
  try {
    adminComplaints = await api('/api/admin/complaints');
    const total = adminComplaints.length;
    const pending = adminComplaints.filter(item => item.status === 'Pending').length;
    const working = adminComplaints.filter(item => item.status === 'In-Progress').length;
    const resolved = adminComplaints.filter(item => item.status === 'Resolved').length;
    app.innerHTML = `
      <section class="stats">
        <div class="stat"><strong>${total}</strong>Total</div>
        <div class="stat"><strong>${pending}</strong>Pending</div>
        <div class="stat"><strong>${working}</strong>In progress</div>
        <div class="stat"><strong>${resolved}</strong>Resolved</div>
      </section>
      <section class="card">
        <h2>All complaints</h2>
        <div class="filters">
          <div><label for="search">Search complaints</label><input id="search" placeholder="Search ID, name or description"></div>
          <div><label for="filterStatus">Filter by status</label><select id="filterStatus"><option>All</option>${statuses.map(status => `<option>${status}</option>`).join('')}</select></div>
        </div>
        <div id="complaintList"></div>
        <button class="button secondary" id="exportCsv">Download CSV</button>
        <button class="button secondary" id="logout">Log out</button>
      </section>`;
    drawAdminList();
    document.getElementById('search').addEventListener('input', drawAdminList);
    document.getElementById('filterStatus').addEventListener('change', drawAdminList);
    document.getElementById('exportCsv').addEventListener('click', () => { window.location.href = '/api/admin/export.csv'; });
    document.getElementById('logout').addEventListener('click', logoutAdmin);
  } catch (error) {
    showAdminLogin();
    showMessage(error.message);
  }
}

function drawAdminList() {
  const search = document.getElementById('search').value.toLowerCase();
  const filter = document.getElementById('filterStatus').value;
  const matches = adminComplaints.filter(item => {
    const text = `${item.id} ${item.name} ${item.description} ${item.category}`.toLowerCase();
    return text.includes(search) && (filter === 'All' || item.status === filter);
  });
  document.getElementById('complaintList').innerHTML = matches.length
    ? matches.map(item => complaintCard(item, true)).join('')
    : '<p class="muted">No complaints found.</p>';
}

async function logoutAdmin() {
  try {
    await api('/api/admin/logout', { method: 'POST', body: JSON.stringify({}) });
    await loadSecurityToken();
    showAdminLogin();
  } catch (error) { showMessage(error.message); }
}

// Admin buttons are handled here because complaint cards are created dynamically.
document.addEventListener('click', async event => {
  const updateId = event.target.dataset.update;
  const deleteId = event.target.dataset.delete;
  if (updateId) {
    try {
      await api('/api/admin/complaints/' + encodeURIComponent(updateId), {
        method: 'PUT',
        body: JSON.stringify({
          status: document.getElementById('status-' + updateId).value,
          note: document.getElementById('note-' + updateId).value
        })
      });
      showMessage('Complaint updated.');
      await loadAdminDashboard();
    } catch (error) { showMessage(error.message); }
  }
  if (deleteId && confirm('Are you sure you want to delete this complaint?')) {
    try {
      await api('/api/admin/complaints/' + encodeURIComponent(deleteId), { method: 'DELETE' });
      showMessage('Complaint deleted.');
      await loadAdminDashboard();
    } catch (error) { showMessage(error.message); }
  }
});

document.querySelectorAll('nav button').forEach(button => {
  button.addEventListener('click', () => changePage(button.dataset.page));
});

loadSecurityToken().then(() => changePage('submit')).catch(() => {
  app.textContent = 'Could not connect to the server. Please refresh the page.';
});
