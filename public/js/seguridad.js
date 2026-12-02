// Seguridad del portal (Disp. 1/2025 DNSISA): doble factor para recetar, cierre por inactividad,
// política de contraseñas y recuperación de contraseña.
(function () {
  const e = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SF_KEY = 'trm_sf';
  const HASH_INICIAL = location.hash || '';  // se lee antes de que el portal limpie el hash
  const INACTIVIDAD_MIN = 30;

  // ── Sesión de prescripción (header X-Segundo-Factor) ─────────
  window.sesionSegundoFactor = () => { try { return sessionStorage.getItem(SF_KEY) || ''; } catch { return ''; } };
  const guardarSF = (v) => { try { v ? sessionStorage.setItem(SF_KEY, v) : sessionStorage.removeItem(SF_KEY); } catch {} };

  function modal(html) {
    const ov = document.createElement('div');
    ov.className = 'sf-ov';
    ov.setAttribute('role', 'dialog');
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(15,30,20,.45);display:flex;align-items:center;justify-content:center;z-index:9999;padding:16px';
    ov.innerHTML = `<div class="card" style="max-width:420px;width:100%;border-radius:18px;padding:22px;margin:0">${html}</div>`;
    document.body.appendChild(ov);
    return ov;
  }

  let pendiente = null;
  /** Pide el código (app de autenticación o mail). Resuelve true si quedó verificado. */
  window.pedirSegundoFactor = function () {
    if (pendiente) return pendiente;
    pendiente = new Promise(async (resolve) => {
      let est = {};
      try { est = await apiFetch('/api/v1/segundo-factor'); } catch {}
      const ov = modal(`
        <div style="font-size:34px;text-align:center">🔐</div>
        <h2 style="text-align:center;margin:6px 0 4px;font-size:19px">Confirmá que sos vos</h2>
        <p class="muted" id="sfTxt" style="text-align:center;font-size:13px;margin-bottom:14px">${est.totpActivo ? 'Ingresá el código de 6 números de tu app de autenticación.' : `Te mandamos un código a <b>${e(est.email || 'tu email')}</b>.`}</p>
        <div class="field"><label for="sfCod">Código</label><input id="sfCod" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" style="font-size:24px;letter-spacing:8px;text-align:center"></div>
        <p id="sfErr" class="error hidden"></p>
        <button class="btn btn-primary" id="sfOk" style="width:100%">Confirmar</button>
        <div class="flex" style="justify-content:space-between;margin-top:10px;font-size:12px">
          <a href="#" id="sfMail" style="color:var(--primary)">${est.totpActivo ? 'Mandame un código por mail' : 'Reenviar código'}</a>
          <a href="#" id="sfCancel" style="color:var(--muted)">Cancelar</a></div>
        <p class="muted" style="font-size:11px;margin-top:12px;text-align:center">La sesión para recetar se cierra sola tras ${est.inactividadMin || INACTIVIDAD_MIN} minutos sin uso.</p>`);
      const cod = ov.querySelector('#sfCod'), err = ov.querySelector('#sfErr'), ok = ov.querySelector('#sfOk');
      const fin = (v) => { ov.remove(); pendiente = null; resolve(v); };
      const mandar = async () => {
        err.classList.add('hidden');
        try { await apiFetch('/api/v1/segundo-factor/codigo', { method: 'POST' }); ov.querySelector('#sfTxt').innerHTML = `Te mandamos un código a <b>${e(est.email || 'tu email')}</b>. Vale 10 minutos.`; }
        catch (x) { err.textContent = x.message; err.classList.remove('hidden'); }
      };
      if (!est.totpActivo) mandar();
      ov.querySelector('#sfMail').onclick = (ev) => { ev.preventDefault(); mandar(); cod.focus(); };
      ov.querySelector('#sfCancel').onclick = (ev) => { ev.preventDefault(); fin(false); };
      const verificar = async () => {
        const c = cod.value.replace(/\D/g, '');
        if (c.length !== 6) { err.textContent = 'El código tiene 6 números'; err.classList.remove('hidden'); return; }
        ok.disabled = true; ok.textContent = 'Verificando…';
        try {
          const r = await apiFetch('/api/v1/segundo-factor/verificar', { method: 'POST', body: { codigo: c } });
          guardarSF(r.sesion); fin(true);
        } catch (x) { err.textContent = x.message; err.classList.remove('hidden'); ok.disabled = false; ok.textContent = 'Confirmar'; }
      };
      ok.onclick = verificar;
      cod.oninput = () => { cod.value = cod.value.replace(/\D/g, '').slice(0, 6); if (cod.value.length === 6) verificar(); };
      setTimeout(() => cod.focus(), 50);
    });
    return pendiente;
  };

  // ── Cierre de sesión por inactividad ─────────────────────────
  let ultimo = Date.now(), aviso = null;
  const actividad = () => { ultimo = Date.now(); if (aviso) { aviso.remove(); aviso = null; } };
  ['mousemove', 'keydown', 'click', 'touchstart', 'scroll'].forEach((ev) => window.addEventListener(ev, actividad, { passive: true }));
  setInterval(() => {
    if (typeof token === 'undefined' || !token) return;
    const min = (Date.now() - ultimo) / 60000;
    if (min >= INACTIVIDAD_MIN) { window.cerrarSesionSegura(true); return; }
    if (min >= INACTIVIDAD_MIN - 2 && !aviso) {
      aviso = document.createElement('div');
      aviso.style.cssText = 'position:fixed;bottom:18px;left:50%;transform:translateX(-50%);background:#1B2A20;color:#fff;padding:12px 18px;border-radius:12px;z-index:9999;font-size:14px;box-shadow:0 8px 24px rgba(0,0,0,.2)';
      aviso.textContent = 'Por seguridad, tu sesión se cierra en 2 minutos sin actividad. Mové el mouse para seguir.';
      document.body.appendChild(aviso);
    }
  }, 20000);

  window.cerrarSesionSegura = async function (porInactividad) {
    const sf = window.sesionSegundoFactor();
    try {
      if (sf) await fetch(API + '/api/v1/segundo-factor/cerrar', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'x-segundo-factor': sf } });
      await fetch(API + '/api/v1/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
    } catch {}
    guardarSF('');
    if (porInactividad) { try { sessionStorage.setItem('trm_inactividad', '1'); } catch {} }
    window.logout();
  };

  // ── Cambio de contraseña ─────────────────────────────────────
  window.cambiarClave = function (obligatorio) {
    const ov = modal(`
      <h2 style="font-size:19px;margin-bottom:6px">${obligatorio ? 'Actualizá tu contraseña' : 'Cambiar contraseña'}</h2>
      <p class="muted" style="font-size:13px;margin-bottom:12px">${obligatorio ? 'Por las nuevas normas de seguridad de la receta electrónica, tu contraseña tiene que tener ' : 'Tiene que tener '}al menos 10 caracteres, con mayúscula, minúscula, número y símbolo.</p>
      <div class="field"><label>Contraseña actual</label><input id="ccAct" type="password" autocomplete="current-password"></div>
      <div class="field"><label>Contraseña nueva</label><input id="ccNueva" type="password" autocomplete="new-password" placeholder="${e(window.CLAVE_AYUDA || '')}"></div>
      <div class="field"><label>Repetila</label><input id="ccRep" type="password" autocomplete="new-password"></div>
      <p id="ccErr" class="error hidden"></p>
      <button class="btn btn-primary" id="ccOk" style="width:100%">Guardar</button>
      ${obligatorio ? '<button class="btn btn-outline mt-8" id="ccLuego" style="width:100%">Más tarde (no vas a poder recetar)</button>' : '<button class="btn btn-outline mt-8" id="ccLuego" style="width:100%">Cancelar</button>'}`);
    const err = ov.querySelector('#ccErr');
    ov.querySelector('#ccLuego').onclick = () => ov.remove();
    ov.querySelector('#ccOk').onclick = async () => {
      const act = ov.querySelector('#ccAct').value, nueva = ov.querySelector('#ccNueva').value, rep = ov.querySelector('#ccRep').value;
      const p = window.problemaClave(nueva) || (nueva !== rep ? 'Las contraseñas nuevas no coinciden' : '');
      if (p) { err.textContent = p; err.classList.remove('hidden'); return; }
      try {
        await apiFetch('/api/v1/auth/change-password', { method: 'POST', body: { currentPassword: act, newPassword: nueva } });
        ov.remove();
        alert('✅ Contraseña actualizada. Ingresá de nuevo con la contraseña nueva.');
        window.logout();
      } catch (x) { err.textContent = x.message; err.classList.remove('hidden'); }
    };
  };

  // ── Recuperar contraseña ─────────────────────────────────────
  window.olvideClave = function () {
    const ov = modal(`
      <h2 style="font-size:19px;margin-bottom:6px">Recuperar contraseña</h2>
      <p class="muted" style="font-size:13px;margin-bottom:12px">Te mandamos un enlace para elegir una contraseña nueva.</p>
      <div class="field"><label>Email de tu cuenta</label><input id="ocEm" type="email" autocomplete="username" value="${e(document.getElementById('loginEmail')?.value || '')}"></div>
      <p id="ocMsg" class="muted hidden" style="font-size:13px"></p>
      <button class="btn btn-primary" id="ocOk" style="width:100%">Mandar enlace</button>
      <button class="btn btn-outline mt-8" id="ocX" style="width:100%">Volver</button>`);
    ov.querySelector('#ocX').onclick = () => ov.remove();
    ov.querySelector('#ocOk').onclick = async (ev) => {
      const em = ov.querySelector('#ocEm').value.trim(); if (!em.includes('@')) return;
      ev.target.disabled = true;
      const r = await fetch(API + '/api/v1/auth/forgot-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: em }) }).then((x) => x.json()).catch(() => ({}));
      const m = ov.querySelector('#ocMsg'); m.textContent = r.message || 'Listo. Revisá tu email.'; m.classList.remove('hidden');
    };
  };

  function nuevaClaveDesdeEnlace(tk) {
    const ov = modal(`
      <h2 style="font-size:19px;margin-bottom:6px">Elegí tu contraseña nueva</h2>
      <p class="muted" style="font-size:13px;margin-bottom:12px">Al menos 10 caracteres, con mayúscula, minúscula, número y símbolo.</p>
      <div class="field"><label>Contraseña nueva</label><input id="ncA" type="password" autocomplete="new-password"></div>
      <div class="field"><label>Repetila</label><input id="ncB" type="password" autocomplete="new-password"></div>
      <p id="ncErr" class="error hidden"></p>
      <button class="btn btn-primary" id="ncOk" style="width:100%">Guardar</button>`);
    const err = ov.querySelector('#ncErr');
    ov.querySelector('#ncOk').onclick = async () => {
      const a = ov.querySelector('#ncA').value, b = ov.querySelector('#ncB').value;
      const p = window.problemaClave(a) || (a !== b ? 'Las contraseñas no coinciden' : '');
      if (p) { err.textContent = p; err.classList.remove('hidden'); return; }
      const r = await fetch(API + '/api/v1/auth/reset-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: tk, password: a }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { err.textContent = d.message || 'No se pudo cambiar'; err.classList.remove('hidden'); return; }
      ov.remove(); history.replaceState(null, '', location.pathname);
      alert('✅ ' + (d.message || 'Contraseña actualizada'));
    };
  }

  // ── Página de seguridad (médicos) ────────────────────────────
  window.loadSeguridad = async function () {
    const m = document.getElementById('mainContent');
    m.innerHTML = '<div class="spinner"></div>';
    const est = await apiFetch('/api/v1/segundo-factor').catch(() => ({}));
    m.innerHTML = `<div class="topbar"><h1>Seguridad</h1></div>
      <div class="card"><div class="card-title">🔐 Doble factor para recetar</div>
        <p style="font-size:14px;margin-bottom:10px">Antes de emitir recetas te pedimos un código, como exige el Ministerio de Salud. Por defecto llega a tu email (${e(est.email || '')}); con una app de autenticación es más rápido y funciona sin conexión.</p>
        <div id="totpBox">${est.totpActivo
          ? `<p><span class="badge-sm confirmed">✓ App de autenticación activada</span></p><button class="btn btn-sm btn-outline mt-8" id="totpOff">Desactivar app de autenticación</button>`
          : `<button class="btn btn-sm btn-primary" id="totpOn">Usar una app de autenticación</button><p class="muted" style="font-size:12px;margin-top:6px">Google Authenticator, Microsoft Authenticator, 1Password u otra compatible.</p>`}</div>
        <p class="muted" style="font-size:12px;margin-top:12px">${est.sesionActiva ? '🟢 Tenés una sesión para recetar abierta en este navegador.' : 'No tenés una sesión para recetar abierta.'} Se cierra sola tras ${est.inactividadMin || INACTIVIDAD_MIN} minutos sin uso.</p>
      </div>
      <div class="card"><div class="card-title">🔑 Contraseña</div>
        <p style="font-size:14px">Tiene que tener al menos 10 caracteres, con mayúscula, minúscula, número y símbolo.</p>
        <button class="btn btn-sm btn-soft mt-8" onclick="cambiarClave(false)">Cambiar contraseña</button></div>
      <div class="card"><div class="card-title">⏱️ Cierre automático</div>
        <p style="font-size:14px">Si no usás el portal durante ${INACTIVIDAD_MIN} minutos, la sesión se cierra sola. Todo lo que hacés con recetas queda en un registro de actividad que no se puede modificar.</p></div>`;
    const on = document.getElementById('totpOn');
    if (on) on.onclick = async () => {
      try {
        const r = await apiFetch('/api/v1/segundo-factor/totp/iniciar', { method: 'POST' });
        document.getElementById('totpBox').innerHTML = `
          <ol style="font-size:14px;padding-left:18px;line-height:1.6"><li>Abrí la app de autenticación y escaneá este código.</li><li>Escribí el número de 6 dígitos que te muestra.</li></ol>
          ${r.qr ? `<img src="${r.qr}" alt="Código QR para la app de autenticación" width="200" height="200" style="display:block;margin:10px 0;border-radius:12px;border:1px solid #DCE6DA">` : ''}
          <p class="muted" style="font-size:12px">¿No podés escanear? Cargá esta clave a mano: <code style="font-size:13px">${e(r.secreto)}</code></p>
          <div class="field" style="max-width:220px;margin-top:8px"><label>Código de la app</label><input id="totpCod" inputmode="numeric" maxlength="6" placeholder="000000" style="letter-spacing:6px;font-size:20px"></div>
          <p id="totpErr" class="error hidden"></p><button class="btn btn-sm btn-primary" id="totpAct">Activar</button>`;
        document.getElementById('totpAct').onclick = async () => {
          try { await apiFetch('/api/v1/segundo-factor/totp/activar', { method: 'POST', body: { codigo: document.getElementById('totpCod').value } }); window.loadSeguridad(); }
          catch (x) { const er = document.getElementById('totpErr'); er.textContent = x.message; er.classList.remove('hidden'); }
        };
      } catch (x) { alert(x.message); }
    };
    const off = document.getElementById('totpOff');
    if (off) off.onclick = async () => {
      const c = prompt('Para desactivarla, escribí el código actual de la app:'); if (!c) return;
      try { await apiFetch('/api/v1/segundo-factor/totp/desactivar', { method: 'POST', body: { codigo: c } }); window.loadSeguridad(); } catch (x) { alert(x.message); }
    };
  };

  // ── Al cargar ────────────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', () => {
    fetch('/api/v1/public/config').then((r) => r.json()).then((c) => {
      if (c.entorno !== 'fiscalizacion') return;
      const b = document.createElement('div');
      b.setAttribute('role', 'note');
      b.style.cssText = 'position:sticky;top:0;z-index:9998;background:#D9A93B;color:#1B2A20;text-align:center;font:600 13px system-ui,sans-serif;padding:7px 10px';
      b.textContent = 'ENTORNO DE FISCALIZACIÓN — datos ficticios. Las recetas emitidas acá no son válidas para dispensar.';
      document.body.prepend(b);
    }).catch(() => {});
    const h = HASH_INICIAL;
    if (h.startsWith('#nueva-clave=')) nuevaClaveDesdeEnlace(h.slice('#nueva-clave='.length));
    try { if (sessionStorage.getItem('trm_inactividad')) { sessionStorage.removeItem('trm_inactividad'); const le = document.getElementById('loginError'); if (le) { le.textContent = 'Cerramos tu sesión por inactividad. Ingresá de nuevo.'; le.classList.remove('hidden'); } } } catch {}
  });
})();
