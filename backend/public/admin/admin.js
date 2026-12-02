(function () {
  'use strict';
  const TOKEN_KEY = 'tvstream.adminToken';
  const $ = (id) => document.getElementById(id);

  const getToken = () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } };
  const setToken = (t) => { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch {} };

  async function api(method, path, body, extraHeaders) {
    const headers = { Authorization: 'Bearer ' + getToken(), ...(extraHeaders || {}) };
    let payload = body;
    if (body !== undefined && !(body instanceof Blob)) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(path, { method, headers, body: payload });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { setToken(null); render(); }
    if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
    return data;
  }

  function msg(el, text, isError) { el.textContent = text; el.classList.toggle('error', !!isError); }
  const fmtSize = (b) => (b == null ? '' : b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : (b / 1e6).toFixed(0) + ' MB');
  const fmtDate = (s) => (s ? new Date(s * 1000).toLocaleString() : 'never');
  function cell(text) { const td = document.createElement('td'); td.textContent = text; return td; }

  // ---------- library ----------
  async function loadTitles() {
    const { titles } = await api('GET', '/api/titles');
    const tbody = $('titles');
    tbody.innerHTML = '';
    if (!titles.length) { const tr = document.createElement('tr'); tr.appendChild(cell('Nothing uploaded yet.')); tbody.appendChild(tr); }
    for (const t of titles) {
      const tr = document.createElement('tr');
      tr.append(cell(t.title), cell(t.year || ''), cell(fmtSize(t.size_bytes)), cell(t.status));
      const td = document.createElement('td');
      const del = document.createElement('button');
      del.className = 'danger';
      del.textContent = 'Delete';
      del.onclick = async () => {
        if (!confirm('Delete "' + t.title + '" and its file?')) return;
        await api('DELETE', '/api/admin/titles/' + t.id);
        loadTitles();
      };
      td.appendChild(del);
      tr.appendChild(td);
      tbody.appendChild(tr);
    }
  }

  // ---------- devices ----------
  async function loadDevices() {
    const { devices } = await api('GET', '/api/admin/devices');
    const tbody = $('devices');
    tbody.innerHTML = '';
    if (!devices.length) { const tr = document.createElement('tr'); tr.appendChild(cell('No TVs paired yet.')); tbody.appendChild(tr); }
    for (const d of devices) {
      const tr = document.createElement('tr');
      tr.append(cell(d.name), cell(fmtDate(d.created_at)), cell(fmtDate(d.last_seen_at)));
      const td = document.createElement('td');
      const rm = document.createElement('button');
      rm.className = 'danger';
      rm.textContent = 'Revoke';
      rm.onclick = async () => {
        if (!confirm('Unpair "' + d.name + '"?')) return;
        await api('DELETE', '/api/admin/devices/' + d.id);
        loadDevices();
      };
      td.appendChild(rm);
      tr.appendChild(td);
      tbody.appendChild(tr);
    }
  }

  // ---------- pairing ----------
  $('pair-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('POST', '/api/admin/pair/confirm', { code: $('pair-code').value });
      msg($('pair-msg'), 'Paired. The TV will open your library in a few seconds.');
      $('pair-code').value = '';
      setTimeout(loadDevices, 4000);
    } catch (err) { msg($('pair-msg'), err.message, true); }
  });

  // ---------- upload (multipart, one part at a time, with retries) ----------
  $('upload-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const file = $('file').files[0];
    if (!file) return;
    const btn = $('upload-btn'), bar = $('upload-progress'), out = $('upload-msg');
    btn.disabled = true; bar.hidden = false; bar.value = 0;
    try {
      const created = await api('POST', '/api/admin/uploads', {
        filename: file.name,
        content_type: file.type || guessType(file.name),
        size_bytes: file.size,
        title: $('title').value || undefined,
        year: $('year').value ? Number($('year').value) : undefined,
      });
      const parts = [];
      for (let n = 1; n <= created.part_count; n++) {
        const blob = file.slice((n - 1) * created.part_size, n * created.part_size);
        parts.push(await withRetry(() => api('PUT', `/api/admin/uploads/${created.title_id}/parts/${n}`, blob)));
        bar.value = Math.round((n / created.part_count) * 100);
        msg(out, `Uploading… ${bar.value}% (${fmtSize(Math.min(file.size, n * created.part_size))} of ${fmtSize(file.size)})`);
      }
      await api('POST', `/api/admin/uploads/${created.title_id}/complete`, { parts });
      const poster = $('poster').files[0];
      if (poster) await api('PUT', `/api/admin/titles/${created.title_id}/poster`, poster, { 'Content-Type': poster.type });
      msg(out, 'Done. It is now in the TV library.');
      e.target.reset();
      loadTitles().catch((e2) => showLoadError('titles', e2));
    } catch (err) {
      msg(out, 'Upload failed: ' + err.message, true);
      loadTitles().catch((e2) => showLoadError('titles', e2));
    } finally {
      btn.disabled = false;
    }
  });

  function guessType(name) {
    const ext = name.split('.').pop().toLowerCase();
    return { mp4: 'video/mp4', m4v: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm', mov: 'video/quicktime' }[ext] || 'video/mp4';
  }

  async function withRetry(fn, tries = 3) {
    for (let i = 1; ; i++) {
      try { return await fn(); } catch (err) {
        if (i >= tries) throw err;
        await new Promise((r) => setTimeout(r, 2000 * i));
      }
    }
  }

  function showLoadError(id, err) {
    const tbody = $(id);
    tbody.innerHTML = '';
    const tr = document.createElement('tr');
    const td = cell('Could not load: ' + err.message);
    td.colSpan = 5;
    td.className = 'msg error';
    tr.appendChild(td);
    tbody.appendChild(tr);
  }

  // Tells you what is still missing in the Cloudflare setup.
  async function checkSetup() {
    const s = await api('GET', '/api/admin/status');
    const problems = [];
    if (!s.database_ready) problems.push('The database has no tables yet. Run: npm run db:migrate:remote');
    if (s.missing_secrets.length) problems.push('Videos cannot play until these secrets are set (npx wrangler secret put NAME): ' + s.missing_secrets.join(', '));
    const box = $('setup-warning');
    box.hidden = !problems.length;
    box.innerHTML = '<h2>Setup not finished</h2>';
    const ul = document.createElement('ul');
    problems.forEach((p) => { const li = document.createElement('li'); li.textContent = p; ul.appendChild(li); });
    box.appendChild(ul);
  }

  // ---------- auth ----------
  $('login-form').addEventListener('submit', (e) => {
    e.preventDefault();
    setToken($('token').value.trim());
    render();
  });
  $('logout').addEventListener('click', () => { setToken(null); render(); });

  function render() {
    const signedIn = !!getToken();
    $('login').hidden = signedIn;
    $('app').hidden = !signedIn;
    if (signedIn) {
      checkSetup().catch(() => {});
      loadTitles().catch((err) => showLoadError('titles', err));
      loadDevices().catch((err) => showLoadError('devices', err));
    }
  }
  render();
})();
