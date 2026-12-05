
  function getCategoryImage(category) {
    const name = String(category || '').toLowerCase();

    if (name.includes('gamis')) {
      return '/images/categories/gamis.jpg';
    }

    if (name.includes('tunik')) {
      return '/images/categories/tunik.jpg';
    }

    if (name.includes('dress')) {
      return '/images/categories/dress.jpg';
    }

    if (name.includes('hijab') || name.includes('jilbab')) {
      return '/images/categories/hijab.jpg';
    }

    return '/images/categories/gamis.jpg';
  }

  function productCard(product) {
    const variants = product.variants || [];

    return `
      <article class="product-card">
        <div class="product-card-head">
          <img
            class="product-category-image"
            src="${getCategoryImage(product.category)}"
            alt="${esc(product.category)}"
            loading="lazy"
            onerror="this.style.display='none'"
          >

          <div class="variant-actions">
            <button class="text-button" data-edit="${product.id}">
              Edit
            </button>

            ${state.user.role === 'admin'
              ? `<button class="text-button danger" data-delete="${product.id}">Hapus</button>`
              : ''}
          </div>
        </div>

        <h3>${esc(product.name)}</h3>

        <span class="product-category">
          ${esc(product.category)}${product.description
            ? ` · ${esc(product.description)}`
            : ''}
        </span>

        <div class="variant-list">
          ${variants.length
            ? variants.map((variant) => `
                <div class="variant-row">
                  <span>
                    ${esc(variant.size)} / ${esc(variant.color)}
                    <small>(${esc(variant.sku)})</small>
                  </span>
                  <span>
                    <strong>${money(variant.price)}</strong>
                    · ${variant.stock} unit
                  </span>
                </div>
              `).join('')
            : '<div class="variant-row">Belum ada variasi aktif</div>'}
        </div>
      </article>
    `;
  }


const state = {
  user: null,
  csrfToken: ''
};

async function api(url, options = {}) {
  const headers = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {})
  };

  if (state.csrfToken && !['GET', 'HEAD'].includes(options.method || 'GET')) {
    headers['x-csrf-token'] = state.csrfToken;
  }

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin'
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || 'Permintaan gagal.');
  }

  return data;
}

function tampilkanAplikasi(user) {
  state.user = user;

  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');

  document.getElementById('user-name').textContent = user.name;
  document.getElementById('user-role').textContent = {
    admin: 'Admin',
    owner: 'Pemilik Toko',
    cashier: 'Kasir'
  }[user.role] || user.role;

  document.getElementById('user-avatar').textContent =
    (user.name || 'S').charAt(0).toUpperCase();

  document.getElementById('topbar-date').textContent =
    new Date().toLocaleDateString('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
}

document.getElementById('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();

  const errorBox = document.getElementById('login-error');
  const button = event.currentTarget.querySelector('button[type="submit"]');
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;

  errorBox.textContent = '';
  button.disabled = true;

  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password })
    });

    state.csrfToken = data.csrfToken;
    document.getElementById('login-password').value = '';
    tampilkanAplikasi(data.user);
  } catch (error) {
    errorBox.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

document.getElementById('logout-button').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST' });
    state.user = null;
    state.csrfToken = '';

    document.getElementById('app-shell').classList.add('hidden');
    document.getElementById('login-screen').classList.remove('hidden');
    document.getElementById('login-error').textContent = '';
  } catch (error) {
    alert(error.message);
  }
});

async function periksaSesi() {
  try {
    const csrf = await api('/api/auth/csrf');
    state.csrfToken = csrf.csrfToken;

    const data = await api('/api/auth/me');
    tampilkanAplikasi(data.user);
  } catch {
    document.getElementById('login-screen').classList.remove('hidden');
    document.getElementById('app-shell').classList.add('hidden');
  }
}

document.getElementById('login-screen').classList.remove('hidden');
document.getElementById('app-shell').classList.add('hidden');
// Membantu menampilkan teks dengan aman
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);
}

function money(value) {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0
  }).format(Number(value) || 0);
}

