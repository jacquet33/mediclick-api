/* Estudios para abrir: recepción carga los estudios del turno y el médico los ve antes de hacer pasar al paciente */
(function () {
  const e = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TIPOS = ['Laboratorio', 'Radiografía', 'Ecografía', 'Electrocardiograma', 'Tomografía / Resonancia', 'Otro estudio'];
  let pend = [], pedido = null;

  /** Hueco en cada turno (y en el encabezado del paciente): se completa solo con lo que haya cargado */
  window.lugarEstudios = (a) => (a.patient_id && ['doctor', 'staff'].includes(userType) && !['cancelled', 'no_show'].includes(a.status)
    ? `<span class="est-l" data-pac="${e(a.patient_id)}" data-turno="${e(a.id || '')}" data-nombre="${e(a.patient_name || '')}"></span>` : '');

  function pintar() {
    document.querySelectorAll('.est-l').forEach((el) => {
      const n = pend.filter((p) => (el.dataset.turno ? p.appointment_id === el.dataset.turno : p.patient_id === el.dataset.pac)).reduce((s, p) => s + p.n, 0);
      if (el.dataset.n === String(n)) return;
      el.dataset.n = n;
      if (userType === 'doctor') el.innerHTML = n ? `<button type="button" class="btn btn-sm est-b" data-est="ver">📎 ${n} estudio${n > 1 ? 's' : ''} para abrir</button>` : '';
      else el.innerHTML = `<button type="button" class="btn btn-sm btn-soft" data-est="cargar">📎 ${n ? `Estudios (${n})` : 'Cargar estudio'}</button>`;
    });
  }
  window.actualizarEstudios = async function () {
    if (!token || !['doctor', 'staff'].includes(userType)) return;
    if (!pedido) pedido = apiFetch('/api/v1/estudios/pendientes').then((r) => { pend = Array.isArray(r) ? r : []; }).catch(() => {}).finally(() => { pedido = null; });
    await pedido; pintar();
  };
  let espera;
  new MutationObserver(() => {
    if (!document.querySelector('.est-l:not([data-n])')) return;
    pintar(); clearTimeout(espera); espera = setTimeout(actualizarEstudios, 150);
  }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(() => { if (!document.hidden && document.querySelector('.est-l')) actualizarEstudios(); }, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && document.querySelector('.est-l')) actualizarEstudios(); });

  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-est]'); if (!b) return;
    ev.stopPropagation(); const l = b.closest('.est-l').dataset;
    (b.dataset.est === 'ver' ? ver : cargar)(l.pac, l.turno, l.nombre);
  }, true);

  function hoja(ancho) {
    const back = document.createElement('div'); back.className = 'ag-back';
    back.innerHTML = `<div class="ag-sheet" role="dialog" aria-modal="true" style="max-width:${ancho}px"><div class="spinner" style="margin:30px auto"></div></div>`;
    document.body.appendChild(back);
    const cerrar = () => { back.remove(); actualizarEstudios(); };
    back.onclick = (ev) => { if (ev.target === back) cerrar(); };
    return { s: back.firstElementChild, cerrar };
  }
  const cabeza = (t, sub) => `<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px"><div><h2 style="margin:0">${t}</h2><p class="muted" style="margin:2px 0 14px">${sub}</p></div><button type="button" class="btn btn-sm btn-outline" data-x aria-label="Cerrar" style="width:auto">✕</button></div>`;
  const base = (pac) => `/api/v1/patients/${pac}/documents`;

  // ─── Médico: ver lo que cargó recepción ───
  async function ver(pac, turno, nombre) {
    const { s, cerrar } = hoja(860);
    try {
      const docs = (await apiFetch(base(pac))).filter((d) => d.uploaded_by_type === 'staff' && (turno ? d.appointment_id === turno : !d.seen_at));
      s.innerHTML = cabeza('Estudios para abrir', e(nombre)) + `<div id="estLista"></div><div id="estVista"></div>`;
      s.querySelector('[data-x]').onclick = cerrar;
      const lista = s.querySelector('#estLista'), vista = s.querySelector('#estVista');
      const fila = () => {
        lista.innerHTML = docs.map((d, i) => `<div class="doc-row"><div class="doc-ic">${d.mime_type === 'application/pdf' ? '📄' : '🖼️'}</div>
          <div style="flex:1;min-width:0"><b>${e(d.title)}</b><small>${d.seen_at ? 'Abierto' : '<b style="color:#8A5200">Sin abrir</b>'}${d.autor ? ' · lo cargó ' + e(d.autor) : ''}</small></div>
          <button type="button" class="btn btn-sm ${d.seen_at ? 'btn-soft' : 'btn-primary'}" style="width:auto" data-i="${i}">Abrir</button></div>`).join('') || '<p class="muted">No quedan estudios sin abrir.</p>';
      };
      fila();
      lista.onclick = async (ev) => {
        const b = ev.target.closest('[data-i]'); if (!b) return;
        const d = docs[+b.dataset.i], pdf = !/^image\/(jpeg|png|webp)$/.test(d.mime_type || '');
        const w = pdf ? window.open('', '_blank') : null; b.disabled = true;
        try {
          const blob = await apiBlob(`${base(pac)}/${d.id}/file`);
          if (pdf) { const u = URL.createObjectURL(blob); if (w) w.location = u; else window.open(u, '_blank'); setTimeout(() => URL.revokeObjectURL(u), 120000); }
          else {
            const u = await new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsDataURL(blob); });
            vista.innerHTML = `<figure style="margin:14px 0 0"><img src="${u}" alt="${e(d.title)}" style="width:100%;border-radius:12px;display:block"><figcaption class="muted" style="font-size:12px;margin-top:6px">${e(d.title)}</figcaption></figure>`;
            vista.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          }
          d.seen_at = d.seen_at || new Date().toISOString(); fila(); actualizarEstudios();
        } catch (x) { if (w) w.close(); b.disabled = false; vista.innerHTML = `<p class="error">${e(x.message)}</p>`; }
      };
    } catch (x) { s.innerHTML = cabeza('Estudios para abrir', '') + `<p class="error">${e(x.message)}</p>`; s.querySelector('[data-x]').onclick = cerrar; }
  }

  // Las fotos del celular pesan mucho: se achican sin perder lectura. PDF y HEIC van como están.
  async function preparar(f) {
    if (/^image\/(jpeg|png|webp)$/.test(f.type) && f.size > 1.5 * 1024 * 1024) {
      try {
        const im = await createImageBitmap(f), k = Math.min(1, 2400 / Math.max(im.width, im.height)), c = document.createElement('canvas');
        c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        return c.toDataURL('image/jpeg', 0.88);
      } catch { /* se manda el original */ }
    }
    if (f.size > 7 * 1024 * 1024) throw new Error(`${f.name}: supera 7 MB`);
    return new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ko(new Error('No se pudo leer ' + f.name)); r.readAsDataURL(f); });
  }

  // ─── Recepción: cargar ───
  async function cargar(pac, turno, nombre) {
    const { s, cerrar } = hoja(520); let tipo = TIPOS[0];
    s.innerHTML = cabeza('Cargar estudio', e(nombre)) + `
      <div class="field"><label>¿Qué es?</label><div class="chips" id="estTipo">${TIPOS.map((t, i) => `<button type="button" class="chip ${i ? '' : 'active'}" data-t="${e(t)}">${e(t)}</button>`).join('')}</div></div>
      <label class="est-zona"><input type="file" id="estFile" multiple accept="application/pdf,image/*"><b>Elegir archivos o sacar foto</b><small>PDF o imagen, hasta 7 MB cada uno</small></label>
      <p id="estMsg" role="status" style="min-height:20px;margin:10px 0;font-size:14px"></p>
      <div id="estProp"></div>`;
    s.querySelector('[data-x]').onclick = cerrar;
    const msg = s.querySelector('#estMsg'), inp = s.querySelector('#estFile');
    s.querySelector('#estTipo').onclick = (ev) => { const b = ev.target.closest('.chip'); if (!b) return; tipo = b.dataset.t; s.querySelectorAll('#estTipo .chip').forEach((c) => c.classList.toggle('active', c === b)); };
    async function propios() {
      const d = (await apiFetch(base(pac)).catch(() => [])).filter((x) => x.appointment_id === turno), box = s.querySelector('#estProp');
      box.innerHTML = d.length ? `<div class="card-title" style="margin-top:6px">Cargados hoy</div>` + d.map((x) => `<div class="doc-row"><div class="doc-ic">${x.mime_type === 'application/pdf' ? '📄' : '🖼️'}</div>
        <div style="flex:1;min-width:0"><b>${e(x.title)}</b><small>${x.seen_at ? '✓ El médico ya lo abrió' : 'El médico todavía no lo abrió'}</small></div>
        ${x.seen_at ? '' : `<button type="button" class="btn btn-sm btn-no" style="width:auto" data-q="${x.id}">Quitar</button>`}</div>`).join('') : '';
      box.onclick = async (ev) => {
        const b = ev.target.closest('[data-q]'); if (!b) return;
        if (!confirm(`¿Quitar este estudio de ${nombre}?`)) return;
        try { await apiFetch(`${base(pac)}/${b.dataset.q}`, { method: 'DELETE', body: { reason: 'Cargado por error en recepción' } }); await propios(); actualizarEstudios(); } catch (x) { msg.textContent = x.message; msg.style.color = 'var(--danger)'; }
      };
    }
    propios();
    inp.onchange = async () => {
      const fs = [...inp.files]; if (!fs.length) return;
      inp.disabled = true; let n = 0; msg.style.color = '';
      try {
        for (const f of fs) {
          msg.textContent = `Subiendo ${n + 1} de ${fs.length}…`;
          await apiFetch(base(pac), { method: 'POST', body: { appointmentId: turno, title: tipo, kind: /Radio|Eco|Tomo/.test(tipo) ? 'imagen' : 'estudio', fileName: f.name, dataUrl: await preparar(f) } }); n++;
        }
        msg.textContent = `✓ ${n > 1 ? n + ' archivos cargados. El médico ya los puede abrir.' : 'Estudio cargado. El médico ya lo puede abrir.'}`; msg.style.color = '#1B7F4B';
      } catch (x) { msg.textContent = (n ? `Se cargaron ${n}. ` : '') + x.message; msg.style.color = 'var(--danger)'; }
      inp.disabled = false; inp.value = ''; propios(); actualizarEstudios();
    };
  }

  const st = document.createElement('style');
  st.textContent = `.est-l:empty{display:none}.est-l{display:inline-flex}.est-l .btn{width:auto}@media(max-width:640px){.queue-item:has(.est-l){flex-wrap:wrap}.queue-item .est-l{order:9;width:100%}.queue-item .est-l .btn{flex:1}}.est-b{background:#FFE9C7!important;color:#6B3F00!important;font-weight:700}
    .est-zona{display:block;border:2px dashed #9FB2CC;border-radius:14px;padding:24px 16px;text-align:center;cursor:pointer;background:#F7FAFE}.est-zona b{display:block;color:var(--deep,#1E3A5F);font-size:16px}.est-zona small{color:#4E5A6E}
    .est-zona input{position:absolute;opacity:0;width:1px;height:1px}.est-zona:focus-within{outline:3px solid #2E7BC4;outline-offset:2px}`;
  document.head.appendChild(st);
})();
