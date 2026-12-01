(function () {
  'use strict';

  const STORAGE_KEY = 'rendezvoir_db_v1';
  const SESSION_KEY = 'rendezvoir_session_v1';

  /* ==========================================================================
     1. ESTADO GLOBAL Y PERSISTENCIA EN LOCALSTORAGE
     NOTA TÉCNICA: Como el proyecto en frontend puro no conecta aún a un backend
     MySQL remoto, se persiste la estructura relacional equivalente (usuarios,
     negocios, servicios, horarios, citas, clientes y notificaciones) en
     localStorage sin cuentas precargadas para exigir registro real.
     ========================================================================== */

  function loadDB() {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      try {
        return JSON.parse(raw);
      } catch (e) {
        console.error('Error al leer base de datos local:', e);
      }
    }
    return {
      users: [],          // { id, role: 'admin' | 'cliente', name, email, phone, passwordHash, businessId? }
      businesses: [],     // { id, ownerId, name, slug, address, phone, email, description, activeUntil, slotInterval, schedule }
      services: [],       // { id, businessId, name, description, duration, price, status: 'Activo' | 'Pausado' }
      appointments: [],   // { id, code, businessId, clientUserId?, clientName, clientPhone, clientEmail, serviceId, serviceName, price, duration, date, time, notes, status }
      clientRecords: [],  // { id, businessId, name, phone, email, channel, notes }
      notifications: []   // { id, businessId, title, message, createdAt, read }
    };
  }

  let db = loadDB();

  function saveDB() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  }

  function getSession() {
    const raw = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  function setSession(sessionObj) {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(sessionObj));
    localStorage.setItem(SESSION_KEY, JSON.stringify(sessionObj));
  }

  function clearSession() {
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
  }

  /* ==========================================================================
     2. SEGURIDAD CRIPTOGRÁFICA (RNF-03) Y UTILIDADES
     ========================================================================== */

  async function hashPassword(password) {
    const encoder = new TextEncoder();
    const data = encoder.encode(password + '_RV_SALT_2026');
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function generateId(prefix) {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  }

  function slugify(text) {
    return text
      .toString()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)+/g, '') || 'negocio';
  }

  function formatCurrency(amount) {
    return new Intl.NumberFormat('es-CO', {
      style: 'currency',
      currency: 'COP',
      maximumFractionDigits: 0
    }).format(Number(amount) || 0);
  }

  function getTodayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function showToast(message) {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3800);
  }

  function getDefaultSchedule() {
    return {
      1: { name: 'Lunes', open: true, start: '09:00', end: '18:00' },
      2: { name: 'Martes', open: true, start: '09:00', end: '18:00' },
      3: { name: 'Miércoles', open: true, start: '09:00', end: '18:00' },
      4: { name: 'Jueves', open: true, start: '09:00', end: '20:00' },
      5: { name: 'Viernes', open: true, start: '09:00', end: '20:00' },
      6: { name: 'Sábado', open: true, start: '09:00', end: '14:00' },
      0: { name: 'Domingo', open: false, start: '09:00', end: '14:00' }
    };
  }

  function addNotification(businessId, title, message) {
    db.notifications.unshift({
      id: generateId('notif'),
      businessId,
      title,
      message,
      createdAt: new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }),
      read: false
    });
    saveDB();
  }

  /* ==========================================================================
     3. CONTROL DE AUTENTICACIÓN Y GUARDIA DE ROLES (RBAC ESTRICTO)
     ========================================================================== */

  let selectedAuthRole = 'admin'; // 'admin' | 'cliente'
  let authMode = 'login';         // 'login' | 'register' | 'recovery'

  const authView = document.getElementById('auth-view');
  const adminApp = document.getElementById('admin-app');
  const clientApp = document.getElementById('client-app');
  const authAlert = document.getElementById('auth-alert');

  function showAuthAlert(msg, isSuccess = false) {
    authAlert.textContent = msg;
    authAlert.classList.remove('hidden', 'success');
    if (isSuccess) authAlert.classList.add('success');
  }

  function hideAuthAlert() {
    authAlert.classList.add('hidden');
  }

  function updateAuthUI() {
    hideAuthAlert();
    const tabAdmin = document.getElementById('role-tab-admin');
    const tabClient = document.getElementById('role-tab-client');
    const loginForm = document.getElementById('login-form');
    const regAdminForm = document.getElementById('register-admin-form');
    const regClientForm = document.getElementById('register-client-form');
    const recForm = document.getElementById('recovery-form');

    const heading = document.getElementById('auth-form-heading');
    const subheading = document.getElementById('auth-form-subheading');
    const emailLabel = document.getElementById('login-email-label');
    const loginBtn = document.getElementById('btn-login-submit');

    tabAdmin.classList.toggle('active', selectedAuthRole === 'admin');
    tabClient.classList.toggle('active', selectedAuthRole === 'cliente');

    loginForm.classList.add('hidden');
    regAdminForm.classList.add('hidden');
    regClientForm.classList.add('hidden');
    recForm.classList.add('hidden');

    if (authMode === 'login') {
      loginForm.classList.remove('hidden');
      if (selectedAuthRole === 'admin') {
        heading.textContent = 'Ingresar al Panel Administrativo';
        subheading.textContent = 'Acceso exclusivo para dueños y administradores de negocios.';
        emailLabel.textContent = 'CORREO ELECTRÓNICO DEL ADMINISTRADOR';
        loginBtn.textContent = 'Entrar al panel administrativo';
      } else {
        heading.textContent = 'Ingresar como Cliente';
        subheading.textContent = 'Reserva citas en línea y consulta tus comprobantes activos.';
        emailLabel.textContent = 'CORREO ELECTRÓNICO DEL CLIENTE';
        loginBtn.textContent = 'Entrar al portal de reservas';
      }
    } else if (authMode === 'register') {
      if (selectedAuthRole === 'admin') {
        regAdminForm.classList.remove('hidden');
        heading.textContent = 'Crear Cuenta de Negocio';
        subheading.textContent = 'Comienza a gestionar tu agenda en menos de un minuto.';
      } else {
        regClientForm.classList.remove('hidden');
        heading.textContent = 'Crear Cuenta de Cliente';
        subheading.textContent = 'Regístrate para agendar citas de forma rápida y segura.';
      }
    } else if (authMode === 'recovery') {
      recForm.classList.remove('hidden');
      heading.textContent = '¿Olvidaste tu contraseña?';
      subheading.textContent = 'Restablece la clave de tu cuenta registrada en RendezVoir.';
    }
  }

  document.getElementById('role-tab-admin').addEventListener('click', () => {
    selectedAuthRole = 'admin';
    updateAuthUI();
  });

  document.getElementById('role-tab-client').addEventListener('click', () => {
    selectedAuthRole = 'cliente';
    updateAuthUI();
  });

  document.getElementById('btn-go-register').addEventListener('click', () => {
    authMode = 'register';
    updateAuthUI();
  });

  document.querySelectorAll('.btn-go-login').forEach((btn) => {
    btn.addEventListener('click', () => {
      authMode = 'login';
      updateAuthUI();
    });
  });

  document.getElementById('btn-show-recovery').addEventListener('click', () => {
    authMode = 'recovery';
    updateAuthUI();
  });

  // Registro de Negocio (RF-01)
  document.getElementById('register-admin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const bizName = document.getElementById('reg-biz-name').value.trim();
    const address = document.getElementById('reg-biz-address').value.trim();
    const phone = document.getElementById('reg-biz-phone').value.trim();
    const email = document.getElementById('reg-biz-email').value.trim().toLowerCase();
    const password = document.getElementById('reg-biz-password').value;

    if (!bizName || !address || !phone || !email || password.length < 6) {
      showAuthAlert('Completa todos los campos obligatorios. La contraseña debe tener al menos 6 caracteres.');
      return;
    }

    if (db.users.some((u) => u.email === email)) {
      showAuthAlert('Este correo electrónico ya se encuentra registrado en el sistema.');
      return;
    }

    const userId = generateId('usr');
    const businessId = generateId('biz');
    const passwordHash = await hashPassword(password);

    // 24 horas exactas de prueba gratuita desde el registro
    const activeUntil = Date.now() + 24 * 60 * 60 * 1000;

    db.businesses.push({
      id: businessId,
      ownerId: userId,
      name: bizName,
      slug: slugify(bizName),
      address,
      phone,
      email,
      description: `Bienvenido a ${bizName}. Reserva tus citas en línea de forma rápida y segura.`,
      activeUntil,
      slotInterval: 60,
      schedule: getDefaultSchedule()
    });

    db.users.push({
      id: userId,
      role: 'admin',
      name: bizName,
      email,
      phone,
      passwordHash,
      businessId
    });

    addNotification(
      businessId,
      'Cuenta Registrada Con Éxito',
      `¡Bienvenido a RendezVoir! Tu portal para ${bizName} dispone de 24 horas de prueba gratuita.`
    );

    saveDB();
    setSession({ userId, role: 'admin', businessId });
    e.target.reset();
    showToast('¡Negocio registrado! Bienvenido a tu panel.');
    routeBySession();
  });

  // Registro de Cliente (RF-02)
  document.getElementById('register-client-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('reg-cli-name').value.trim();
    const phone = document.getElementById('reg-cli-phone').value.trim();
    const email = document.getElementById('reg-cli-email').value.trim().toLowerCase();
    const password = document.getElementById('reg-cli-password').value;

    if (!name || !phone || !email || password.length < 6) {
      showAuthAlert('Por favor completa todos los campos. La contraseña debe tener mínimo 6 caracteres.');
      return;
    }

    if (db.users.some((u) => u.email === email)) {
      showAuthAlert('Ya existe una cuenta registrada con este correo electrónico.');
      return;
    }

    const userId = generateId('usr');
    const passwordHash = await hashPassword(password);

    db.users.push({
      id: userId,
      role: 'cliente',
      name,
      email,
      phone,
      passwordHash
    });

    saveDB();
    setSession({ userId, role: 'cliente' });
    e.target.reset();
    showToast('¡Cuenta de cliente creada con éxito!');
    routeBySession();
  });

  // Inicio de Sesión con Validación Estricta de Rol (RF-02)
  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim().toLowerCase();
    const password = document.getElementById('login-password').value;

    const user = db.users.find((u) => u.email === email);
    if (!user) {
      showAuthAlert('No existe ninguna cuenta con ese correo. Debes crear una cuenta primero.');
      return;
    }

    // Guardia estricta: impide mezclar rol Administrador y rol Cliente
    if (user.role !== selectedAuthRole) {
      const realRoleLabel = user.role === 'admin' ? 'Negocio (Administrador)' : 'Cliente';
      showAuthAlert(
        `Acceso denegado: este correo pertenece a una cuenta de rol "${realRoleLabel}". Cambia de pestaña superior para ingresar con tu rol correspondiente.`
      );
      return;
    }

    const passwordHash = await hashPassword(password);
    if (user.passwordHash !== passwordHash) {
      showAuthAlert('Contraseña incorrecta. Verifica tus credenciales.');
      return;
    }

    setSession({
      userId: user.id,
      role: user.role,
      businessId: user.businessId || null
    });

    e.target.reset();
    showToast(`Sesión iniciada como ${user.name}`);
    routeBySession();
  });

  // Restablecer contraseña
  document.getElementById('recovery-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('rec-email').value.trim().toLowerCase();
    const newPass = document.getElementById('rec-new-pass').value;

    const user = db.users.find((u) => u.email === email && u.role === selectedAuthRole);
    if (!user) {
      showAuthAlert('No se encontró una cuenta con ese correo bajo el rol seleccionado.');
      return;
    }

    user.passwordHash = await hashPassword(newPass);
    saveDB();
    e.target.reset();
    authMode = 'login';
    updateAuthUI();
    showAuthAlert('Contraseña actualizada correctamente. Ya puedes iniciar sesión.', true);
  });

  /* ==========================================================================
     4. ENRUTADOR PRINCIPAL CON PROTECCIÓN DE VISTAS POR ROL
     ========================================================================== */

  let countdownTimer = null;

  function routeBySession() {
    db = loadDB();
    const session = getSession();

    authView.classList.add('hidden');
    adminApp.classList.add('hidden');
    clientApp.classList.add('hidden');

    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }

    if (!session) {
      authView.classList.remove('hidden');
      updateAuthUI();
      return;
    }

    const user = db.users.find((u) => u.id === session.userId);
    if (!user || user.role !== session.role) {
      clearSession();
      authView.classList.remove('hidden');
      updateAuthUI();
      return;
    }

    if (session.role === 'admin') {
      const biz = db.businesses.find((b) => b.id === session.businessId);
      if (!biz) {
        clearSession();
        authView.classList.remove('hidden');
        return;
      }
      adminApp.classList.remove('hidden');
      initAdminPortal(user, biz);
    } else if (session.role === 'cliente') {
      clientApp.classList.remove('hidden');
      initClientPortal(user);
    }
  }

  /* ==========================================================================
     5. PORTAL DEL ADMINISTRADOR (DUEÑO DE NEGOCIO)
     ========================================================================== */

  let activeAdminSection = 'admin-dashboard';
  let calendarWeekOffset = 0;

  function getCurrentAdminContext() {
    const session = getSession();
    if (!session || session.role !== 'admin') return null;
    const user = db.users.find((u) => u.id === session.userId);
    const biz = db.businesses.find((b) => b.id === session.businessId);
    if (!user || !biz) return null;
    return { user, biz };
  }

  function initAdminPortal(user, biz) {
    document.getElementById('topbar-biz-name').textContent = biz.name;
    document.getElementById('dash-greeting').textContent = `¡Buen día, ${biz.name}!`;

    startTrialCountdown();
    switchAdminSection(activeAdminSection);
  }

  function startTrialCountdown() {
    const updateClock = () => {
      const ctx = getCurrentAdminContext();
      if (!ctx) return;
      const { biz } = ctx;
      const remainingMs = biz.activeUntil - Date.now();
      const countdownEl = document.getElementById('trial-countdown');
      const dotEl = document.getElementById('topbar-status-dot');
      const actStatus = document.getElementById('act-status-text');
      const actRem = document.getElementById('act-remaining-text');

      if (remainingMs <= 0) {
        countdownEl.textContent = '00h 00m 00s (EXPIRADO)';
        dotEl.className = 'status-dot expired';
        if (actStatus) {
          actStatus.textContent = 'SUSPENDIDO (EXPIRADO)';
          actStatus.className = 'text-danger';
        }
        if (actRem) actRem.textContent = '0 Horas';

        // Si el tiempo expiró y no está en Activación o Seguridad, mostrar pantalla de suspensión
        if (activeAdminSection !== 'admin-activation' && activeAdminSection !== 'admin-security') {
          document.querySelectorAll('.admin-section').forEach((s) => s.classList.add('hidden'));
          document.getElementById('admin-suspended').classList.remove('hidden');
        }
      } else {
        const totalSec = Math.floor(remainingMs / 1000);
        const hours = Math.floor(totalSec / 3600);
        const mins = Math.floor((totalSec % 3600) / 60);
        const secs = totalSec % 60;
        const formatted = `${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
        countdownEl.textContent = formatted;
        dotEl.className = 'status-dot online';
        if (actStatus) {
          actStatus.textContent = 'CONFIRMADO (ACTIVO)';
          actStatus.className = 'text-success';
        }
        if (actRem) actRem.textContent = `${hours} Horas, ${mins} Minutos`;
      }
    };

    updateClock();
    countdownTimer = setInterval(updateClock, 1000);
  }

  function switchAdminSection(sectionId) {
    const ctx = getCurrentAdminContext();
    if (!ctx) {
      routeBySession();
      return;
    }

    activeAdminSection = sectionId;

    document.querySelectorAll('#admin-app .nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.section === sectionId);
    });

    document.querySelectorAll('.admin-section').forEach((sec) => sec.classList.add('hidden'));

    // Verificar suspensión por tiempo expirado
    if (ctx.biz.activeUntil <= Date.now() && sectionId !== 'admin-activation' && sectionId !== 'admin-security') {
      document.getElementById('admin-suspended').classList.remove('hidden');
      return;
    }

    const target = document.getElementById(sectionId);
    if (target) target.classList.remove('hidden');

    renderAdminData();
  }

  document.querySelectorAll('#admin-app .nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchAdminSection(btn.dataset.section));
  });

  document.querySelectorAll('[data-goto]').forEach((btn) => {
    btn.addEventListener('click', () => switchAdminSection(btn.dataset.goto));
  });

  document.getElementById('btn-admin-logout').addEventListener('click', () => {
    clearSession();
    showToast('Sesión administrativa cerrada.');
    routeBySession();
  });

  function renderAdminData() {
    const ctx = getCurrentAdminContext();
    if (!ctx) return;
    const { biz } = ctx;

    const bizServices = db.services.filter((s) => s.businessId === biz.id);
    const bizAppointments = db.appointments.filter((a) => a.businessId === biz.id);
    const bizClients = db.clientRecords.filter((c) => c.businessId === biz.id);
    const bizNotifs = db.notifications.filter((n) => n.businessId === biz.id);

    // Badge notificaciones
    const unreadCount = bizNotifs.filter((n) => !n.read).length;
    document.getElementById('notif-badge').textContent = unreadCount;

    // 1. Dashboard KPIs
    const today = getTodayISO();
    const todayApts = bizAppointments.filter((a) => a.date === today && a.status !== 'Cancelado');
    const pendingToday = todayApts.filter((a) => a.status === 'Pendiente').length;
    const completedTotal = bizAppointments.filter((a) => a.status === 'Atendida').length;
    const estIncomeToday = todayApts.reduce((sum, a) => sum + Number(a.price || 0), 0);
    const closedIncomeToday = todayApts
      .filter((a) => a.status === 'Atendida')
      .reduce((sum, a) => sum + Number(a.price || 0), 0);

    document.getElementById('kpi-today-count').textContent = todayApts.length;
    document.getElementById('kpi-today-sub').textContent = `${pendingToday} pendientes de confirmar`;
    document.getElementById('kpi-completed-count').textContent = completedTotal;
    document.getElementById('kpi-total-sub').textContent = `De un total de ${bizAppointments.length} reservas`;
    document.getElementById('kpi-est-income').textContent = formatCurrency(estIncomeToday);
    document.getElementById('kpi-closed-income').textContent = `Cerrado: ${formatCurrency(closedIncomeToday)}`;
    document.getElementById('kpi-clients-count').textContent = bizClients.length;

    // Próximas citas en Dashboard
    const upcomingList = document.getElementById('dash-upcoming-list');
    const upcoming = bizAppointments
      .filter((a) => a.status !== 'Cancelado' && a.status !== 'Atendida')
      .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`))
      .slice(0, 5);

    if (upcoming.length === 0) {
      upcomingList.innerHTML = '<p class="subtitle">No hay citas próximas programadas. Crea servicios y comparte tu enlace público.</p>';
    } else {
      upcomingList.innerHTML = upcoming
        .map(
          (apt) => `
          <div class="apt-row-item">
            <div class="apt-row-main">
              <strong>${apt.clientName} — ${apt.serviceName}</strong>
              <span>${apt.date} • ${apt.time} • ${formatCurrency(apt.price)}</span>
            </div>
            <div class="table-actions">
              <span class="status-pill status-${apt.status}">${apt.status}</span>
              <button type="button" class="btn btn-outline btn-xs btn-view-apt" data-id="${apt.id}">Gestionar</button>
            </div>
          </div>`
        )
        .join('');
    }

    // 2. Calendario Semanal
    renderWeeklyCalendar(bizAppointments);

    // 3. Historial de Citas
    renderHistoryTable(bizAppointments, bizServices);

    // 4. Tabla de Servicios
    const srvBody = document.getElementById('services-table-body');
    if (bizServices.length === 0) {
      srvBody.innerHTML = '<tr><td colspan="5">Aún no has creado servicios. Haz clic en "+ Crear Nuevo Servicio".</td></tr>';
    } else {
      srvBody.innerHTML = bizServices
        .map(
          (s) => `
          <tr>
            <td>
              <strong>${s.name}</strong><br />
              <span class="subtitle">${s.description}</span>
            </td>
            <td>${s.duration} min</td>
            <td><strong>${formatCurrency(s.price)}</strong></td>
            <td><span class="status-pill ${s.status === 'Activo' ? 'status-Confirmado' : 'status-Pendiente'}">${s.status}</span></td>
            <td>
              <div class="table-actions">
                <button type="button" class="btn btn-outline btn-xs btn-edit-srv" data-id="${s.id}">Editar</button>
                <button type="button" class="btn btn-danger btn-xs btn-del-srv" data-id="${s.id}">Eliminar</button>
              </div>
            </td>
          </tr>`
        )
        .join('');
    }

    // 5. Horarios de Atención
    renderScheduleEditor(biz);

    // 6. Clientes
    renderClientsTable(bizClients, bizAppointments);

    // 7. Perfil
    document.getElementById('prof-name').value = biz.name;
    document.getElementById('prof-phone').value = biz.phone;
    document.getElementById('prof-address').value = biz.address;
    document.getElementById('prof-desc').value = biz.description || '';
    document.getElementById('public-portal-url').textContent = `https://rendezvoir.com/${biz.slug}`;

    // 8. Notificaciones
    const notifList = document.getElementById('notifications-list');
    if (bizNotifs.length === 0) {
      notifList.innerHTML = '<p class="subtitle">Sin notificaciones recientes.</p>';
    } else {
      notifList.innerHTML = bizNotifs
        .map(
          (n) => `
          <div class="notif-item ${n.read ? '' : 'unread'}">
            <div>
              <strong>${n.title}</strong>
              <p class="subtitle">${n.message}</p>
            </div>
            <span class="kpi-meta">${n.createdAt}</span>
          </div>`
        )
        .join('');
    }

    bindDynamicAdminButtons();
  }

  function renderWeeklyCalendar(appointments) {
    const grid = document.getElementById('weekly-calendar-grid');
    const now = new Date();
    const dayOfWeek = now.getDay(); // 0 Dom .. 6 Sab
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(now);
    monday.setDate(now.getDate() + diffToMonday + calendarWeekOffset * 7);

    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const label = d.toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
      days.push({ iso, label });
    }

    document.getElementById('cal-week-label').textContent = `${days[0].label} — ${days[6].label}`;

    grid.innerHTML = days
      .map((day) => {
        const dayApts = appointments
          .filter((a) => a.date === day.iso)
          .sort((a, b) => a.time.localeCompare(b.time));

        const eventsHtml =
          dayApts.length === 0
            ? '<p class="kpi-meta" style="text-align:center;margin-top:20px;">Disponible</p>'
            : dayApts
                .map(
                  (a) => `
                  <div class="cal-event-card ${a.status} btn-view-apt" data-id="${a.id}">
                    <strong>${a.time}</strong><br />
                    <span>${a.clientName}</span><br />
                    <small>${a.serviceName} (${a.status})</small>
                  </div>`
                )
                .join('');

        return `
          <div class="cal-day-col">
            <div class="cal-day-header">
              <strong>${day.label}</strong>
              <span>${day.iso}</span>
            </div>
            ${eventsHtml}
          </div>`;
      })
      .join('');
  }

  document.getElementById('btn-cal-prev').addEventListener('click', () => {
    calendarWeekOffset -= 1;
    renderAdminData();
  });

  document.getElementById('btn-cal-next').addEventListener('click', () => {
    calendarWeekOffset += 1;
    renderAdminData();
  });

  function renderHistoryTable(appointments, services) {
    const srvFilter = document.getElementById('filter-service');
    const currentSrvVal = srvFilter.value;
    srvFilter.innerHTML =
      '<option value="ALL">Todos los servicios</option>' +
      services.map((s) => `<option value="${s.id}">${s.name}</option>`).join('');
    srvFilter.value = currentSrvVal || 'ALL';

    const query = document.getElementById('filter-search').value.trim().toLowerCase();
    const statusVal = document.getElementById('filter-status').value;
    const srvVal = srvFilter.value;

    const filtered = appointments
      .filter((a) => {
        const matchQuery =
          !query ||
          a.clientName.toLowerCase().includes(query) ||
          a.serviceName.toLowerCase().includes(query) ||
          a.code.toLowerCase().includes(query);
        const matchStatus = statusVal === 'ALL' || a.status === statusVal;
        const matchSrv = srvVal === 'ALL' || a.serviceId === srvVal;
        return matchQuery && matchStatus && matchSrv;
      })
      .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));

    const tbody = document.getElementById('history-table-body');
    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8">No se encontraron citas con los filtros aplicados.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered
      .map(
        (a) => `
        <tr>
          <td><strong>${a.code}</strong></td>
          <td>
            <strong>${a.clientName}</strong><br />
            <span class="kpi-meta">${a.clientPhone}</span>
          </td>
          <td>${a.serviceName}</td>
          <td>${a.date}</td>
          <td>${a.time}</td>
          <td>${formatCurrency(a.price)}</td>
          <td><span class="status-pill status-${a.status}">${a.status}</span></td>
          <td>
            <button type="button" class="btn btn-outline btn-xs btn-view-apt" data-id="${a.id}">Ver / Gestionar</button>
          </td>
        </tr>`
      )
      .join('');
  }

  ['filter-search', 'filter-service', 'filter-status'].forEach((id) => {
    document.getElementById(id).addEventListener('input', renderAdminData);
  });

  document.getElementById('btn-clear-filters').addEventListener('click', () => {
    document.getElementById('filter-search').value = '';
    document.getElementById('filter-service').value = 'ALL';
    document.getElementById('filter-status').value = 'ALL';
    renderAdminData();
  });

  // Gestión de Servicios (RF-04)
  document.getElementById('btn-new-service').addEventListener('click', () => {
    document.getElementById('modal-service-title').textContent = 'Crear Nuevo Servicio';
    document.getElementById('srv-id').value = '';
    document.getElementById('service-form').reset();
    openModal('modal-service');
  });

  document.getElementById('service-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const ctx = getCurrentAdminContext();
    if (!ctx) return;

    const id = document.getElementById('srv-id').value;
    const name = document.getElementById('srv-name').value.trim();
    const description = document.getElementById('srv-desc').value.trim();
    const duration = parseInt(document.getElementById('srv-duration').value, 10) || 60;
    const price = parseFloat(document.getElementById('srv-price').value) || 0;
    const status = document.getElementById('srv-status').value;

    if (id) {
      const existing = db.services.find((s) => s.id === id && s.businessId === ctx.biz.id);
      if (existing) {
        existing.name = name;
        existing.description = description;
        existing.duration = duration;
        existing.price = price;
        existing.status = status;
      }
      showToast('Servicio actualizado correctamente.');
    } else {
      db.services.push({
        id: generateId('srv'),
        businessId: ctx.biz.id,
        name,
        description,
        duration,
        price,
        status
      });
      showToast('Nuevo servicio creado y publicado.');
    }

    saveDB();
    closeAllModals();
    renderAdminData();
  });

  // Horarios de Atención (RF-03)
  function renderScheduleEditor(biz) {
    const container = document.getElementById('schedule-days-container');
    const order = [1, 2, 3, 4, 5, 6, 0];
    container.innerHTML = order
      .map((dayIdx) => {
        const d = biz.schedule[dayIdx];
        return `
          <div class="schedule-day-row">
            <strong>${d.name}</strong>
            <input type="time" data-day="${dayIdx}" data-field="start" value="${d.start}" ${!d.open ? 'disabled' : ''} />
            <input type="time" data-day="${dayIdx}" data-field="end" value="${d.end}" ${!d.open ? 'disabled' : ''} />
            <label style="font-size:0.82rem;display:flex;align-items:center;gap:6px;">
              <input type="checkbox" data-day="${dayIdx}" data-field="open" ${d.open ? 'checked' : ''} />
              ${d.open ? 'Abierto' : 'Cerrado'}
            </label>
          </div>`;
      })
      .join('');

    container.querySelectorAll('input[data-field="open"]').forEach((chk) => {
      chk.addEventListener('change', (e) => {
        const day = e.target.dataset.day;
        biz.schedule[day].open = e.target.checked;
        renderScheduleEditor(biz);
      });
    });

    const intervalRadio = document.querySelector(`input[name="slot-interval"][value="${biz.slotInterval}"]`);
    if (intervalRadio) intervalRadio.checked = true;
  }

  document.getElementById('schedule-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const ctx = getCurrentAdminContext();
    if (!ctx) return;

    document.querySelectorAll('#schedule-days-container input[data-field="start"]').forEach((inp) => {
      ctx.biz.schedule[inp.dataset.day].start = inp.value;
    });
    document.querySelectorAll('#schedule-days-container input[data-field="end"]').forEach((inp) => {
      ctx.biz.schedule[inp.dataset.day].end = inp.value;
    });

    const selectedInterval = document.querySelector('input[name="slot-interval"]:checked');
    if (selectedInterval) {
      ctx.biz.slotInterval = parseInt(selectedInterval.value, 10);
    }

    saveDB();
    showToast('Horarios de atención guardados correctamente.');
    renderAdminData();
  });

  // Clientes
  function renderClientsTable(clients, appointments) {
    const query = document.getElementById('client-search-input').value.trim().toLowerCase();
    const filtered = clients.filter(
      (c) =>
        !query ||
        c.name.toLowerCase().includes(query) ||
        (c.email && c.email.toLowerCase().includes(query)) ||
        c.phone.includes(query)
    );

    const tbody = document.getElementById('clients-table-body');
    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6">Aún no hay clientes registrados en este negocio.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered
      .map((c) => {
        const cApts = appointments.filter((a) => a.clientPhone === c.phone && a.status !== 'Cancelado');
        const totalBilled = cApts.reduce((sum, a) => sum + Number(a.price || 0), 0);
        return `
          <tr>
            <td><strong>${c.name}</strong></td>
            <td>${c.email || '—'}</td>
            <td>${c.phone}</td>
            <td>${cApts.length} citas</td>
            <td><strong>${formatCurrency(totalBilled)}</strong></td>
            <td>
              <button type="button" class="btn btn-outline btn-xs btn-open-cli-rec" data-id="${c.id}">Ficha Técnica</button>
            </td>
          </tr>`;
      })
      .join('');
  }

  document.getElementById('client-search-input').addEventListener('input', renderAdminData);

  document.getElementById('btn-new-client-modal').addEventListener('click', () => {
    document.getElementById('cli-rec-title').textContent = 'Registrar Nuevo Cliente';
    document.getElementById('rec-cli-id').value = '';
    document.getElementById('client-record-form').reset();
    document.getElementById('cli-rec-stats').innerHTML = '';
    openModal('modal-client-record');
  });

  document.getElementById('client-record-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const ctx = getCurrentAdminContext();
    if (!ctx) return;

    const id = document.getElementById('rec-cli-id').value;
    const name = document.getElementById('rec-cli-name').value.trim();
    const phone = document.getElementById('rec-cli-phone').value.trim();
    const email = document.getElementById('rec-cli-email').value.trim();
    const channel = document.getElementById('rec-cli-channel').value;
    const notes = document.getElementById('rec-cli-notes').value.trim();

    if (id) {
      const rec = db.clientRecords.find((c) => c.id === id);
      if (rec) {
        rec.name = name;
        rec.phone = phone;
        rec.email = email;
        rec.channel = channel;
        rec.notes = notes;
      }
      showToast('Ficha técnica de cliente actualizada.');
    } else {
      db.clientRecords.push({
        id: generateId('cli'),
        businessId: ctx.biz.id,
        name,
        phone,
        email,
        channel,
        notes
      });
      showToast('Cliente agregado a la base de datos.');
    }

    saveDB();
    closeAllModals();
    renderAdminData();
  });

  // Perfil y Enlace Público
  document.getElementById('profile-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const ctx = getCurrentAdminContext();
    if (!ctx) return;

    ctx.biz.name = document.getElementById('prof-name').value.trim();
    ctx.biz.slug = slugify(ctx.biz.name);
    ctx.biz.phone = document.getElementById('prof-phone').value.trim();
    ctx.biz.address = document.getElementById('prof-address').value.trim();
    ctx.biz.description = document.getElementById('prof-desc').value.trim();
    ctx.user.name = ctx.biz.name;

    saveDB();
    document.getElementById('topbar-biz-name').textContent = ctx.biz.name;
    showToast('Perfil del negocio actualizado.');
    renderAdminData();
  });

  function copyPublicPortalLink() {
    const ctx = getCurrentAdminContext();
    if (!ctx) return;
    const url = `https://rendezvoir.com/${ctx.biz.slug}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    showToast(`Enlace copiado: ${url}`);
  }

  document.getElementById('btn-copy-public-link-dash').addEventListener('click', copyPublicPortalLink);
  document.getElementById('btn-copy-portal-url').addEventListener('click', copyPublicPortalLink);

  // Notificaciones
  document.getElementById('btn-mark-all-read').addEventListener('click', () => {
    const ctx = getCurrentAdminContext();
    if (!ctx) return;
    db.notifications.filter((n) => n.businessId === ctx.biz.id).forEach((n) => (n.read = true));
    saveDB();
    renderAdminData();
  });

  // Activación por Nequi
  let selectedPlanDays = 1;
  document.querySelectorAll('.plan-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('.plan-pill').forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      selectedPlanDays = parseInt(pill.dataset.days, 10);
    });
  });

  document.getElementById('activation-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const ctx = getCurrentAdminContext();
    if (!ctx) return;

    const ref = document.getElementById('nequi-ref').value.trim();
    if (ref.length < 4) {
      showToast('Ingresa un número de referencia válido emitido por Nequi.');
      return;
    }

    const baseTime = Math.max(ctx.biz.activeUntil, Date.now());
    ctx.biz.activeUntil = baseTime + selectedPlanDays * 24 * 60 * 60 * 1000;

    addNotification(
      ctx.biz.id,
      'Activación Exitosa por Nequi',
      `Referencia ${ref} validada. Se añadieron +${selectedPlanDays * 24} horas de servicio activo.`
    );

    saveDB();
    e.target.reset();
    showToast(`¡Activación exitosa! +${selectedPlanDays * 24} horas añadidas.`);
    switchAdminSection('admin-dashboard');
  });

  // Seguridad: Cambio de contraseña y Eliminación definitiva
  document.getElementById('change-password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const ctx = getCurrentAdminContext();
    if (!ctx) return;

    const curr = document.getElementById('sec-current-pass').value;
    const next = document.getElementById('sec-new-pass').value;

    const currHash = await hashPassword(curr);
    if (currHash !== ctx.user.passwordHash) {
      showToast('La contraseña actual es incorrecta.');
      return;
    }

    ctx.user.passwordHash = await hashPassword(next);
    saveDB();
    e.target.reset();
    showToast('Contraseña actualizada con cifrado seguro.');
  });

  document.getElementById('delete-account-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const ctx = getCurrentAdminContext();
    if (!ctx) return;

    const confirmPass = document.getElementById('del-confirm-pass').value;
    const hash = await hashPassword(confirmPass);
    if (hash !== ctx.user.passwordHash) {
      showToast('Contraseña incorrecta. No se eliminó la cuenta.');
      return;
    }

    const bizId = ctx.biz.id;
    db.businesses = db.businesses.filter((b) => b.id !== bizId);
    db.services = db.services.filter((s) => s.businessId !== bizId);
    db.appointments = db.appointments.filter((a) => a.businessId !== bizId);
    db.clientRecords = db.clientRecords.filter((c) => c.businessId !== bizId);
    db.notifications = db.notifications.filter((n) => n.businessId !== bizId);
    db.users = db.users.filter((u) => u.id !== ctx.user.id);

    saveDB();
    clearSession();
    showToast('La cuenta del negocio y sus registros han sido eliminados definitivamente.');
    routeBySession();
  });

  /* ==========================================================================
     6. GENERADOR DE HORARIOS DISPONIBLES Y BLOQUEO EN TIEMPO REAL (RF-09)
     ========================================================================== */

  function generateTimeSlotsForDate(biz, dateStr) {
    if (!dateStr) return [];
    const [y, m, d] = dateStr.split('-').map(Number);
    const dateObj = new Date(y, m - 1, d);
    const dayIdx = dateObj.getDay();
    const dayRule = biz.schedule[dayIdx];

    if (!dayRule || !dayRule.open) return [];

    const [startH, startM] = dayRule.start.split(':').map(Number);
    const [endH, endM] = dayRule.end.split(':').map(Number);
    const startTotal = startH * 60 + startM;
    const endTotal = endH * 60 + endM;
    const step = Number(biz.slotInterval) || 60;

    // Citas activas (no canceladas) en esa fecha bloquean el horario (RF-09)
    const occupiedTimes = new Set(
      db.appointments
        .filter((a) => a.businessId === biz.id && a.date === dateStr && a.status !== 'Cancelado')
        .map((a) => a.time)
    );

    const slots = [];
    for (let mins = startTotal; mins + step <= endTotal; mins += step) {
      const hh = String(Math.floor(mins / 60)).padStart(2, '0');
      const mm = String(mins % 60).padStart(2, '0');
      const timeStr = `${hh}:${mm}`;
      slots.push({
        time: timeStr,
        occupied: occupiedTimes.has(timeStr)
      });
    }
    return slots;
  }

  // Registro manual de cita desde panel administrativo
  function openManualBookingModal() {
    const ctx = getCurrentAdminContext();
    if (!ctx) return;

    const activeServices = db.services.filter((s) => s.businessId === ctx.biz.id && s.status === 'Activo');
    if (activeServices.length === 0) {
      showToast('Primero debes crear al menos un servicio activo en la sección "Servicios".');
      switchAdminSection('admin-services');
      return;
    }

    const srvSelect = document.getElementById('man-service');
    srvSelect.innerHTML = activeServices
      .map((s) => `<option value="${s.id}">${s.name} (${s.duration} min - ${formatCurrency(s.price)})</option>`)
      .join('');

    const dateInp = document.getElementById('man-date');
    dateInp.value = getTodayISO();
    dateInp.min = getTodayISO();

    const refreshManualSlots = () => {
      const slots = generateTimeSlotsForDate(ctx.biz, dateInp.value);
      const freeSlots = slots.filter((s) => !s.occupied);
      const timeSel = document.getElementById('man-time');
      if (freeSlots.length === 0) {
        timeSel.innerHTML = '<option value="">Sin horarios disponibles este día</option>';
      } else {
        timeSel.innerHTML = freeSlots.map((s) => `<option value="${s.time}">${s.time}</option>`).join('');
      }
    };

    dateInp.onchange = refreshManualSlots;
    refreshManualSlots();
    openModal('modal-manual-booking');
  }

  document.getElementById('btn-open-manual-booking').addEventListener('click', openManualBookingModal);
  document.getElementById('btn-open-manual-booking-2').addEventListener('click', openManualBookingModal);

  document.getElementById('manual-booking-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const ctx = getCurrentAdminContext();
    if (!ctx) return;

    const clientName = document.getElementById('man-cli-name').value.trim();
    const clientPhone = document.getElementById('man-cli-phone').value.trim();
    const serviceId = document.getElementById('man-service').value;
    const date = document.getElementById('man-date').value;
    const time = document.getElementById('man-time').value;
    const notes = document.getElementById('man-notes').value.trim();

    if (!time) {
      showToast('Selecciona una fecha que tenga horarios disponibles.');
      return;
    }

    const service = db.services.find((s) => s.id === serviceId);
    createAppointmentRecord({
      businessId: ctx.biz.id,
      clientName,
      clientPhone,
      clientEmail: '',
      service,
      date,
      time,
      notes,
      status: 'Confirmado'
    });

    e.target.reset();
    closeAllModals();
    showToast('Cita administrativa agendada y horario bloqueado.');
    renderAdminData();
  });

  function createAppointmentRecord({
    businessId,
    clientUserId = null,
    clientName,
    clientPhone,
    clientEmail = '',
    service,
    date,
    time,
    notes = '',
    status = 'Confirmado'
  }) {
    const code = `#RV-${Math.floor(1000 + Math.random() * 9000)}`;
    const apt = {
      id: generateId('apt'),
      code,
      businessId,
      clientUserId,
      clientName,
      clientPhone,
      clientEmail,
      serviceId: service.id,
      serviceName: service.name,
      price: service.price,
      duration: service.duration,
      date,
      time,
      notes,
      status
    };

    db.appointments.push(apt);

    // Sincronizar automáticamente en base de datos de clientes del negocio
    let clientRec = db.clientRecords.find((c) => c.businessId === businessId && c.phone === clientPhone);
    if (!clientRec) {
      db.clientRecords.push({
        id: generateId('cli'),
        businessId,
        name: clientName,
        phone: clientPhone,
        email: clientEmail,
        channel: 'WhatsApp Automatizado',
        notes: notes || ''
      });
    }

    addNotification(
      businessId,
      'Nueva Reserva Recibida',
      `${clientName} ha agendado '${service.name}' para el ${date} a las ${time}.`
    );

    saveDB();
    return apt;
  }

  function bindDynamicAdminButtons() {
    // Editar Servicio
    document.querySelectorAll('.btn-edit-srv').forEach((btn) => {
      btn.addEventListener('click', () => {
        const srv = db.services.find((s) => s.id === btn.dataset.id);
        if (!srv) return;
        document.getElementById('modal-service-title').textContent = `Editar Servicio: ${srv.name}`;
        document.getElementById('srv-id').value = srv.id;
        document.getElementById('srv-name').value = srv.name;
        document.getElementById('srv-desc').value = srv.description;
        document.getElementById('srv-duration').value = srv.duration;
        document.getElementById('srv-price').value = srv.price;
        document.getElementById('srv-status').value = srv.status;
        openModal('modal-service');
      });
    });

    // Eliminar Servicio
    document.querySelectorAll('.btn-del-srv').forEach((btn) => {
      btn.addEventListener('click', () => {
        db.services = db.services.filter((s) => s.id !== btn.dataset.id);
        saveDB();
        showToast('Servicio eliminado.');
        renderAdminData();
      });
    });

    // Ver / Gestionar Cita (RF-06)
    document.querySelectorAll('.btn-view-apt').forEach((btn) => {
      btn.addEventListener('click', () => openAppointmentDetailModal(btn.dataset.id));
    });

    // Ficha Técnica de Cliente
    document.querySelectorAll('.btn-open-cli-rec').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rec = db.clientRecords.find((c) => c.id === btn.dataset.id);
        if (!rec) return;
        document.getElementById('cli-rec-title').textContent = `Expediente: ${rec.name}`;
        document.getElementById('rec-cli-id').value = rec.id;
        document.getElementById('rec-cli-name').value = rec.name;
        document.getElementById('rec-cli-phone').value = rec.phone;
        document.getElementById('rec-cli-email').value = rec.email || '';
        document.getElementById('rec-cli-channel').value = rec.channel || 'WhatsApp Automatizado';
        document.getElementById('rec-cli-notes').value = rec.notes || '';
        openModal('modal-client-record');
      });
    });
  }

  function openAppointmentDetailModal(aptId) {
    const ctx = getCurrentAdminContext();
    if (!ctx) return;
    const apt = db.appointments.find((a) => a.id === aptId && a.businessId === ctx.biz.id);
    if (!apt) return;

    document.getElementById('det-apt-id').textContent = `Detalle de la Cita ${apt.code}`;
    document.getElementById('det-apt-body').innerHTML = `
      <div class="review-box">
        <div class="review-line"><span>Estado actual:</span><span class="status-pill status-${apt.status}">${apt.status}</span></div>
        <div class="review-line"><span>Cliente:</span><strong>${apt.clientName} (${apt.clientPhone})</strong></div>
        <div class="review-line"><span>Servicio:</span><strong>${apt.serviceName} (${apt.duration} min)</strong></div>
        <div class="review-line"><span>Fecha y Hora:</span><strong>${apt.date} • ${apt.time}</strong></div>
        <div class="review-line"><span>Valor:</span><strong>${formatCurrency(apt.price)}</strong></div>
        ${apt.notes ? `<div class="review-line"><span>Notas:</span><span>${apt.notes}</span></div>` : ''}
      </div>
    `;

    const rescPanel = document.getElementById('reschedule-panel');
    rescPanel.classList.add('hidden');

    const actionsEl = document.getElementById('det-apt-actions');
    actionsEl.innerHTML = '';

    if (apt.status !== 'Cancelado' && apt.status !== 'Atendida') {
      if (apt.status === 'Pendiente') {
        const btnConfirm = document.createElement('button');
        btnConfirm.className = 'btn btn-dark btn-sm';
        btnConfirm.textContent = '✓ Confirmar Cita';
        btnConfirm.onclick = () => {
          apt.status = 'Confirmado';
          saveDB();
          closeAllModals();
          showToast(`Cita ${apt.code} confirmada.`);
          renderAdminData();
        };
        actionsEl.appendChild(btnConfirm);
      }

      const btnDone = document.createElement('button');
      btnDone.className = 'btn btn-outline btn-sm';
      btnDone.textContent = 'Marcar como Atendida';
      btnDone.onclick = () => {
        apt.status = 'Atendida';
        saveDB();
        closeAllModals();
        showToast(`Cita ${apt.code} marcada como atendida.`);
        renderAdminData();
      };
      actionsEl.appendChild(btnDone);

      const btnResc = document.createElement('button');
      btnResc.className = 'btn btn-outline btn-sm';
      btnResc.textContent = 'Reprogramar';
      btnResc.onclick = () => {
        rescPanel.classList.remove('hidden');
        const rescDate = document.getElementById('resc-date');
        rescDate.value = apt.date;
        rescDate.min = getTodayISO();

        const loadRescSlots = () => {
          const slots = generateTimeSlotsForDate(ctx.biz, rescDate.value).filter((s) => !s.occupied);
          const rescTime = document.getElementById('resc-time');
          rescTime.innerHTML =
            slots.length === 0
              ? '<option value="">Sin cupos disponibles</option>'
              : slots.map((s) => `<option value="${s.time}">${s.time}</option>`).join('');
        };
        rescDate.onchange = loadRescSlots;
        loadRescSlots();

        document.getElementById('btn-save-reschedule').onclick = () => {
          const newTime = document.getElementById('resc-time').value;
          if (!newTime) {
            showToast('Selecciona un horario libre válido.');
            return;
          }
          apt.date = rescDate.value;
          apt.time = newTime;
          saveDB();
          closeAllModals();
          showToast(`Cita ${apt.code} reprogramada para ${apt.date} a las ${apt.time}.`);
          renderAdminData();
        };
      };
      actionsEl.appendChild(btnResc);

      const btnCancel = document.createElement('button');
      btnCancel.className = 'btn btn-danger btn-sm';
      btnCancel.textContent = 'Cancelar Cita';
      btnCancel.onclick = () => {
        apt.status = 'Cancelado';
        addNotification(
          ctx.biz.id,
          'Cita Cancelada',
          `La reserva ${apt.code} de ${apt.clientName} fue cancelada. Horario ${apt.time} liberado.`
        );
        saveDB();
        closeAllModals();
        showToast(`Cita ${apt.code} cancelada y horario liberado.`);
        renderAdminData();
      };
      actionsEl.appendChild(btnCancel);
    }

    openModal('modal-appointment-detail');
  }

  /* ==========================================================================
     7. PORTAL EXCLUSIVO DEL ROL CLIENTE (RF-07, RF-08, RF-09, RF-10)
     ========================================================================== */

  let selectedClientBusinessId = null;
  let selectedClientServiceId = null;
  let selectedClientSlotTime = null;

  function getCurrentClientUser() {
    const session = getSession();
    if (!session || session.role !== 'cliente') return null;
    return db.users.find((u) => u.id === session.userId && u.role === 'cliente') || null;
  }

  function initClientPortal(clientUser) {
    document.getElementById('topbar-client-name').textContent = clientUser.name;
    document.getElementById('book-cli-name').value = clientUser.name;
    document.getElementById('book-cli-phone').value = clientUser.phone;

    switchClientSection('client-book');
  }

  function switchClientSection(secId) {
    const clientUser = getCurrentClientUser();
    if (!clientUser) {
      routeBySession();
      return;
    }

    document.querySelectorAll('#client-app .nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.clientSection === secId);
    });
    document.querySelectorAll('.client-section').forEach((s) => s.classList.add('hidden'));
    document.getElementById(secId).classList.remove('hidden');

    if (secId === 'client-book') {
      renderClientBookingPortal();
    } else {
      renderClientAppointments();
    }
  }

  document.querySelectorAll('#client-app .nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchClientSection(btn.dataset.clientSection));
  });

  document.getElementById('btn-client-logout').addEventListener('click', () => {
    clearSession();
    showToast('Sesión de cliente cerrada.');
    routeBySession();
  });

  function renderClientBookingPortal() {
    const activeBusinesses = db.businesses.filter((b) => b.activeUntil > Date.now());
    const flowContainer = document.getElementById('booking-flow-container');
    const emptyState = document.getElementById('no-business-empty');
    const bizSelect = document.getElementById('client-business-select');

    if (activeBusinesses.length === 0) {
      flowContainer.classList.add('hidden');
      emptyState.classList.remove('hidden');
      bizSelect.innerHTML = '<option value="">Sin negocios disponibles</option>';
      document.getElementById('selected-business-meta').textContent = '';
      return;
    }

    flowContainer.classList.remove('hidden');
    emptyState.classList.add('hidden');

    bizSelect.innerHTML = activeBusinesses
      .map((b) => `<option value="${b.id}">${b.name} — ${b.address}</option>`)
      .join('');

    if (!selectedClientBusinessId || !activeBusinesses.some((b) => b.id === selectedClientBusinessId)) {
      selectedClientBusinessId = activeBusinesses[0].id;
    }
    bizSelect.value = selectedClientBusinessId;

    const dateInput = document.getElementById('booking-date-input');
    if (!dateInput.value) {
      dateInput.value = getTodayISO();
    }
    dateInput.min = getTodayISO();

    renderBusinessBookingDetails();
  }

  document.getElementById('client-business-select').addEventListener('change', (e) => {
    selectedClientBusinessId = e.target.value;
    selectedClientServiceId = null;
    selectedClientSlotTime = null;
    renderBusinessBookingDetails();
  });

  document.getElementById('booking-date-input').addEventListener('change', () => {
    selectedClientSlotTime = null;
    renderBusinessBookingDetails();
  });

  function renderBusinessBookingDetails() {
    const biz = db.businesses.find((b) => b.id === selectedClientBusinessId);
    if (!biz) return;

    document.getElementById('selected-business-meta').innerHTML = `
      <strong>${biz.address}</strong> • Tel: ${biz.phone}<br />
      <span>Portal: https://rendezvoir.com/${biz.slug}</span>
    `;

    // 1. Servicios activos del negocio
    const services = db.services.filter((s) => s.businessId === biz.id && s.status === 'Activo');
    const srvContainer = document.getElementById('client-services-list');

    if (services.length === 0) {
      srvContainer.innerHTML = '<p class="subtitle">Este negocio aún no tiene servicios publicados.</p>';
    } else {
      srvContainer.innerHTML = services
        .map(
          (s) => `
          <div class="service-select-card ${selectedClientServiceId === s.id ? 'selected' : ''}" data-srv-id="${s.id}">
            <div class="service-select-top">
              <strong>${s.name}</strong>
              <span>${formatCurrency(s.price)}</span>
            </div>
            <p>${s.description}</p>
            <span>Duración: ${s.duration} minutos</span>
          </div>`
        )
        .join('');

      srvContainer.querySelectorAll('.service-select-card').forEach((card) => {
        card.addEventListener('click', () => {
          selectedClientServiceId = card.dataset.srvId;
          renderBusinessBookingDetails();
        });
      });
    }

    // 2. Horarios con bloqueo en tiempo real (RF-09)
    const dateStr = document.getElementById('booking-date-input').value;
    const slots = generateTimeSlotsForDate(biz, dateStr);
    const slotsGrid = document.getElementById('booking-slots-grid');

    if (slots.length === 0) {
      slotsGrid.innerHTML = '<p class="subtitle" style="grid-column:1/-1;">El negocio no atiende en el día seleccionado.</p>';
    } else {
      slotsGrid.innerHTML = slots
        .map((slot) => {
          const isSelected = !slot.occupied && selectedClientSlotTime === slot.time;
          return `
            <button type="button"
              class="slot-btn ${slot.occupied ? 'occupied' : ''} ${isSelected ? 'selected' : ''}"
              data-time="${slot.time}"
              ${slot.occupied ? 'disabled' : ''}>
              <strong>${slot.time}</strong>
              <span class="slot-tag">${slot.occupied ? 'Ocupado' : isSelected ? 'Seleccionado' : 'Disponible'}</span>
            </button>`;
        })
        .join('');

      slotsGrid.querySelectorAll('.slot-btn:not(.occupied)').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedClientSlotTime = btn.dataset.time;
          renderBusinessBookingDetails();
        });
      });
    }

    // 3. Resumen de revisión
    const selectedSrv = services.find((s) => s.id === selectedClientServiceId);
    document.getElementById('rev-biz').textContent = biz.name;
    document.getElementById('rev-service').textContent = selectedSrv ? selectedSrv.name : 'Selecciona un servicio';
    document.getElementById('rev-datetime').textContent =
      dateStr && selectedClientSlotTime ? `${dateStr} • ${selectedClientSlotTime}` : 'Selecciona fecha y hora';
    document.getElementById('rev-price').textContent = selectedSrv ? formatCurrency(selectedSrv.price) : '$0';

    const canConfirm = Boolean(biz && selectedSrv && dateStr && selectedClientSlotTime);
    document.getElementById('btn-confirm-booking').disabled = !canConfirm;
  }

  // Confirmar Reserva y Generar Comprobante Visual (RF-08, RF-09, RF-10)
  document.getElementById('client-booking-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const clientUser = getCurrentClientUser();
    if (!clientUser) return;

    const biz = db.businesses.find((b) => b.id === selectedClientBusinessId);
    const service = db.services.find((s) => s.id === selectedClientServiceId);
    const date = document.getElementById('booking-date-input').value;
    const time = selectedClientSlotTime;
    const clientName = document.getElementById('book-cli-name').value.trim();
    const clientPhone = document.getElementById('book-cli-phone').value.trim();
    const notes = document.getElementById('book-cli-notes').value.trim();

    if (!biz || !service || !date || !time) return;

    // Doble verificación anti-colisión en tiempo real (RF-09)
    const alreadyTaken = db.appointments.some(
      (a) => a.businessId === biz.id && a.date === date && a.time === time && a.status !== 'Cancelado'
    );
    if (alreadyTaken) {
      showToast('Este horario acaba de ser ocupado por otro usuario. Elige otro horario.');
      selectedClientSlotTime = null;
      renderBusinessBookingDetails();
      return;
    }

    const apt = createAppointmentRecord({
      businessId: biz.id,
      clientUserId: clientUser.id,
      clientName,
      clientPhone,
      clientEmail: clientUser.email,
      service,
      date,
      time,
      notes,
      status: 'Confirmado'
    });

    // Mostrar Comprobante Visual de Reserva (RF-10)
    document.getElementById('receipt-details').innerHTML = `
      <div class="review-line"><span>Código de Reserva:</span><strong>${apt.code}</strong></div>
      <div class="review-line"><span>Negocio:</span><strong>${biz.name}</strong></div>
      <div class="review-line"><span>Servicio:</span><strong>${apt.serviceName}</strong></div>
      <div class="review-line"><span>Fecha y Hora:</span><strong>${apt.date} • ${apt.time}</strong></div>
      <div class="review-line"><span>Cliente:</span><strong>${apt.clientName} (${apt.clientPhone})</strong></div>
      <div class="review-line"><span>Valor:</span><strong>${formatCurrency(apt.price)}</strong></div>
      <div class="review-line"><span>Estado:</span><span class="status-pill status-Confirmado">Confirmado</span></div>
    `;

    selectedClientSlotTime = null;
    document.getElementById('book-cli-notes').value = '';
    renderBusinessBookingDetails();
    openModal('modal-receipt');
  });

  function renderClientAppointments() {
    const clientUser = getCurrentClientUser();
    if (!clientUser) return;

    const myApts = db.appointments
      .filter((a) => a.clientUserId === clientUser.id || a.clientEmail === clientUser.email)
      .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));

    const container = document.getElementById('client-appointments-list');
    if (myApts.length === 0) {
      container.innerHTML = '<div class="card"><p class="subtitle">Aún no tienes citas registradas. Ve a "Reservar Cita en Línea".</p></div>';
      return;
    }

    container.innerHTML = myApts
      .map((apt) => {
        const biz = db.businesses.find((b) => b.id === apt.businessId);
        const canCancel = apt.status === 'Confirmado' || apt.status === 'Pendiente';
        return `
          <div class="card">
            <div class="card-header">
              <strong>${apt.code} • ${biz ? biz.name : 'Negocio'}</strong>
              <span class="status-pill status-${apt.status}">${apt.status}</span>
            </div>
            <p><strong>${apt.serviceName}</strong> (${apt.duration} min)</p>
            <p class="subtitle">Fecha: ${apt.date} a las ${apt.time}</p>
            <p class="subtitle">Total: ${formatCurrency(apt.price)}</p>
            ${
              canCancel
                ? `<button type="button" class="btn btn-outline btn-sm mt-4 btn-client-cancel" data-id="${apt.id}">Cancelar Cita</button>`
                : ''
            }
          </div>`;
      })
      .join('');

    container.querySelectorAll('.btn-client-cancel').forEach((btn) => {
      btn.addEventListener('click', () => {
        const apt = db.appointments.find((a) => a.id === btn.dataset.id);
        if (!apt) return;
        apt.status = 'Cancelado';
        addNotification(
          apt.businessId,
          'Cita Cancelada por Cliente',
          `${apt.clientName} canceló su reserva ${apt.code} del ${apt.date} a las ${apt.time}. Horario liberado.`
        );
        saveDB();
        showToast('Cita cancelada. El horario quedó disponible nuevamente.');
        renderClientAppointments();
      });
    });
  }

  /* ==========================================================================
     8. GESTIÓN DE MODALES Y ARRANQUE INICIAL
     ========================================================================== */

  function openModal(modalId) {
    const backdrop = document.getElementById('modal-backdrop');
    backdrop.classList.remove('hidden');
    backdrop.querySelectorAll('.modal-card').forEach((m) => m.classList.add('hidden'));
    document.getElementById(modalId).classList.remove('hidden');
  }

  function closeAllModals() {
    document.getElementById('modal-backdrop').classList.add('hidden');
  }

  document.querySelectorAll('.btn-close-modal').forEach((btn) => {
    btn.addEventListener('click', closeAllModals);
  });

  document.getElementById('modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeAllModals();
  });

  // Inicialización de la aplicación
  routeBySession();
})();