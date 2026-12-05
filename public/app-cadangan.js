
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