// Menampilkan isi halaman
async function bukaHalaman(halaman) {
  const content = document.getElementById('page-content');
  const heading = document.getElementById('page-heading');

  const judul = {
    dashboard: 'Dashboard',
    products: 'Data Produk',
    inventory: 'Inventaris Stok',
    cashier: 'Kasir',
    reports: 'Laporan Penjualan'
  };

  heading.textContent = judul[halaman] || 'Dashboard';
  content.innerHTML = '<p>Memuat data...</p>';

  try {
    if (halaman === 'dashboard') {
      const data = await api('/api/reports/dashboard');
      const s = data.stats || {};

      content.innerHTML = `
        <div class="dashboard-cards">
          <article class="product-card">
            <h3>Total Produk</h3>
            <h2>${s.products ?? 0}</h2>
          </article>
          <article class="product-card">
            <h3>Total Stok</h3>
            <h2>${s.stock ?? 0}</h2>
          </article>
          <article class="product-card">
            <h3>Stok Menipis</h3>
            <h2>${s.lowStock ?? 0}</h2>
          </article>
          <article class="product-card">
            <h3>Transaksi</h3>
            <h2>${s.transactions ?? 0}</h2>
          </article>
          <article class="product-card">
            <h3>Total Pendapatan</h3>
            <h2>${money(s.revenue)}</h2>
          </article>
        </div>
        <h3>Transaksi Terbaru</h3>
        <pre>${esc(JSON.stringify(data.recent || [], null, 2))}</pre>
      `;
    } else if (halaman === 'products') {
      const data = await api('/api/products');
      const products = data.products || [];

      content.innerHTML = products.length
        ? `<div class="product-grid">${products.map(productCard).join('')}</div>`
        : '<p>Belum ada produk. Tambahkan produk melalui fitur pengelolaan produk.</p>';
    } else if (halaman === 'inventory') {
      const data = await api('/api/inventory/low-stock');
      const items = data.items || [];

      content.innerHTML = `
        <h3>Produk dengan Stok Menipis</h3>
        ${items.length ? `
          <div style="overflow-x:auto">
            <table>
              <thead><tr><th>Produk</th><th>SKU</th><th>Stok</th></tr></thead>
              <tbody>
                ${items.map(item => `
                  <tr>
                    <td>${esc(item.name || item.product_name || '-')}</td>
                    <td>${esc(item.sku || '-')}</td>
                    <td>${esc(item.stock ?? 0)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        ` : '<p>Tidak ada data stok menipis atau stok masih aman.</p>'}
      `;
    } else if (halaman === 'cashier') {
      const data = await api('/api/products');
      const products = data.products || [];
      const variants = products.flatMap(p =>
        (p.variants || []).map(v => ({
          ...v,
          productName: p.name
        }))
      );

      content.innerHTML = `
        <h3>Transaksi Penjualan</h3>
        <form id="form-kasir">
          <label>Produk</label>
          <select id="kasir-produk" required>
            <option value="">Pilih produk</option>
            ${variants.map(v => `
              <option value="${v.id}" ${Number(v.stock) <= 0 ? 'disabled' : ''}>
                ${esc(v.productName)} - ${esc(v.size)} / ${esc(v.color)}
                | ${money(v.price)} | Stok: ${esc(v.stock)}
              </option>
            `).join('')}
          </select>
          <label>Jumlah</label>
          <input id="kasir-jumlah" type="number" min="1" value="1" required>
          <label>Diskon (rupiah)</label>
          <input id="kasir-diskon" type="number" min="0" value="0" required>
          <label>Metode Pembayaran</label>
          <select id="kasir-pembayaran" required>
            <option value="cash">Tunai</option>
            <option value="transfer">Transfer</option>
            <option value="qris">QRIS</option>
          </select>
          <button type="submit">Simpan Transaksi</button>
        </form>
        <div id="kasir-pesan"></div>
      `;

      document.getElementById('form-kasir').addEventListener('submit', async e => {
        e.preventDefault();
        const pesan = document.getElementById('kasir-pesan');

        try {
          const variantId = Number(document.getElementById('kasir-produk').value);
          const quantity = Number(document.getElementById('kasir-jumlah').value);
          const discount = Number(document.getElementById('kasir-diskon').value);

          if (!variantId || quantity < 1 || discount < 0) {
            throw new Error('Periksa produk, jumlah, dan diskon.');
          }

          const hasil = await api('/api/sales', {
            method: 'POST',
            body: JSON.stringify({
              items: [{ variantId, quantity }],
              discount,
              payment: document.getElementById('kasir-pembayaran').value
            })
          });

          pesan.textContent = 'Transaksi berhasil disimpan.';
          alert('Transaksi berhasil disimpan.');
          await bukaHalaman('cashier');
        } catch (err) {
          pesan.textContent = err.message;
        }
      });
    } else if (halaman === 'reports') {
      const data = await api('/api/reports/sales?period=daily');
      content.innerHTML = `
        <h3>Laporan Penjualan Harian</h3>
        <pre>${esc(JSON.stringify(data, null, 2))}</pre>
        ${['pdf', 'xlsx'].map(format => `
          <button type="button" data-export="${format}">
            Ekspor ${format.toUpperCase()}
          </button>
        `).join('')}
      `;

      content.querySelectorAll('[data-export]').forEach(button => {
        button.addEventListener('click', async () => {
          try {
            const format = button.dataset.export;
            const response = await fetch(
              '/api/reports/export?format=' + format,
              { credentials: 'same-origin' }
            );

            if (!response.ok) throw new Error('Gagal mengekspor laporan.');

            const blob = await response.blob();
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = 'laporan-penjualan.' + format;
            link.click();
            URL.revokeObjectURL(url);
          } catch (err) {
            alert(err.message);
          }
        });
      });
    }
  } catch (error) {
    content.innerHTML = `<p>Gagal memuat data: ${esc(error.message)}</p>`;
  }
}

// Menghubungkan tombol menu dengan halaman
document.querySelectorAll('#main-nav [data-page]').forEach(button => {
  button.addEventListener('click', () => {
    bukaHalaman(button.dataset.page);
  });
});
bukaHalaman('dashboard');