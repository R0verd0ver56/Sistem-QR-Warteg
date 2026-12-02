(async () => {
  const $ = (id) => document.getElementById(id);
  await App.loadConfig();
  document.title = `Staff · ${App.config.restaurantName}`;
  $('title').textContent = App.config.restaurantName;
  $('login-name').textContent = App.config.restaurantName;

  // ---------------- Login ----------------
  async function checkLogin() {
    try {
      await App.api('/api/admin/me');
      $('login').classList.add('hidden');
      $('app').classList.remove('hidden');
      startDashboard();
    } catch {
      $('login').classList.remove('hidden');
      $('app').classList.add('hidden');
    }
  }

  $('login-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await App.api('/api/admin/login', { method: 'POST', body: { password: $('password').value } });
      $('password').value = '';
      enableSound(); // the login click counts as user interaction, so audio is allowed
      checkLogin();
    } catch (err) {
      $('login-error').textContent = err.message;
      $('login-error').classList.remove('hidden');
    }
  };

  $('logout').onclick = async () => {
    await App.api('/api/admin/logout', { method: 'POST' });
    location.reload();
  };

  // Any 401 while working means the session expired.
  async function call(url, options) {
    try {
      return await App.api(url, options);
    } catch (e) {
      if (e.status === 401) location.reload();
      throw e;
    }
  }

  // ---------------- Tabs ----------------
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      ['orders', 'menu', 'tables'].forEach((t) => $(`tab-${t}`).classList.toggle('hidden', t !== btn.dataset.tab));
      if (btn.dataset.tab === 'menu') loadMenu();
      if (btn.dataset.tab === 'tables') loadTables();
    };
  });

  // ---------------- Sound ----------------
  let audioCtx = null;
  function enableSound() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      audioCtx.resume();
      $('sound-btn').textContent = '🔔 Sound on';
    } catch { /* no audio support */ }
  }
  $('sound-btn').onclick = () => {
    if (audioCtx && audioCtx.state === 'running') {
      audioCtx.suspend();
      $('sound-btn').textContent = '🔇 Sound off';
    } else {
      enableSound();
      ding();
    }
  };
  function ding() {
    if (!audioCtx || audioCtx.state !== 'running') return;
    [880, 1320].forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.frequency.value = freq;
      osc.connect(gain).connect(audioCtx.destination);
      const t = audioCtx.currentTime + i * 0.18;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      osc.start(t);
      osc.stop(t + 0.4);
    });
  }

  // ---------------- Orders board ----------------
  let orders = new Map();
  const NEXT = {
    new: [['preparing', 'Start cooking', 'primary'], ['cancelled', 'Cancel', 'danger']],
    preparing: [['ready', 'Mark ready', 'primary']],
    ready: [['served', 'Served ✓', 'primary']],
  };

  function since(created) {
    const mins = Math.floor((Date.now() - new Date(created.replace(' ', 'T') + 'Z')) / 60000);
    return mins < 1 ? 'just now' : `${mins} min ago`;
  }

  function ticketHtml(o) {
    return `<div class="ticket s-${o.status}" id="ticket-${o.id}">
      <div class="ticket-head">
        <span class="ticket-table">${App.esc(o.table_name)}</span>
        <span class="ticket-time" data-created="${o.created_at}">${since(o.created_at)}</span>
      </div>
      <div class="muted" style="font-size:.8rem">#${App.esc(o.public_id.slice(0, 6).toUpperCase())} · ${App.money(o.total)}</div>
      <ul>${o.items.map((i) => `<li><b>${i.qty}×</b>${App.esc(i.name)}
        ${i.note ? `<div class="line-note" style="margin-left:2rem">“${App.esc(i.note)}”</div>` : ''}</li>`).join('')}</ul>
      ${o.note ? `<div class="order-note">📝 ${App.esc(o.note)}</div>` : ''}
      <div class="ticket-actions">${(NEXT[o.status] || []).map(([s, label, cls]) =>
        `<button class="btn small ${cls}" data-order="${o.id}" data-status="${s}">${label}</button>`).join('')}</div>
    </div>`;
  }

  function renderBoard(flashId) {
    for (const status of ['new', 'preparing', 'ready']) {
      const list = [...orders.values()].filter((o) => o.status === status);
      $(`col-${status}`).innerHTML = list.map(ticketHtml).join('') ||
        '<p class="muted" style="text-align:center;font-size:.9rem">Nothing here</p>';
      $(`count-${status}`).textContent = list.length || '';
    }
    if (flashId) $(`ticket-${flashId}`)?.classList.add('flash');
  }

  async function loadOrders() {
    const list = await call('/api/admin/orders');
    orders = new Map(list.map((o) => [o.id, o]));
    renderBoard();
    loadSummary();
  }

  async function loadSummary() {
    const s = await call('/api/admin/summary');
    $('stat-orders').textContent = s.orders;
    $('stat-revenue').textContent = App.money(s.revenue);
  }

  $('board').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-order]');
    if (!btn) return;
    if (btn.dataset.status === 'cancelled' && !confirm('Cancel this order?')) return;
    btn.disabled = true;
    try {
      await call(`/api/admin/orders/${btn.dataset.order}`, { method: 'PATCH', body: { status: btn.dataset.status } });
      // The live stream will update the board for every open dashboard.
    } catch (err) {
      App.toast(err.message);
      btn.disabled = false;
    }
  });

  function applyOrder(o, isNew) {
    if (['new', 'preparing', 'ready'].includes(o.status)) orders.set(o.id, o);
    else orders.delete(o.id);
    renderBoard(isNew ? o.id : null);
    loadSummary();
    if (!$('history').classList.contains('hidden')) loadHistory();
  }

  function connectStream() {
    const es = new EventSource('/api/admin/stream');
    es.onopen = () => {
      $('live-dot').classList.add('on');
      $('live-text').textContent = 'Live';
      loadOrders(); // resync anything missed while disconnected
    };
    es.onerror = () => {
      $('live-dot').classList.remove('on');
      $('live-text').textContent = 'Reconnecting…';
    };
    es.addEventListener('new-order', (e) => {
      const o = JSON.parse(e.data);
      applyOrder(o, true);
      ding();
      App.toast(`New order from ${o.table_name}`);
    });
    es.addEventListener('order-updated', (e) => applyOrder(JSON.parse(e.data), false));
  }

  // Today's history
  $('toggle-history').onclick = () => {
    const showing = $('history').classList.toggle('hidden') === false;
    $('board').classList.toggle('hidden', showing);
    $('toggle-history').textContent = showing ? 'Back to live board' : "Show today's history";
    if (showing) loadHistory();
  };

  async function loadHistory() {
    const list = await call('/api/admin/orders?scope=all');
    $('history').innerHTML = list.length ? `<table class="list">
      <thead><tr><th>Time</th><th>Table</th><th>Items</th><th>Total</th><th>Status</th></tr></thead>
      <tbody>${list.map((o) => `<tr>
        <td>${new Date(o.created_at.replace(' ', 'T') + 'Z').toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
        <td><b>${App.esc(o.table_name)}</b></td>
        <td>${o.items.map((i) => `${i.qty}× ${App.esc(i.name)}`).join(', ')}</td>
        <td>${App.money(o.total)}</td>
        <td>${App.esc(o.status)}</td></tr>`).join('')}</tbody></table>`
      : '<p class="muted">No orders yet today.</p>';
  }

  // ---------------- Menu management ----------------
  let menuData = { categories: [], items: [] };

  async function loadMenu() {
    menuData = await call('/api/admin/menu');
    $('menu-rows').innerHTML = menuData.categories.map((c) => {
      const items = menuData.items.filter((i) => i.category_id === c.id);
      return `<tr class="cat-row"><td colspan="3">${App.esc(c.name)}</td>
        <td><div class="actions">${items.length ? '' : `<button class="btn small danger" data-del-cat="${c.id}">Delete category</button>`}</div></td></tr>
        ${items.map((i) => `<tr>
          <td><b>${App.esc(i.name)}</b><div class="muted" style="font-size:.85rem">${App.esc(i.description)}</div></td>
          <td>${App.money(i.price)}</td>
          <td><label class="switch" style="margin:0"><input type="checkbox" data-avail="${i.id}" ${i.available ? 'checked' : ''}><span></span></label></td>
          <td><div class="actions">
            <button class="btn small" data-edit="${i.id}">Edit</button>
            <button class="btn small danger" data-del="${i.id}">Delete</button></div></td>
        </tr>`).join('')}`;
    }).join('');
  }

  $('menu-rows').addEventListener('change', async (e) => {
    const id = e.target.dataset.avail;
    if (!id) return;
    try {
      await call(`/api/admin/items/${id}/availability`, { method: 'PATCH', body: { available: e.target.checked } });
      App.toast(e.target.checked ? 'Back on the menu' : 'Marked sold out');
    } catch (err) {
      App.toast(err.message);
      e.target.checked = !e.target.checked;
    }
  });

  $('menu-rows').addEventListener('click', async (e) => {
    const t = e.target;
    if (t.dataset.edit) itemForm(menuData.items.find((i) => i.id === Number(t.dataset.edit)));
    if (t.dataset.del && confirm('Delete this item? Past orders keep their record.')) {
      await call(`/api/admin/items/${t.dataset.del}`, { method: 'DELETE' });
      loadMenu();
    }
    if (t.dataset.delCat && confirm('Delete this empty category?')) {
      try { await call(`/api/admin/categories/${t.dataset.delCat}`, { method: 'DELETE' }); loadMenu(); }
      catch (err) { App.toast(err.message); }
    }
  });

  $('add-item').onclick = () => {
    if (!menuData.categories.length) return App.toast('Add a category first');
    itemForm(null);
  };

  $('add-category').onclick = () => modal({
    title: 'New category',
    body: `<label for="f-cat">Name</label><input class="input" id="f-cat" maxlength="60" placeholder="e.g. Desserts" required>`,
    submitLabel: 'Add category',
    async onSubmit() {
      await call('/api/admin/categories', { method: 'POST', body: { name: $('f-cat').value } });
      loadMenu();
    },
  });

  function itemForm(item) {
    modal({
      title: item ? 'Edit item' : 'New menu item',
      body: `
        <label for="f-name">Name</label>
        <input class="input" id="f-name" maxlength="80" required value="${App.esc(item?.name || '')}">
        <label for="f-desc">Description</label>
        <textarea class="input" id="f-desc" rows="2" maxlength="300">${App.esc(item?.description || '')}</textarea>
        <label for="f-price">Price (${App.esc(App.config.currency)}, whole number)</label>
        <input class="input" id="f-price" type="number" min="0" step="1" required value="${item?.price ?? ''}">
        <label for="f-cat">Category</label>
        <select class="input" id="f-cat">${menuData.categories.map((c) =>
          `<option value="${c.id}" ${item?.category_id === c.id ? 'selected' : ''}>${App.esc(c.name)}</option>`).join('')}</select>
        <label for="f-img">Photo URL (optional)</label>
        <input class="input" id="f-img" type="url" placeholder="https://…" value="${App.esc(item?.image_url || '')}">`,
      submitLabel: item ? 'Save changes' : 'Add item',
      async onSubmit() {
        const body = {
          name: $('f-name').value,
          description: $('f-desc').value,
          price: Number($('f-price').value),
          category_id: Number($('f-cat').value),
          image_url: $('f-img').value,
          available: item ? !!item.available : true,
        };
        await call(item ? `/api/admin/items/${item.id}` : '/api/admin/items', { method: item ? 'PUT' : 'POST', body });
        loadMenu();
      },
    });
  }

  // ---------------- Tables & QR ----------------
  async function loadTables() {
    const tables = await call('/api/admin/tables');
    const isLocal = /localhost|127\.0\.0\.1/.test(location.host);
    $('qr-hint').innerHTML = isLocal
      ? '⚠️ You opened this page via <b>localhost</b>, so these QR codes point to localhost and <b>won\'t work on phones</b>. Open the dashboard using your computer\'s network address (e.g. http://192.168.1.20:3000/admin) or set PUBLIC_URL. See the README.'
      : 'Each QR code opens the menu for that table. Print them and stick them on the tables.';
    $('tables-grid').innerHTML = tables.map((t) => `
      <div class="table-card">
        <h3>${App.esc(t.name)}</h3>
        <img src="/api/admin/tables/${t.id}/qr.svg?v=${encodeURIComponent(t.token)}" alt="QR code for ${App.esc(t.name)}">
        <div class="url"><a href="${App.esc(t.url)}" target="_blank">${App.esc(t.url)}</a></div>
        <div class="actions" style="justify-content:center">
          <button class="btn small" data-regen="${t.id}" title="Makes the old QR code stop working">New code</button>
          <button class="btn small danger" data-del-table="${t.id}">Delete</button>
        </div>
      </div>`).join('') || '<p class="muted">No tables yet.</p>';
  }

  $('tables-grid').addEventListener('click', async (e) => {
    const t = e.target;
    if (t.dataset.regen && confirm('Generate a new QR code? The old printed code will stop working.')) {
      await call(`/api/admin/tables/${t.dataset.regen}/regenerate`, { method: 'POST' });
      loadTables();
    }
    if (t.dataset.delTable && confirm('Delete this table? Its QR code will stop working.')) {
      await call(`/api/admin/tables/${t.dataset.delTable}`, { method: 'DELETE' });
      loadTables();
    }
  });

  $('add-table').onclick = () => modal({
    title: 'New table',
    body: `<label for="f-table">Table name</label><input class="input" id="f-table" maxlength="40" placeholder="e.g. Table 7, Patio 2" required>`,
    submitLabel: 'Add table',
    async onSubmit() {
      await call('/api/admin/tables', { method: 'POST', body: { name: $('f-table').value } });
      loadTables();
    },
  });

  // ---------------- Modal helper ----------------
  function modal({ title, body, submitLabel, onSubmit }) {
    const root = $('modal-root');
    root.innerHTML = `<div class="modal-backdrop"><form class="modal">
      <h2 style="font-size:1.15rem">${title}</h2>${body}
      <div class="form-error hidden" id="modal-error"></div>
      <div class="modal-actions">
        <button type="button" class="btn" id="modal-cancel">Cancel</button>
        <button class="btn primary">${submitLabel}</button>
      </div></form></div>`;
    const close = () => { root.innerHTML = ''; };
    $('modal-cancel').onclick = close;
    root.querySelector('.modal-backdrop').onclick = (e) => { if (e.target.classList.contains('modal-backdrop')) close(); };
    root.querySelector('input, textarea, select')?.focus();
    root.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      try { await onSubmit(); close(); }
      catch (err) { $('modal-error').textContent = err.message; $('modal-error').classList.remove('hidden'); }
    };
  }

  // ---------------- Start ----------------
  let started = false;
  function startDashboard() {
    if (started) return;
    started = true;
    connectStream();
    setInterval(() => {
      document.querySelectorAll('[data-created]').forEach((el) => { el.textContent = since(el.dataset.created); });
    }, 30000);
  }

  checkLogin();
})();
