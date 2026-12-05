// Small helpers shared by every page.
const App = {
  config: { restaurantName: '', currency: 'IDR', locale: 'id-ID' },

  async loadConfig() {
    try {
      this.config = await this.api('/api/config');
    } catch { /* keep defaults */ }
    return this.config;
  },

  money(amount) {
    try {
      return new Intl.NumberFormat(this.config.locale, {
        style: 'currency',
        currency: this.config.currency,
        maximumFractionDigits: 0,
      }).format(amount);
    } catch {
      return `${this.config.currency} ${amount}`;
    }
  },

  async api(url, options = {}) {
    const res = await fetch(url, {
      ...options,
      headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined,
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Permintaan gagal (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  },

  esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  },

  toast(msg, ms = 2500) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), ms);
  },

  // localStorage can be unavailable (private mode etc.), so never let it crash the page.
  store: {
    get(key, fallback) {
      try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
    },
  },
};
