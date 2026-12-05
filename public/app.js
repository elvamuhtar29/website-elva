(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const state = { user: null, csrfToken: '', products: [], cart: new Map() };
  const roleNames = { admin: 'Admin', owner: 'Pemilik Toko', cashier: 'Kasir' };
  const pageNames = {
    dashboard: 'Dashboard',
    products: 'Produk',
    inventory: 'Stok barang',
    cashier: 'Kasir',
    reports: 'Laporan',
    cashiers: 'Akun kasir'
  };
  const numberFormat = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });
  const money = (value) => `Rp ${numberFormat.format(Math.round(Number(value) || 0))}`;
  const formatAmount = (value) => {
    const digits = String(value ?? '').replace(/\D/g, '');
    return digits ? numberFormat.format(Number(digits)) : '';
  };
  const parseAmount = (value) => {
    const digits = String(value ?? '').replace(/\D/g, '');
    return digits ? Number(digits) : 0;
  };
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
  const isManager = () => ['admin', 'owner'].includes(state.user?.role);

  async function api(url, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const isFormData = options.body instanceof FormData;
    const headers = {
      ...(options.body && !isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    };
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && state.csrfToken) {
      headers['X-CSRF-Token'] = state.csrfToken;
    }

    let response;
    try {
      response = await fetch(url, { ...options, method, headers, credentials: 'same-origin' });
    } catch {
      throw new Error('Tidak dapat terhubung ke server. Pastikan aplikasi dan MySQL berjalan, lalu coba lagi.');
    }
    const isJson = (response.headers.get('content-type') || '').includes('application/json');
    const result = isJson ? await response.json() : null;
    if (!response.ok) {
      if (response.status === 401 && state.user) showLogin();
      if (response.status >= 500) {
        throw new Error('Server gagal memproses permintaan. Periksa log terminal, pastikan MySQL aktif dan DB_PASSWORD di .env benar, lalu coba lagi.');
      }
      throw new Error(result?.error || 'Permintaan tidak berhasil. Periksa kembali data Anda.');
    }
    return isJson ? result : response;
  }

  function notify(message, isError = false) {
    const region = $('#toast-region');
    if (!region) {
      window.alert(message);
      return;
    }
    const item = document.createElement('div');
    item.className = `toast${isError ? ' error' : ''}`;
    item.textContent = message;
    region.append(item);
    window.setTimeout(() => item.remove(), 4000);
  }

  function showLogin() {
    state.user = null;
    state.cart.clear();
    $('#app-shell').classList.add('hidden');
    $('#login-screen').classList.remove('hidden');
    $('#login-password').value = '';
  }

  function showApp(user) {
    state.user = user;
    $('#login-screen').classList.add('hidden');
    $('#app-shell').classList.remove('hidden');
    $('#user-name').textContent = user.name;
    $('#user-role').textContent = roleNames[user.role] || user.role;
    $('#user-avatar').textContent = (user.name || 'S').charAt(0).toUpperCase();
    $('#topbar-date').textContent = new Intl.DateTimeFormat('id-ID', { dateStyle: 'long' }).format(new Date());

    $$('[data-page="products"], [data-page="inventory"], [data-page="reports"]').forEach((button) => {
      button.classList.toggle('hidden', !isManager());
    });
    $('[data-page="cashiers"]').classList.toggle('hidden', state.user.role !== 'owner');
    openPage('dashboard');
  }

  function showPageHeading(page) {
    $('#page-heading').textContent = pageNames[page] || pageNames.dashboard;
    $$('.nav-link').forEach((button) => button.classList.toggle('active', button.dataset.page === page));
    $('.sidebar').classList.remove('open');
  }

  async function openPage(page) {
    if (!state.user) return;
    if (['products', 'inventory', 'reports'].includes(page) && !isManager()) page = 'dashboard';
    if (page === 'cashiers' && state.user.role !== 'owner') page = 'dashboard';
    showPageHeading(page);
    const content = $('#page-content');
    content.innerHTML = '<div class="empty-state">Memuat halaman...</div>';

    try {
      if (page === 'dashboard') await renderDashboard(content);
      if (page === 'products') await renderProducts(content);
      if (page === 'inventory') await renderInventory(content);
      if (page === 'cashier') await renderCashier(content);
      if (page === 'reports') await renderReports(content);
      if (page === 'cashiers') await renderCashiers(content);
    } catch (error) {
      content.innerHTML = `<div class="panel empty-state">${esc(error.message)}</div>`;
    }
  }

  function pageHeader(title, description, action = '') {
    return `<div class="page-title-row"><div><h1>${title}</h1><p>${description}</p></div>${action}</div>`;
  }

  function statCard(label, value, detail, icon, color = '') {
    return `<article class="stat-card"><span class="stat-label">${label}</span><span class="stat-icon ${color}">${icon}</span><strong class="stat-value">${value}</strong><div class="stat-caption">${detail}</div></article>`;
  }

  async function renderDashboard(content) {
    const [{ stats, recent }, { items }] = await Promise.all([
      api('/api/reports/dashboard'),
      api('/api/inventory/low-stock')
    ]);
    content.innerHTML = `
      ${pageHeader(`Halo, ${esc(state.user.name)} 👋`, 'Berikut ringkasan toko Anda hari ini.')}
      <div class="stats-grid">
        ${statCard('Total produk', stats.products, 'Produk aktif di katalog', '▦')}
        ${statCard('Total stok', stats.stock, 'Unit tersedia di toko', '◫', 'green')}
        ${statCard('Stok menipis', stats.lowStock, 'Variasi mencapai batas minimum', '⚑', 'orange')}
        ${statCard(isManager() ? 'Pendapatan hari ini' : 'Transaksi hari ini',
    isManager() ? money(stats.revenue) : stats.transactions,
    isManager() ? `${stats.transactions} transaksi tercatat` : 'Transaksi akun Anda', '↗', 'green')}
      </div>
      <div class="dashboard-grid">
        <section class="panel">
          <div class="panel-heading"><h2>Transaksi terbaru</h2><button class="text-button" data-open="cashier">Buka kasir →</button></div>
          <div class="table-wrap"><table><thead><tr><th>No. transaksi</th><th>Kasir</th><th>Waktu</th><th>Total</th></tr></thead><tbody>
            ${recent.length ? recent.map((sale) => `<tr><td><strong>${esc(sale.invoice_number)}</strong></td><td>${esc(sale.cashier_name)}</td><td>${new Date(sale.created_at).toLocaleString('id-ID')}</td><td><strong>${money(sale.total)}</strong></td></tr>`).join('') : '<tr><td colspan="4" class="empty-state">Belum ada transaksi.</td></tr>'}
          </tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-heading"><h2>Peringatan stok</h2></div>
          <div class="panel-body"><div class="notice-list">
            ${items.length ? items.slice(0, 5).map((item) => `<div class="notice-item"><div><strong>${esc(item.product_name)}</strong><small>${esc(item.size)} · ${esc(item.color)}</small></div><span class="badge badge-low">${item.stock} tersisa</span></div>`).join('') : '<div class="empty-state">Stok produk masih aman.</div>'}
          </div></div>
        </section>
      </div>`;
    $('[data-open="cashier"]', content).addEventListener('click', () => openPage('cashier'));
  }

  async function loadProducts() {
    const result = await api('/api/products');
    state.products = result.products;
    return result.products;
  }

  function getCategoryImage(category) {
    const name = String(category || '').toLowerCase();
    if (name.includes('hijab') || name.includes('jilbab') || name.includes('kerudung')) {
      return '/images/categories/hijab_pasmina.jpg?v=20261023-4';
    }
    if (name.includes('celana') || name.includes('jeans') || name.includes('trouser') || name.includes('rok')) {
      return '/images/categories/celana.svg?v=20261023-5';
    }
    if (name.includes('tunik') || name.includes('blus') || name.includes('atasan') || name.includes('baju')) {
      return '/images/categories/tunik.jpg?v=20261023-4';
    }
    return '/images/categories/gamis.jpg?v=20261023-4';
  }

  function productCard(product) {
    const variants = product.variants || [];
    const fallbackImage = getCategoryImage(product.category);
    const actions = `<div class="variant-actions">
      <button class="text-button" data-edit-product="${product.id}">Ubah</button>
      ${state.user.role === 'admin' ? `<button class="text-button danger" data-delete-product="${product.id}">Hapus</button>` : ''}
    </div>`;
    return `<article class="product-card">
      <div class="product-card-head">
        <img class="product-category-image" src="${esc(product.imagePath || fallbackImage)}" data-fallback-image="${esc(fallbackImage)}" alt="Foto ${esc(product.category)}: ${esc(product.name)}" loading="lazy">
        ${actions}
      </div>
      <h3>${esc(product.name)}</h3>
      <span class="product-category">${esc(product.category)}${product.description ? ` · ${esc(product.description)}` : ''}</span>
      <div class="variant-list">${variants.length ? variants.map((variant) => `<div class="variant-row">
        <span>${esc(variant.size)} / ${esc(variant.color)} <small>(${esc(variant.sku)})</small></span>
        <span><strong>${money(variant.price)}</strong> · ${variant.stock} stok</span>
      </div>`).join('') : '<div class="variant-row">Belum ada variasi aktif.</div>'}</div>
    </article>`;
  }

  async function renderProducts(content) {
    const products = await loadProducts();
    content.innerHTML = `
      ${pageHeader('Produk', 'Kelola koleksi busana dan variasi produk.', '<button class="button button-primary" id="add-product">＋ Tambah produk</button>')}
      <div class="toolbar" style="margin-bottom:14px"><input id="product-search" class="search-box" type="search" placeholder="Cari nama produk, kategori, atau SKU"></div>
      <div class="product-grid">${products.length ? products.map(productCard).join('') : '<div class="panel empty-state">Belum ada produk. Tambahkan produk pertama Anda.</div>'}</div>`;
    $('#add-product', content).addEventListener('click', () => openProductForm());
    $('#product-search', content).addEventListener('input', (event) => {
      const query = event.target.value.toLowerCase();
      $$('.product-card', content).forEach((card) => card.classList.toggle('hidden', !card.textContent.toLowerCase().includes(query)));
    });
    $$('[data-edit-product]', content).forEach((button) => button.addEventListener('click', () => {
      const product = state.products.find((entry) => String(entry.id) === button.dataset.editProduct);
      openProductForm(product);
    }));
    $$('[data-delete-product]', content).forEach((button) => button.addEventListener('click', () => deleteProduct(button.dataset.deleteProduct)));
    $$('.product-category-image', content).forEach((image) => image.addEventListener('error', () => {
      if (image.src.endsWith(image.dataset.fallbackImage)) return;
      image.src = image.dataset.fallbackImage;
    }, { once: true }));
  }

  function variantRow(variant = {}, newProduct = false) {
    return `<div class="variant-editor-row">
      <input name="sku" required maxlength="80" placeholder="SKU" value="${esc(variant.sku || '')}">
      <input name="size" required maxlength="40" placeholder="Ukuran" value="${esc(variant.size || '')}">
      <input name="color" required maxlength="60" placeholder="Warna" value="${esc(variant.color || '')}">
      <input name="price" type="text" inputmode="numeric" autocomplete="off" maxlength="13" required placeholder="Contoh: 15.000" value="${esc(variant.price === undefined ? '' : formatAmount(variant.price))}">
      <input name="minStock" type="number" min="0" step="1" required placeholder="Batas stok" value="${esc(variant.minStock ?? 5)}">
      ${newProduct ? '<input name="initialStock" type="number" min="0" step="1" placeholder="Stok awal" value="0">' : ''}
      <input name="variantId" type="hidden" value="${esc(variant.id || '')}">
      <button type="button" class="remove-variant" aria-label="Hapus variasi">×</button>
    </div>`;
  }

  function bindAmountFormatting(input) {
    input.addEventListener('input', () => {
      const cursor = input.selectionStart ?? input.value.length;
      const digitsBeforeCursor = input.value.slice(0, cursor).replace(/\D/g, '').length;
      input.value = formatAmount(input.value);
      if (document.activeElement === input) {
        let nextCursor = 0;
        let digitsSeen = 0;
        while (nextCursor < input.value.length && digitsSeen < digitsBeforeCursor) {
          if (/\d/.test(input.value[nextCursor])) digitsSeen += 1;
          nextCursor += 1;
        }
        input.setSelectionRange(nextCursor, nextCursor);
      }
    });
    input.addEventListener('focusout', () => { input.value = formatAmount(input.value); });
  }

  function openProductForm(product) {
    const editing = Boolean(product);
    const variants = product?.variants?.length ? product.variants : [{}];
    const fallbackImage = getCategoryImage(product?.category);
    $('#modal-root').innerHTML = `<div class="modal-backdrop"><form id="product-form" class="modal-card">
      <div class="modal-heading"><h2>${editing ? 'Ubah produk' : 'Tambah produk'}</h2><button type="button" class="close-modal" aria-label="Tutup">×</button></div>
      <div class="form-grid">
        <div><label for="product-name">Nama produk</label><input id="product-name" name="name" maxlength="160" required value="${esc(product?.name || '')}"></div>
        <div><label for="product-category">Kategori</label><input id="product-category" name="category" maxlength="100" required value="${esc(product?.category || '')}" placeholder="Gamis, Tunik, Hijab"></div>
        <div class="full"><label for="product-description">Keterangan</label><input id="product-description" name="description" maxlength="1000" value="${esc(product?.description || '')}"></div>
        <div class="full product-image-field">
          <label for="product-image">Foto produk (JPG, PNG, atau WebP; maksimal 5 MB)</label>
          <input id="product-image" name="image" type="file" accept="image/jpeg,image/png,image/webp">
          <p class="image-hint">Pilih foto produk agar gambar di katalog sesuai dengan barang yang dijual. Jika tidak memilih foto, gambar kategori akan digunakan.</p>
          <img id="product-image-preview" class="product-image-preview" src="${esc(product?.imagePath || fallbackImage)}" alt="Pratinjau foto produk">
        </div>
      </div>
      <div class="variant-editor">
        <div class="variant-editor-title"><strong>Variasi ukuran dan warna</strong><button type="button" class="text-button" id="add-variant">＋ Tambah variasi</button></div>
        <div id="variant-rows">${variants.map((variant) => variantRow(variant, !editing)).join('')}</div>
      </div>
      <div class="modal-actions"><button type="button" class="button button-soft cancel-modal">Batal</button><button type="submit" class="button button-primary">Simpan produk</button></div>
    </form></div>`;
    const modal = $('.modal-backdrop', $('#modal-root'));
    let previewUrl = '';
    const close = () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = '';
      $('#modal-root').innerHTML = '';
    };
    $('.close-modal', modal).addEventListener('click', close);
    $('.cancel-modal', modal).addEventListener('click', close);
    $$('.variant-editor-row [name="price"]', modal).forEach(bindAmountFormatting);
    const imageInput = $('#product-image', modal);
    const imagePreview = $('#product-image-preview', modal);
    $('#product-category', modal).addEventListener('input', () => {
      if (imageInput.files.length || product?.imagePath) return;
      imagePreview.src = getCategoryImage($('#product-category', modal).value);
    });
    imageInput.addEventListener('change', () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const file = imageInput.files[0];
      if (!file) {
        imagePreview.src = product?.imagePath || getCategoryImage($('#product-category', modal).value);
        previewUrl = '';
        return;
      }
      previewUrl = URL.createObjectURL(file);
      imagePreview.src = previewUrl;
    });
    $('#add-variant', modal).addEventListener('click', () => {
      $('#variant-rows', modal).insertAdjacentHTML('beforeend', variantRow({}, !editing));
      bindAmountFormatting($('#variant-rows .variant-editor-row:last-child [name="price"]', modal));
    });
    $('#variant-rows', modal).addEventListener('click', (event) => {
      const remove = event.target.closest('.remove-variant');
      if (!remove) return;
      if ($$('.variant-editor-row', modal).length === 1) return notify('Produk harus memiliki minimal satu variasi.', true);
      remove.closest('.variant-editor-row').remove();
    });
    $('#product-form', modal).addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const variants = $$('.variant-editor-row', modal).map((row) => ({
        id: row.querySelector('[name="variantId"]').value || undefined,
        sku: row.querySelector('[name="sku"]').value.trim(),
        size: row.querySelector('[name="size"]').value.trim(),
        color: row.querySelector('[name="color"]').value.trim(),
        price: parseAmount(row.querySelector('[name="price"]').value),
        minStock: Number(row.querySelector('[name="minStock"]').value),
        ...(!editing ? { initialStock: Number(row.querySelector('[name="initialStock"]').value || 0) } : {})
      }));
      const data = new FormData(form);
      const payload = new FormData();
      payload.append('name', String(data.get('name') || '').trim());
      payload.append('category', String(data.get('category') || '').trim());
      payload.append('description', String(data.get('description') || '').trim());
      payload.append('variants', JSON.stringify(variants));
      if (imageInput.files[0]) payload.append('image', imageInput.files[0]);
      try {
        await api(editing ? `/api/products/${product.id}` : '/api/products', {
          method: editing ? 'PUT' : 'POST',
          body: payload
        });
        close();
        notify(editing ? 'Perubahan produk berhasil disimpan.' : 'Produk berhasil ditambahkan.');
        openPage('products');
      } catch (error) {
        notify(error.message, true);
      }
    });
  }

  async function deleteProduct(id) {
    if (!window.confirm('Hapus produk ini? Produk yang masih memiliki stok tidak dapat dihapus.')) return;
    try {
      const result = await api(`/api/products/${id}`, { method: 'DELETE' });
      notify(result.message);
      openPage('products');
    } catch (error) {
      notify(error.message, true);
    }
  }

  async function renderCashiers(content) {
    const { cashiers } = await api('/api/cashiers');
    content.innerHTML = `
      ${pageHeader('Manajemen akun kasir', 'Buat dan kelola akun yang digunakan kasir untuk masuk.', '<button class="button button-primary" id="add-cashier">＋ Tambah kasir</button>')}
      <div class="toolbar" style="margin-bottom:14px"><input id="cashier-account-search" class="search-box" type="search" placeholder="Cari nama atau username"></div>
      <section class="panel"><div class="table-wrap"><table><thead><tr><th>Nama kasir</th><th>Username</th><th>Akun dibuat</th><th>Aksi</th></tr></thead><tbody id="cashier-account-rows">
        ${cashiers.length ? cashiers.map((cashier) => `<tr data-cashier-row><td><strong>${esc(cashier.name)}</strong></td><td>${esc(cashier.username)}</td><td>${new Date(cashier.created_at).toLocaleDateString('id-ID')}</td><td><button class="text-button" data-edit-cashier="${cashier.id}">Ubah</button><button class="text-button danger" data-delete-cashier="${cashier.id}">Hapus</button></td></tr>`).join('') : '<tr><td colspan="4" class="empty-state">Belum ada akun kasir. Tambahkan akun pertama.</td></tr>'}
      </tbody></table></div></section>`;
    $('#add-cashier', content).addEventListener('click', () => openCashierForm());
    $('#cashier-account-search', content).addEventListener('input', (event) => {
      const query = event.target.value.toLowerCase();
      $$('[data-cashier-row]', content).forEach((row) => {
        row.classList.toggle('hidden', !row.textContent.toLowerCase().includes(query));
      });
    });
    $$('[data-edit-cashier]', content).forEach((button) => {
      const cashier = cashiers.find((entry) => String(entry.id) === button.dataset.editCashier);
      button.addEventListener('click', () => openCashierForm(cashier));
    });
    $$('[data-delete-cashier]', content).forEach((button) => {
      button.addEventListener('click', () => deleteCashier(button.dataset.deleteCashier));
    });
  }

  function openCashierForm(cashier) {
    const editing = Boolean(cashier);
    $('#modal-root').innerHTML = `<div class="modal-backdrop"><form id="cashier-form" class="modal-card cashier-form">
      <div class="modal-heading"><h2>${editing ? 'Ubah akun kasir' : 'Tambah akun kasir'}</h2><button type="button" class="close-modal" aria-label="Tutup">×</button></div>
      <div class="field"><label for="cashier-name">Nama kasir</label><input id="cashier-name" name="name" maxlength="120" required value="${esc(cashier?.name || '')}"></div>
      <div class="field"><label for="cashier-username">Username</label><input id="cashier-username" name="username" maxlength="60" autocomplete="username" required value="${esc(cashier?.username || '')}"></div>
      <div class="field"><label for="cashier-password">Password ${editing ? '(opsional)' : ''}</label><input id="cashier-password" name="password" type="password" minlength="10" maxlength="72" autocomplete="new-password" ${editing ? '' : 'required'} placeholder="${editing ? 'Kosongkan jika tidak ingin mengganti' : 'Minimal 10 karakter'}"></div>
      <div class="modal-actions"><button type="button" class="button button-soft cancel-modal">Batal</button><button type="submit" class="button button-primary">Simpan akun</button></div>
    </form></div>`;
    const modal = $('.modal-backdrop', $('#modal-root'));
    const close = () => { $('#modal-root').innerHTML = ''; };
    $('.close-modal', modal).addEventListener('click', close);
    $('.cancel-modal', modal).addEventListener('click', close);
    $('#cashier-form', modal).addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const payload = {
        name: $('#cashier-name', form).value.trim(),
        username: $('#cashier-username', form).value.trim()
      };
      const password = $('#cashier-password', form).value;
      if (password) payload.password = password;
      try {
        await api(editing ? `/api/cashiers/${cashier.id}` : '/api/cashiers', {
          method: editing ? 'PUT' : 'POST',
          body: JSON.stringify(payload)
        });
        close();
        notify(editing ? 'Akun kasir berhasil diperbarui.' : 'Akun kasir berhasil ditambahkan.');
        openPage('cashiers');
      } catch (error) {
        notify(error.message, true);
      }
    });
  }

  async function deleteCashier(id) {
    if (!window.confirm('Hapus akun kasir ini? Akun tidak dapat digunakan untuk masuk lagi, tetapi riwayat transaksinya tetap disimpan.')) return;
    try {
      const result = await api(`/api/cashiers/${id}`, { method: 'DELETE' });
      notify(result.message);
      openPage('cashiers');
    } catch (error) {
      notify(error.message, true);
    }
  }

  async function renderInventory(content) {
    const [products, { items: lowStock }, { movements }] = await Promise.all([
      loadProducts(),
      api('/api/inventory/low-stock'),
      api('/api/inventory/movements')
    ]);
    const variants = products.flatMap((product) => product.variants.map((variant) => ({
      ...variant,
      productName: product.name
    })));
    content.innerHTML = `
      ${pageHeader('Stok barang', 'Pantau persediaan dan catat stok masuk.')}
      <div class="stock-layout">
        <section class="panel"><div class="panel-heading"><h2>Tambah stok masuk</h2></div><div class="panel-body">
          <form id="stock-form" class="stock-form">
            <div class="field"><label for="stock-variant">Produk dan variasi</label><select id="stock-variant" name="variantId" required><option value="">Pilih produk</option>${variants.map((item) => `<option value="${item.id}">${esc(item.productName)} · ${esc(item.size)} / ${esc(item.color)} — stok ${item.stock}</option>`).join('')}</select></div>
            <div class="field"><label for="stock-quantity">Jumlah</label><input id="stock-quantity" name="quantity" type="number" min="1" step="1" required></div>
            <div class="field"><label for="stock-note">Catatan</label><input id="stock-note" name="note" maxlength="255" placeholder="Contoh: stok dari pemasok"></div>
            <button class="button button-primary" type="submit">＋ Simpan stok</button>
          </form>
        </div></section>
        <section class="panel"><div class="panel-heading"><h2>Stok menipis</h2></div><div class="table-wrap"><table><thead><tr><th>Produk</th><th>SKU</th><th>Ukuran / warna</th><th>Stok</th><th>Batas minimum</th></tr></thead><tbody>
          ${lowStock.length ? lowStock.map((item) => `<tr><td><strong>${esc(item.product_name)}</strong></td><td>${esc(item.sku)}</td><td>${esc(item.size)} / ${esc(item.color)}</td><td><span class="badge badge-low">${item.stock}</span></td><td>${item.min_stock}</td></tr>`).join('') : '<tr><td colspan="5" class="empty-state">Tidak ada stok menipis.</td></tr>'}
        </tbody></table></div></section>
        <section class="panel"><div class="panel-heading"><h2>Riwayat pergerakan stok</h2></div><div class="table-wrap"><table><thead><tr><th>Waktu</th><th>Produk</th><th>Jenis</th><th>Jumlah</th><th>Petugas</th><th>Catatan</th></tr></thead><tbody>
          ${movements.length ? movements.map((item) => `<tr><td>${new Date(item.created_at).toLocaleString('id-ID')}</td><td><strong>${esc(item.product_name)}</strong><br>${esc(item.sku)}</td><td>${item.movement_type === 'IN' ? 'Stok masuk' : 'Penjualan'}</td><td>${item.movement_type === 'IN' ? '+' : '−'}${item.quantity} (${item.stock_before} → ${item.stock_after})</td><td>${esc(item.user_name)}</td><td>${esc(item.note || '—')}</td></tr>`).join('') : '<tr><td colspan="6" class="empty-state">Belum ada pergerakan stok.</td></tr>'}
        </tbody></table></div></section>
      </div>`;
    $('#stock-form', content).addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      try {
        await api('/api/inventory/stock-in', {
          method: 'POST',
          body: JSON.stringify({
            variantId: Number(data.get('variantId')),
            quantity: Number(data.get('quantity')),
            note: data.get('note')
          })
        });
        notify('Stok masuk berhasil dicatat.');
        openPage('inventory');
      } catch (error) {
        notify(error.message, true);
      }
    });
  }

  async function renderCashier(content) {
    const products = await loadProducts();
    const variants = products.flatMap((product) => product.variants
      .filter((variant) => variant.stock > 0)
      .map((variant) => ({
        ...variant,
        productName: product.name,
        imagePath: product.imagePath || getCategoryImage(product.category),
        fallbackImage: getCategoryImage(product.category)
      })));
    state.cart.clear();
    content.innerHTML = `
      ${pageHeader('Kasir', 'Pilih produk dan proses pembayaran pelanggan.')}
      <div class="cashier-layout">
        <section><div class="toolbar" style="margin-bottom:12px"><input id="cashier-search" class="search-box" type="search" placeholder="Cari produk atau SKU"></div>
          <div class="cashier-catalog">${variants.length ? variants.map((item) => `<button class="cashier-product" data-variant="${item.id}" data-name="${esc(item.productName)}" data-size="${esc(item.size)}" data-color="${esc(item.color)}" data-sku="${esc(item.sku)}" data-price="${item.price}" data-stock="${item.stock}"><img class="cashier-product-image" src="${esc(item.imagePath)}" data-fallback-image="${esc(item.fallbackImage)}" alt="" loading="lazy"><span><strong>${esc(item.productName)}</strong><small>${esc(item.size)} / ${esc(item.color)} · stok ${item.stock}</small><b>${money(item.price)}</b></span></button>`).join('') : '<div class="panel empty-state">Belum ada produk dengan stok tersedia.</div>'}</div>
        </section>
        <section class="panel cart-panel"><div class="panel-heading"><h2>Keranjang</h2><button id="clear-cart" class="text-button danger">Kosongkan</button></div><div class="panel-body">
          <div id="cart-lines" class="cart-lines"></div>
          <div class="cart-total"><span>Subtotal</span><strong id="cart-subtotal">${money(0)}</strong></div>
          <div class="cart-inputs"><div class="field"><label for="cart-discount">Diskon (Rp)</label><input id="cart-discount" class="amount-input" type="text" inputmode="numeric" autocomplete="off" value="0"></div><div class="field"><label for="cart-payment">Uang diterima (Rp)</label><input id="cart-payment" class="amount-input" type="text" inputmode="numeric" autocomplete="off"></div></div>
          <div class="cart-total final"><span>Total</span><strong id="cart-total">${money(0)}</strong></div>
          <div class="cart-total"><span>Kembalian</span><strong id="cart-change">${money(0)}</strong></div>
          <button id="checkout-button" class="button button-primary button-wide">Proses pembayaran</button>
        </div></section>
      </div>`;

    $$('.cashier-product', content).forEach((button) => button.addEventListener('click', () => addToCart(button.dataset)));
    $$('.cashier-product-image', content).forEach((image) => {
      image.addEventListener('error', () => {
        const fallback = image.dataset.fallbackImage;
        if (image.src.endsWith(fallback)) return;
        image.src = fallback;
      }, { once: true });
    });
    $('#clear-cart', content).addEventListener('click', () => {
      state.cart.clear();
      renderCart(content);
    });
    $('#cart-discount', content).addEventListener('input', () => renderCart(content));
    $('#cart-payment', content).addEventListener('input', () => renderCart(content));
    $$('.amount-input', content).forEach(bindAmountFormatting);
    $('#checkout-button', content).addEventListener('click', () => checkout(content));
    $('#cashier-search', content).addEventListener('input', (event) => {
      const search = event.target.value.toLowerCase();
      $$('.cashier-product', content).forEach((button) => {
        button.classList.toggle('hidden', !`${button.dataset.name} ${button.dataset.sku}`.toLowerCase().includes(search));
      });
    });
    renderCart(content);
  }

  function addToCart(data) {
    const id = Number(data.variant);
    const item = state.cart.get(id) || {
      variantId: id,
      name: data.name,
      size: data.size,
      color: data.color,
      price: Number(data.price),
      stock: Number(data.stock),
      quantity: 0
    };
    if (item.quantity >= item.stock) return notify('Jumlah produk melebihi stok yang tersedia.', true);
    item.quantity += 1;
    state.cart.set(id, item);
    renderCart($('#page-content'));
  }

  function renderCart(content) {
    const container = $('#cart-lines', content);
    if (!container) return;
    const items = [...state.cart.values()];
    container.innerHTML = items.length ? items.map((item) => `<div class="cart-line"><div><strong>${esc(item.name)}</strong><small>${esc(item.size)} / ${esc(item.color)} · ${money(item.price)}</small></div><div class="quantity-controls"><button data-quantity="-1" data-id="${item.variantId}" aria-label="Kurangi jumlah">−</button><span>${item.quantity}</span><button data-quantity="1" data-id="${item.variantId}" aria-label="Tambah jumlah">＋</button></div></div>`).join('') : '<div class="cart-empty">Keranjang masih kosong.<br>Pilih produk untuk memulai.</div>';
    const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const discount = Math.min(parseAmount($('#cart-discount', content).value), subtotal);
    const total = subtotal - discount;
    const payment = parseAmount($('#cart-payment', content).value);
    $('#cart-subtotal', content).textContent = money(subtotal);
    $('#cart-total', content).textContent = money(total);
    $('#cart-change', content).textContent = money(Math.max(payment - total, 0));
    $$('[data-quantity]', container).forEach((button) => button.addEventListener('click', () => {
      const item = state.cart.get(Number(button.dataset.id));
      item.quantity += Number(button.dataset.quantity);
      if (item.quantity < 1) state.cart.delete(item.variantId);
      renderCart(content);
    }));
  }

  async function checkout(content) {
    const items = [...state.cart.values()];
    const discount = parseAmount($('#cart-discount', content).value);
    const payment = parseAmount($('#cart-payment', content).value);
    const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    if (!items.length) return notify('Tambahkan produk ke keranjang terlebih dahulu.', true);
    if (discount > subtotal) return notify('Diskon tidak boleh melebihi subtotal.', true);
    if (payment < subtotal - discount) return notify('Uang yang diterima belum mencukupi.', true);
    try {
      const { sale } = await api('/api/sales', {
        method: 'POST',
        body: JSON.stringify({
          items: items.map(({ variantId, quantity }) => ({ variantId, quantity })),
          discount,
          payment
        })
      });
      state.cart.clear();
      printReceipt(sale);
      notify(`Transaksi ${sale.invoiceNumber} berhasil disimpan.`);
      openPage('cashier');
    } catch (error) {
      notify(error.message, true);
    }
  }

  function printReceipt(sale) {
    const receipt = window.open('', '_blank', 'width=420,height=700');
    if (!receipt) return notify('Izinkan jendela pop-up untuk mencetak struk.', true);
    const lines = sale.items.map((item) => `<div class="receipt-line"><span>${esc(item.productName)} × ${item.quantity}</span><strong>${money(item.lineTotal)}</strong></div>`).join('');
    receipt.document.write(`<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Struk ${esc(sale.invoiceNumber)}</title><style>body{font:12px monospace;margin:0}.receipt{width:300px;margin:auto;padding:20px}.receipt h2,.receipt p{text-align:center}.receipt hr{border:0;border-top:1px dashed #777}.receipt-line{display:flex;justify-content:space-between;gap:10px;margin:8px 0}</style></head><body><main class="receipt"><h2>SYAKILA SHOP</h2><p>Struk pembelian<br>${esc(sale.invoiceNumber)}<br>${new Date(sale.createdAt).toLocaleString('id-ID')}<br>Kasir: ${esc(sale.cashier)}</p><hr>${lines}<hr><div class="receipt-line"><span>Subtotal</span><strong>${money(sale.subtotal)}</strong></div><div class="receipt-line"><span>Diskon</span><strong>${money(sale.discount)}</strong></div><div class="receipt-line"><strong>Total</strong><strong>${money(sale.total)}</strong></div><div class="receipt-line"><span>Bayar</span><strong>${money(sale.payment)}</strong></div><div class="receipt-line"><span>Kembalian</span><strong>${money(sale.change)}</strong></div><hr><p>Terima kasih telah berbelanja.</p></main><script>window.onload=()=>window.print()<\/script></body></html>`);
    receipt.document.close();
  }

  async function renderReports(content) {
    const today = new Date().toISOString().slice(0, 10);
    content.innerHTML = `
      ${pageHeader('Laporan penjualan', 'Lihat dan unduh laporan transaksi toko.')}
      <section class="panel"><div class="panel-body">
        <div class="report-controls">
          <div class="field"><label for="report-period">Periode laporan</label><select id="report-period"><option value="daily">Harian</option><option value="weekly">Mingguan</option><option value="monthly">Bulanan</option></select></div>
          <div class="field"><label for="report-date">Tanggal acuan</label><input id="report-date" type="date" value="${today}"></div>
          <button id="load-report" class="button button-primary">Tampilkan</button>
          <button data-export="pdf" class="button button-soft">Unduh PDF</button>
          <button data-export="xlsx" class="button button-soft">Unduh Excel</button>
        </div>
        <div id="report-results" class="empty-state">Memuat laporan...</div>
      </div></section>`;
    $('#load-report', content).addEventListener('click', () => loadReport(content));
    $$('[data-export]', content).forEach((button) => button.addEventListener('click', () => exportReport(content, button.dataset.export)));
    await loadReport(content);
  }

  async function loadReport(content) {
    const period = $('#report-period', content).value;
    const date = $('#report-date', content).value;
    try {
      const report = await api(`/api/reports/sales?period=${period}&date=${encodeURIComponent(date)}`);
      const total = report.sales.reduce((sum, sale) => sum + Number(sale.total), 0);
      const topUnits = Math.max(0, ...report.products.map((product) => Number(product.units_sold)));
      const productRows = report.products.length
        ? report.products.map((product, index) => {
          const units = Number(product.units_sold);
          const share = topUnits ? Math.round((units / topUnits) * 100) : 0;
          return `<div class="top-product-row">
            <span class="top-product-rank">${index + 1}</span>
            <div class="top-product-info">
              <div class="top-product-heading"><strong>${esc(product.product_name)}</strong><span>${numberFormat.format(units)} unit</span></div>
              <div class="top-product-track" role="progressbar" aria-label="Penjualan ${esc(product.product_name)}" aria-valuemin="0" aria-valuemax="${topUnits}" aria-valuenow="${units}"><span style="width:${share}%"></span></div>
              <small>${money(product.revenue)} nilai barang sebelum diskon · ${numberFormat.format(product.transactions)} transaksi</small>
            </div>
          </div>`;
        }).join('')
        : '<div class="empty-state">Belum ada produk terjual pada periode ini.</div>';
      $('#report-results', content).innerHTML = `
        <div class="report-summary">
          <div>Jumlah transaksi<strong>${numberFormat.format(report.sales.length)}</strong></div>
          <div>Total pendapatan<strong>${money(total)}</strong></div>
          <div>Unit terjual<strong>${numberFormat.format(report.productSummary.units_sold)}</strong></div>
          <div>Produk terjual<strong>${numberFormat.format(report.productSummary.products_sold)}</strong></div>
        </div>
        <section class="top-products">
          <div class="report-section-heading"><div><h2>Produk paling laris</h2><p>Diurutkan berdasarkan jumlah unit terjual pada periode ini.</p></div><span>Top ${report.products.length}</span></div>
          <div class="top-product-list">${productRows}</div>
        </section>
        <div class="report-section-heading transaction-heading"><div><h2>Rincian transaksi</h2><p>Daftar transaksi pada periode yang dipilih.</p></div></div>
        <div class="table-wrap"><table><thead><tr><th>Nomor transaksi</th><th>Tanggal</th><th>Kasir</th><th>Jumlah barang</th><th>Total</th></tr></thead><tbody>
          ${report.sales.length ? report.sales.map((sale) => `<tr><td><strong>${esc(sale.invoice_number)}</strong></td><td>${new Date(sale.created_at).toLocaleString('id-ID')}</td><td>${esc(sale.cashier_name)}</td><td>${sale.item_count}</td><td><strong>${money(sale.total)}</strong></td></tr>`).join('') : '<tr><td colspan="5" class="empty-state">Belum ada transaksi pada periode ini.</td></tr>'}
        </tbody></table></div>`;
    } catch (error) {
      notify(error.message, true);
    }
  }

  async function exportReport(content, format) {
    const period = $('#report-period', content).value;
    const date = $('#report-date', content).value;
    try {
      const response = await api(`/api/reports/export?format=${format}&period=${period}&date=${encodeURIComponent(date)}`);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `laporan-${period}-${date}.${format}`;
      link.click();
      URL.revokeObjectURL(url);
      notify(`Laporan ${format.toUpperCase()} berhasil diunduh.`);
    } catch (error) {
      notify(error.message, true);
    }
  }

  async function refreshCsrf() {
    const { csrfToken } = await api('/api/auth/csrf');
    state.csrfToken = csrfToken;
  }

  $('#login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const errorBox = $('#login-error');
    const button = $('button[type="submit"]', form);
    errorBox.textContent = '';
    button.disabled = true;
    try {
      await refreshCsrf();
      const { user, csrfToken } = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          username: $('#login-username').value.trim(),
          password: $('#login-password').value
        })
      });
      state.csrfToken = csrfToken;
      $('#login-password').value = '';
      showApp(user);
    } catch (error) {
      $('#login-password').value = '';
      errorBox.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  $('#logout-button').addEventListener('click', async () => {
    try {
      await api('/api/auth/logout', { method: 'POST', body: '{}' });
      showLogin();
      await refreshCsrf();
    } catch (error) {
      notify(error.message, true);
    }
  });

  $$('.nav-link').forEach((button) => button.addEventListener('click', () => openPage(button.dataset.page)));
  $('#mobile-menu').addEventListener('click', () => $('.sidebar').classList.toggle('open'));

  async function init() {
    try {
      await refreshCsrf();
      const { user } = await api('/api/auth/me');
      showApp(user);
    } catch (error) {
      showLogin();
      if (error.message !== 'Silakan masuk terlebih dahulu.') $('#login-error').textContent = error.message;
    }
  }

  init();
})();
