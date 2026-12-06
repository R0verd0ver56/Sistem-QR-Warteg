(async () => {
  const $ = (id) => document.getElementById(id);
  await App.loadConfig();
  document.title = `Staf · ${App.config.restaurantName}`;
  $('title').textContent = App.config.restaurantName;
  $('login-name').textContent = App.config.restaurantName;

  const STATUS_ID = {
    new: 'Baru', preparing: 'Disiapkan', ready: 'Siap diantar', served: 'Sudah diantar', cancelled: 'Dibatalkan',
  };
  const time = (s) => new Date(s.replace(' ', 'T') + 'Z').toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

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
      enableSound(); // klik login dihitung sebagai interaksi, jadi suara boleh diputar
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

  // 401 saat bekerja berarti sesi sudah habis.
  async function call(url, options) {
    try {
      return await App.api(url, options);
    } catch (e) {
      if (e.status === 401) location.reload();
      throw e;
    }
  }

  // ---------------- Tab ----------------
  let currentTab = 'orders';
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.onclick = () => {
      currentTab = btn.dataset.tab;
      document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      ['orders', 'cashier', 'menu', 'tables'].forEach((t) => $(`tab-${t}`).classList.toggle('hidden', t !== currentTab));
      if (currentTab === 'cashier') loadCashier();
      if (currentTab === 'menu') loadMenu();
      if (currentTab === 'tables') loadTables();
    };
  });

  // ---------------- Suara ----------------
  let audioCtx = null;
  function enableSound() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      audioCtx.resume();
      $('sound-btn').textContent = '🔔 Suara nyala';
    } catch { /* browser tidak mendukung audio */ }
  }
  $('sound-btn').onclick = () => {
    if (audioCtx && audioCtx.state === 'running') {
      audioCtx.suspend();
      $('sound-btn').textContent = '🔇 Suara mati';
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

  // ---------------- Papan pesanan ----------------
  let orders = new Map();
  const NEXT = {
    new: [['preparing', 'Siapkan', 'primary'], ['cancelled', 'Batalkan', 'danger']],
    preparing: [['ready', 'Siap diantar', 'primary']],
    ready: [['served', 'Sudah diantar ✓', 'primary']],
  };

  function since(created) {
    const mins = Math.floor((Date.now() - new Date(created.replace(' ', 'T') + 'Z')) / 60000);
    return mins < 1 ? 'baru saja' : `${mins} menit lalu`;
  }

  function ticketHtml(o) {
    return `<div class="ticket s-${o.status}" id="ticket-${o.id}">
      <div class="ticket-head">
        <span class="ticket-table">${App.esc(o.table_name)}</span>
        <span class="ticket-time" data-created="${o.created_at}">${since(o.created_at)}</span>
      </div>
      <div class="muted" style="font-size:.8rem">#${App.esc(o.code)}${o.customer_name ? ` · <b style="color:var(--ink)">${App.esc(o.customer_name)}</b>` : ''} · ${App.money(o.total)}</div>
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
        '<p class="muted" style="text-align:center;font-size:.9rem">Kosong</p>';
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
    $('stat-paid').textContent = App.money(s.paid);
    $('stat-unpaid').textContent = App.money(s.unpaid);
  }

  $('board').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-order]');
    if (!btn) return;
    if (btn.dataset.status === 'cancelled' && !confirm('Batalkan pesanan ini?')) return;
    btn.disabled = true;
    try {
      await call(`/api/admin/orders/${btn.dataset.order}`, { method: 'PATCH', body: { status: btn.dataset.status } });
      // Papan di semua perangkat akan diperbarui lewat stream.
    } catch (err) {
      App.toast(err.message);
      btn.disabled = false;
    }
  });

  function applyOrder(o, isNew) {
    if (['new', 'preparing', 'ready'].includes(o.status)) orders.set(o.id, o);
    else orders.delete(o.id);
    renderBoard(isNew ? o.id : null);
    refreshAfterChange();
  }

  let refreshTimer = null;
  function refreshAfterChange() {
    // Beberapa event bisa datang berdekatan (misalnya bayar 3 pesanan sekaligus), jadi digabung.
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      loadSummary();
      if (currentTab === 'cashier') loadCashier();
      if (!$('history').classList.contains('hidden')) loadHistory();
    }, 150);
  }

  function connectStream() {
    const es = new EventSource('/api/admin/stream');
    es.onopen = () => {
      $('live-dot').classList.add('on');
      $('live-text').textContent = 'Langsung';
      loadOrders(); // ambil ulang yang terlewat saat koneksi putus
      if (currentTab === 'cashier') loadCashier();
    };
    es.onerror = () => {
      $('live-dot').classList.remove('on');
      $('live-text').textContent = 'Menyambung ulang…';
    };
    es.addEventListener('new-order', (e) => {
      const o = JSON.parse(e.data);
      applyOrder(o, true);
      ding();
      App.toast(`Pesanan baru dari ${o.table_name}`);
    });
    es.addEventListener('order-updated', (e) => applyOrder(JSON.parse(e.data), false));
    es.addEventListener('payment', refreshAfterChange);
  }

  // Riwayat hari ini
  $('toggle-history').onclick = () => {
    const showing = $('history').classList.toggle('hidden') === false;
    $('board').classList.toggle('hidden', showing);
    $('toggle-history').textContent = showing ? 'Kembali ke papan pesanan' : 'Lihat riwayat hari ini';
    if (showing) loadHistory();
  };

  async function loadHistory() {
    const list = await call('/api/admin/orders?scope=all');
    $('history').innerHTML = list.length ? `<table class="list">
      <thead><tr><th>Jam</th><th>Meja</th><th>Nama</th><th>Item</th><th>Total</th><th>Status</th><th>Bayar</th></tr></thead>
      <tbody>${list.map((o) => `<tr>
        <td>${time(o.created_at)}</td>
        <td><b>${App.esc(o.table_name)}</b></td>
        <td>${App.esc(o.customer_name)}</td>
        <td>${o.items.map((i) => `${i.qty}× ${App.esc(i.name)}`).join(', ')}</td>
        <td>${App.money(o.total)}</td>
        <td>${STATUS_ID[o.status] || App.esc(o.status)}</td>
        <td>${o.payment_id ? '✅ Lunas' : o.status === 'cancelled' ? '—' : 'Belum'}</td></tr>`).join('')}</tbody></table>`
      : '<p class="muted">Belum ada pesanan hari ini.</p>';
  }

  // ---------------- Kasir ----------------
  let bills = [];
  const unchecked = new Set(); // pesanan yang tidak dicentang (misalnya orang lain di meja yang sama)

  async function loadCashier() {
    const [b, p] = await Promise.all([call('/api/admin/bills'), call('/api/admin/payments')]);
    bills = b;
    renderBills();
    renderPayments(p);
  }

  function matches(bill, term) {
    if (!term) return true;
    const hay = [bill.table_name, ...bill.orders.flatMap((o) => [o.customer_name, o.code])].join(' ').toLowerCase();
    return hay.includes(term);
  }

  function renderBills() {
    const term = $('bill-search').value.trim().toLowerCase();
    const list = bills.filter((b) => matches(b, term));
    $('bills').innerHTML = list.map((b) => {
      const selected = b.orders.filter((o) => !unchecked.has(o.id));
      const sum = selected.reduce((s, o) => s + o.total, 0);
      return `<div class="bill">
        <div class="bill-head"><span class="ticket-table">${App.esc(b.table_name)}</span>
          <span class="muted">${b.orders.length} pesanan · ${App.money(b.total)}</span></div>
        ${b.orders.map((o) => `<label class="bill-order">
          <input type="checkbox" data-bill-order="${o.id}" ${unchecked.has(o.id) ? '' : 'checked'}>
          <div style="min-width:0">
            <div class="meta">#${App.esc(o.code)} · ${time(o.created_at)}${o.customer_name ? ` · <b style="color:var(--ink)">${App.esc(o.customer_name)}</b>` : ''}
              ${o.status !== 'served' ? `<span class="badge ${o.status}">${STATUS_ID[o.status]}</span>` : ''}</div>
            <div class="items">${o.items.map((i) => `${i.qty}× ${App.esc(i.name)}`).join(', ')}</div>
          </div>
          <span class="amt">${App.money(o.total)}</span>
        </label>`).join('')}
        <div class="bill-foot">
          <button class="btn primary block" data-pay="${App.esc(b.key)}" ${selected.length ? '' : 'disabled'}>
            ${selected.length
              ? `Bayar ${App.money(sum)}${selected.length < b.orders.length ? ` (${selected.length} dari ${b.orders.length} pesanan)` : ''}`
              : 'Centang pesanan yang mau dibayar'}</button>
        </div>
      </div>`;
    }).join('') || `<p class="muted">${term ? 'Tidak ada tagihan yang cocok.' : 'Semua tagihan sudah lunas. 👍'}</p>`;
  }

  function renderPayments(list) {
    $('payments').innerHTML = list.length ? `<table class="list">
      <thead><tr><th>No. struk</th><th>Jam</th><th>Meja / nama</th><th>Metode</th><th>Total</th><th></th></tr></thead>
      <tbody>${list.map((p) => `<tr>
        <td><b>${App.esc(p.receipt_no)}</b></td>
        <td>${time(p.created_at)}</td>
        <td>${App.esc(p.table_name)}${p.customer_name ? ` · ${App.esc(p.customer_name)}` : ''}</td>
        <td>${p.method === 'qris' ? 'QRIS' : 'Tunai'}</td>
        <td>${App.money(p.total)}</td>
        <td><div class="actions"><button class="btn small" data-receipt="${p.id}">Cetak ulang</button></div></td>
      </tr>`).join('')}</tbody></table>`
      : '<p class="muted">Belum ada pembayaran hari ini.</p>';
  }

  $('bill-search').addEventListener('input', renderBills);

  $('bills').addEventListener('change', (e) => {
    const id = Number(e.target.dataset.billOrder);
    if (!id) return;
    if (e.target.checked) unchecked.delete(id); else unchecked.add(id);
    renderBills();
  });

  $('bills').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pay]');
    if (!btn) return;
    const bill = bills.find((b) => b.key === btn.dataset.pay);
    const selected = bill.orders.filter((o) => !unchecked.has(o.id));
    paymentForm(selected, bill.table_name);
  });

  $('payments').addEventListener('click', (e) => {
    const id = e.target.dataset.receipt;
    if (id) showReceipt(id);
  });

  function paymentForm(selectedOrders, tableName) {
    const total = selectedOrders.reduce((s, o) => s + o.total, 0);
    const notes = [50000, 100000, 20000, 10000].filter((n) => n > total).sort((a, b) => a - b).slice(0, 3);
    let method = 'tunai';
    modal({
      title: `Pembayaran · ${App.esc(tableName)}`,
      body: `
        <div class="pay-total">${App.money(total)}</div>
        <div class="segmented">
          <button type="button" class="active" data-method="tunai">💵 Tunai</button>
          <button type="button" data-method="qris">📱 QRIS</button>
        </div>
        <div id="cash-box">
          <label for="f-cash">Uang diterima</label>
          <input class="input" id="f-cash" type="number" step="any" inputmode="numeric" placeholder="Kosongkan kalau uang pas">
          <div class="quick-cash">
            <button type="button" class="btn small" data-cash="${total}">Uang pas</button>
            ${notes.map((n) => `<button type="button" class="btn small" data-cash="${n}">${App.money(n)}</button>`).join('')}
          </div>
          <div class="change-row"><span>Kembalian</span><span id="f-change">${App.money(0)}</span></div>
        </div>
        <p class="muted hidden" id="qris-box" style="margin-top:1rem">Minta pelanggan scan QRIS warung. Pastikan pembayaran sudah masuk sebelum menekan Lunas.</p>`,
      submitLabel: 'Lunas & cetak struk',
      onOpen(root) {
        const cash = root.querySelector('#f-cash');
        const update = () => {
          const given = Number(cash.value || total);
          $('f-change').textContent = given >= total ? App.money(given - total) : 'Uang kurang';
        };
        cash.addEventListener('input', update);
        root.querySelectorAll('[data-cash]').forEach((b) => b.onclick = () => { cash.value = b.dataset.cash; update(); });
        root.querySelectorAll('[data-method]').forEach((b) => b.onclick = () => {
          method = b.dataset.method;
          root.querySelectorAll('[data-method]').forEach((x) => x.classList.toggle('active', x === b));
          $('cash-box').classList.toggle('hidden', method !== 'tunai');
          $('qris-box').classList.toggle('hidden', method !== 'qris');
        });
        cash.focus();
      },
      async onSubmit() {
        const { id } = await call('/api/admin/payments', {
          method: 'POST',
          body: { orderIds: selectedOrders.map((o) => o.id), method, cashGiven: method === 'tunai' ? $('f-cash').value : undefined },
        });
        unchecked.clear(); // orang berikutnya di meja yang sama mulai dari semua tercentang
        loadCashier();
        loadSummary();
        setTimeout(() => showReceipt(id), 0);
      },
    });
  }

  function showReceipt(id) {
    modal({
      title: 'Struk pembayaran',
      body: `<iframe class="receipt-frame" id="receipt-frame" src="/admin/receipt/${encodeURIComponent(id)}"></iframe>
        <p class="muted" style="font-size:.8rem;margin:.5rem 0 0">Struk wajib dicetak dan diberikan ke pelanggan.
          <a href="/admin/receipt/${encodeURIComponent(id)}" target="_blank">Buka di tab baru</a></p>`,
      submitLabel: '🖨 Cetak struk',
      cancelLabel: 'Selesai',
      async onSubmit() {
        $('receipt-frame').contentWindow.print();
        return 'keep';
      },
    });
  }

  // Pesanan bungkus: pelanggan pesan langsung ke pelayan, kasir memasukkan item saat bayar.
  $('add-takeaway').onclick = async () => {
    const menu = await call('/api/admin/menu');
    const avail = menu.items.filter((i) => i.available);
    const picked = new Map(); // id -> qty
    modal({
      title: 'Pesanan bungkus',
      wide: true,
      body: `
        <p class="muted" style="margin:.25rem 0 .5rem">Klik item untuk menambah. Klik kanan (atau tekan lama) untuk mengurangi.</p>
        <div class="pick-grid" id="pick-grid">${menu.categories.map((c) => {
          const items = avail.filter((i) => i.category_id === c.id);
          return items.length ? `<div class="pick-cat">${App.esc(c.name)}</div>${items.map((i) => `
            <button type="button" class="pick" data-pick="${i.id}">
              <div class="p-name">${App.esc(i.name)}</div><div class="p-price">${App.money(i.price)}</div>
            </button>`).join('')}` : '';
        }).join('')}</div>
        <label for="f-tname">Nama pelanggan (opsional)</label>
        <input class="input" id="f-tname" maxlength="40" placeholder="mis. Pak Budi">
        <div class="change-row"><span id="t-count">0 item</span><span id="t-total">${App.money(0)}</span></div>`,
      submitLabel: 'Lanjut ke pembayaran',
      onOpen(root) {
        const render = () => {
          let count = 0, total = 0;
          root.querySelectorAll('[data-pick]').forEach((el) => {
            const id = Number(el.dataset.pick);
            const qty = picked.get(id) || 0;
            el.classList.toggle('on', qty > 0);
            el.querySelector('.p-qty')?.remove();
            if (qty) el.insertAdjacentHTML('beforeend', `<span class="p-qty">${qty}</span>`);
            count += qty;
            total += qty * avail.find((i) => i.id === id).price;
          });
          $('t-count').textContent = `${count} item`;
          $('t-total').textContent = App.money(total);
        };
        const change = (id, d) => {
          const qty = Math.max(0, (picked.get(id) || 0) + d);
          if (qty) picked.set(id, qty); else picked.delete(id);
          render();
        };
        root.querySelectorAll('[data-pick]').forEach((el) => {
          const id = Number(el.dataset.pick);
          el.onclick = () => change(id, 1);
          el.oncontextmenu = (e) => { e.preventDefault(); change(id, -1); };
        });
      },
      async onSubmit() {
        if (!picked.size) throw new Error('Pilih minimal satu item.');
        const order = await call('/api/admin/takeaway', {
          method: 'POST',
          body: { customerName: $('f-tname').value, items: [...picked].map(([id, qty]) => ({ id, qty })) },
        });
        loadCashier();
        setTimeout(() => paymentForm([order], 'Bungkus'), 0);
      },
    });
  };

  // ---------------- Kelola menu ----------------
  let menuData = { categories: [], items: [] };

  async function loadMenu() {
    menuData = await call('/api/admin/menu');
    $('menu-rows').innerHTML = menuData.categories.map((c) => {
      const items = menuData.items.filter((i) => i.category_id === c.id);
      return `<tr class="cat-row"><td colspan="3">${App.esc(c.name)}</td>
        <td><div class="actions">${items.length ? '' : `<button class="btn small danger" data-del-cat="${c.id}">Hapus kategori</button>`}</div></td></tr>
        ${items.map((i) => `<tr>
          <td><div class="item-cell">
            ${i.image_url ? `<img class="thumb" src="${App.esc(i.image_url)}" alt="">` : '<div class="thumb empty">Tanpa<br>foto</div>'}
            <div><b>${App.esc(i.name)}</b><div class="muted item-desc-admin">${App.esc(i.description)}</div></div>
          </div></td>
          <td>${App.money(i.price)}</td>
          <td><label class="switch" style="margin:0"><input type="checkbox" data-avail="${i.id}" ${i.available ? 'checked' : ''}><span></span></label></td>
          <td><div class="actions">
            <label class="btn small" title="Ambil foto dengan kamera">📷 Foto
              <input type="file" accept="image/*" capture="environment" hidden data-photo="${i.id}"></label>
            <button class="btn small" data-edit="${i.id}">Ubah</button>
            <button class="btn small danger" data-del="${i.id}">Hapus</button></div></td>
        </tr>`).join('')}`;
    }).join('');
  }

  // ---------------- Foto menu ----------------
  // Foto dari kamera HP bisa 3–10 MB. Sebelum dikirim, foto dikecilkan di browser
  // (sisi terpanjang 1000 px, JPEG) supaya upload cepat walau pakai data seluler.
  async function compressPhoto(file, maxSide = 1000, quality = 0.8) {
    let source;
    try {
      source = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      source = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('File ini bukan foto yang bisa dibaca.'));
        img.src = URL.createObjectURL(file);
      });
    }
    const scale = Math.min(1, maxSide / Math.max(source.width, source.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(source.width * scale);
    canvas.height = Math.round(source.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob) throw new Error('Foto gagal diproses.');
    return blob;
  }

  async function uploadPhoto(file) {
    const blob = await compressPhoto(file);
    const res = await fetch('/api/admin/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
      body: blob,
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) location.reload();
    if (!res.ok) throw new Error(data.error || 'Upload foto gagal.');
    return data.url;
  }

  function itemBody(item, changes = {}) {
    return {
      name: item.name,
      description: item.description,
      price: item.price,
      category_id: item.category_id,
      image_url: item.image_url,
      available: !!item.available,
      ...changes,
    };
  }

  $('menu-rows').addEventListener('change', async (e) => {
    // Tombol 📷 di setiap baris: langsung buka kamera, upload, lalu simpan ke item itu.
    const photoId = e.target.dataset.photo;
    if (photoId && e.target.files[0]) {
      const item = menuData.items.find((i) => i.id === Number(photoId));
      App.toast('Mengupload foto…');
      try {
        const url = await uploadPhoto(e.target.files[0]);
        await call(`/api/admin/items/${item.id}`, { method: 'PUT', body: itemBody(item, { image_url: url }) });
        App.toast(`Foto ${item.name} tersimpan`);
        loadMenu();
      } catch (err) {
        App.toast(err.message, 4000);
      }
      e.target.value = '';
      return;
    }

    const id = e.target.dataset.avail;
    if (!id) return;
    try {
      await call(`/api/admin/items/${id}/availability`, { method: 'PATCH', body: { available: e.target.checked } });
      App.toast(e.target.checked ? 'Tersedia lagi di menu' : 'Ditandai habis');
    } catch (err) {
      App.toast(err.message);
      e.target.checked = !e.target.checked;
    }
  });

  $('menu-rows').addEventListener('click', async (e) => {
    const t = e.target;
    if (t.dataset.edit) itemForm(menuData.items.find((i) => i.id === Number(t.dataset.edit)));
    if (t.dataset.del && confirm('Hapus item ini? Pesanan lama tetap tersimpan.')) {
      await call(`/api/admin/items/${t.dataset.del}`, { method: 'DELETE' });
      loadMenu();
    }
    if (t.dataset.delCat && confirm('Hapus kategori kosong ini?')) {
      try { await call(`/api/admin/categories/${t.dataset.delCat}`, { method: 'DELETE' }); loadMenu(); }
      catch (err) { App.toast(err.message); }
    }
  });

  $('add-item').onclick = () => {
    if (!menuData.categories.length) return App.toast('Tambahkan kategori dulu');
    itemForm(null);
  };

  $('add-category').onclick = () => modal({
    title: 'Kategori baru',
    body: `<label for="f-cat">Nama</label><input class="input" id="f-cat" maxlength="60" placeholder="mis. Sambal" required>`,
    submitLabel: 'Tambah kategori',
    async onSubmit() {
      await call('/api/admin/categories', { method: 'POST', body: { name: $('f-cat').value } });
      loadMenu();
    },
  });

  function itemForm(item) {
    let imageUrl = item?.image_url || '';
    let uploading = false;
    const isUpload = (u) => u.startsWith('/uploads/');
    modal({
      title: item ? 'Ubah item' : 'Item menu baru',
      body: `
        <label for="f-name">Nama</label>
        <input class="input" id="f-name" maxlength="80" required value="${App.esc(item?.name || '')}">
        <label for="f-desc">Keterangan</label>
        <textarea class="input" id="f-desc" rows="2" maxlength="300">${App.esc(item?.description || '')}</textarea>
        <label for="f-price">Harga (Rp, angka bulat)</label>
        <input class="input" id="f-price" type="number" min="0" step="1" inputmode="numeric" required value="${item?.price ?? ''}">
        <label for="f-cat">Kategori</label>
        <select class="input" id="f-cat">${menuData.categories.map((c) =>
          `<option value="${c.id}" ${item?.category_id === c.id ? 'selected' : ''}>${App.esc(c.name)}</option>`).join('')}</select>
        <label>Foto (opsional)</label>
        <div class="photo-field">
          <div class="photo-preview" id="f-preview"></div>
          <div class="photo-buttons">
            <label class="btn small primary">📷 Ambil foto
              <input type="file" accept="image/*" capture="environment" hidden id="f-camera"></label>
            <label class="btn small">🖼️ Pilih dari galeri
              <input type="file" accept="image/*" hidden id="f-gallery"></label>
            <button type="button" class="btn small danger" id="f-remove-photo">Hapus foto</button>
          </div>
        </div>
        <details style="margin-top:.6rem">
          <summary class="muted" style="cursor:pointer;font-size:.85rem">Atau pakai link foto dari internet</summary>
          <input class="input" id="f-img" type="url" placeholder="https://…" style="margin-top:.4rem"
            value="${App.esc(imageUrl && !isUpload(imageUrl) ? imageUrl : '')}">
        </details>`,
      submitLabel: item ? 'Simpan' : 'Tambah item',
      onOpen(root) {
        const showPreview = (text) => {
          const box = $('f-preview');
          box.style.backgroundImage = imageUrl && !text ? `url("${imageUrl.replace(/"/g, '%22')}")` : '';
          box.textContent = text || (imageUrl ? '' : 'Belum ada foto');
          $('f-remove-photo').classList.toggle('hidden', !imageUrl || !!text);
        };
        showPreview();
        const onFile = async (input) => {
          const file = input.files[0];
          if (!file) return;
          uploading = true;
          $('modal-submit').disabled = true;
          showPreview('Mengupload…');
          try {
            imageUrl = await uploadPhoto(file);
            $('f-img').value = '';
          } catch (err) {
            App.toast(err.message, 4000);
          }
          uploading = false;
          $('modal-submit').disabled = false;
          input.value = '';
          showPreview();
        };
        $('f-camera').onchange = (e) => onFile(e.target);
        $('f-gallery').onchange = (e) => onFile(e.target);
        $('f-remove-photo').onclick = () => { imageUrl = ''; $('f-img').value = ''; showPreview(); };
        $('f-img').oninput = (e) => { imageUrl = e.target.value.trim(); showPreview(); };
        $('f-name').focus();
      },
      async onSubmit() {
        if (uploading) throw new Error('Tunggu sampai foto selesai diupload.');
        const body = {
          name: $('f-name').value,
          description: $('f-desc').value,
          price: Number($('f-price').value),
          category_id: Number($('f-cat').value),
          image_url: imageUrl,
          available: item ? !!item.available : true,
        };
        await call(item ? `/api/admin/items/${item.id}` : '/api/admin/items', { method: item ? 'PUT' : 'POST', body });
        loadMenu();
      },
    });
  }

  // ---------------- Meja & QR ----------------
  async function loadTables() {
    const tables = await call('/api/admin/tables');
    const isLocal = /localhost|127\.0\.0\.1/.test(location.host);
    $('qr-hint').innerHTML = isLocal
      ? '⚠️ Halaman ini dibuka lewat <b>localhost</b>, jadi QR code mengarah ke localhost dan <b>tidak bisa dibuka di HP</b>. Buka dashboard memakai alamat IP komputer (mis. http://192.168.1.20:3000/admin) atau atur PUBLIC_URL. Lihat README.'
      : 'Setiap QR code membuka menu untuk meja itu. Cetak lalu tempel di meja.';
    $('tables-grid').innerHTML = tables.map((t) => `
      <div class="table-card">
        <h3>${App.esc(t.name)}</h3>
        <img src="/api/admin/tables/${t.id}/qr.svg?v=${encodeURIComponent(t.token)}" alt="QR code ${App.esc(t.name)}">
        <div class="url"><a href="${App.esc(t.url)}" target="_blank">${App.esc(t.url)}</a></div>
        <div class="actions" style="justify-content:center">
          <button class="btn small" data-regen="${t.id}" title="QR code lama tidak berlaku lagi">Kode baru</button>
          <button class="btn small danger" data-del-table="${t.id}">Hapus</button>
        </div>
      </div>`).join('') || '<p class="muted">Belum ada meja.</p>';
  }

  $('tables-grid').addEventListener('click', async (e) => {
    const t = e.target;
    if (t.dataset.regen && confirm('Buat QR code baru? QR code lama yang sudah dicetak tidak akan berlaku lagi.')) {
      await call(`/api/admin/tables/${t.dataset.regen}/regenerate`, { method: 'POST' });
      loadTables();
    }
    if (t.dataset.delTable && confirm('Hapus meja ini? QR code-nya tidak akan berlaku lagi.')) {
      await call(`/api/admin/tables/${t.dataset.delTable}`, { method: 'DELETE' });
      loadTables();
    }
  });

  $('add-table').onclick = () => modal({
    title: 'Meja baru',
    body: `<label for="f-table">Nama meja</label><input class="input" id="f-table" maxlength="40" placeholder="mis. Meja 9, Lesehan 2" required>`,
    submitLabel: 'Tambah meja',
    async onSubmit() {
      await call('/api/admin/tables', { method: 'POST', body: { name: $('f-table').value } });
      loadTables();
    },
  });

  // ---------------- Modal ----------------
  // onSubmit boleh mengembalikan 'keep' supaya modal tetap terbuka.
  function modal({ title, body, submitLabel, cancelLabel = 'Batal', wide = false, onOpen, onSubmit }) {
    const root = $('modal-root');
    root.innerHTML = `<div class="modal-backdrop"><form class="modal ${wide ? 'wide' : ''}" novalidate>
      <h2 style="font-size:1.15rem">${title}</h2>${body}
      <div class="form-error hidden" id="modal-error"></div>
      <div class="modal-actions">
        <button type="button" class="btn" id="modal-cancel">${cancelLabel}</button>
        <button class="btn primary" id="modal-submit">${submitLabel}</button>
      </div></form></div>`;
    const close = () => { root.innerHTML = ''; };
    $('modal-cancel').onclick = close;
    root.querySelector('.modal-backdrop').onclick = (e) => { if (e.target.classList.contains('modal-backdrop')) close(); };
    const form = root.querySelector('form');
    if (onOpen) onOpen(root);
    else form.querySelector('input, textarea, select')?.focus();
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!form.checkValidity()) { form.reportValidity(); return; }
      const btn = $('modal-submit');
      btn.disabled = true;
      try {
        const result = await onSubmit();
        if (result === 'keep') btn.disabled = false; else close();
      } catch (err) {
        $('modal-error').textContent = err.message;
        $('modal-error').classList.remove('hidden');
        btn.disabled = false;
      }
    };
  }

  // ---------------- Mulai ----------------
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
