/* Seguimiento post-consulta: cerrar consulta con resumen por WhatsApp, alertas y métricas */
(function () {
  const $ = (id) => document.getElementById(id);
  const e = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const masDias = (n) => { const d = new Date(Date.now() - 3 * 3600e3 + n * 86400000); return d.toISOString().slice(0, 10); };
  const CONTROLES = [['', 'Sin control'], ['estudios', '🧪 Con los estudios hechos'], [30, '1 mes'], [90, '3 meses'], [180, '6 meses'], [365, '1 año']];

  /**
   * Hoja "Cerrar consulta". opts: { prefill: {loQueVimos}, onDone: fn, nombre }
   */
  window.abrirCierreConsulta = async function (apptId, opts = {}) {
    const back = document.createElement('div');
    back.className = 'ag-back';
    back.innerHTML = '<div class="ag-sheet" role="dialog" aria-modal="true" style="max-width:520px"><div class="spinner" style="margin:30px auto"></div></div>';
    document.body.appendChild(back);
    const sheet = back.firstElementChild;
    const cerrar = (hecho) => { back.remove(); if (opts.onDone) opts.onDone(hecho); };
    back.onclick = (ev) => { if (ev.target === back) cerrar(false); };

    let d;
    try { d = await apiFetch(`/api/v1/seguimiento/turno/${apptId}`); }
    catch (err) { sheet.innerHTML = `<p class="error">${e(err.message)}</p><button class="btn btn-outline" style="margin-top:12px">Cerrar</button>`; sheet.querySelector('button').onclick = () => cerrar(false); return; }

    const s = d.seguimiento || {};
    const yaEnviado = !!s.resumen_enviado_at;
    const puedeEnviar = d.config.whatsappConectado && d.config.activo !== false;
    let control = s.control_fecha || '';
    let conEstudios = s.control_fecha ? false : (s.id ? !!s.control_con_estudios : !!opts.prefill?.estudios);
    const chipActivo = (v) => (v === 'estudios' ? conEstudios : v === '' ? !control && !conEstudios : !conEstudios && control === masDias(v));

    sheet.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <span class="pill" style="background:var(--success);color:#fff">Cerrar consulta</span>
        <button class="btn btn-sm btn-outline" data-x aria-label="Cerrar">✕</button></div>
      <h2>${e(d.paciente || opts.nombre || 'Paciente')}</h2>
      <p class="muted" style="margin-bottom:14px">El paciente recibe por WhatsApp un aviso con un link al resumen. Los datos de salud no van en el mensaje.</p>
      <div class="field"><label>Lo que vimos</label><textarea id="csVimos" rows="3" maxlength="2000" placeholder="Ej.: Control de presión. Valores en rango, buena evolución.">${e(s.lo_que_vimos || opts.prefill?.loQueVimos || '')}</textarea></div>
      <div class="field"><label>Indicaciones <small class="muted">· es lo que le llega al paciente</small></label><textarea id="csInd" rows="4" maxlength="3000" placeholder="Ej.: Seguir con enalapril 10 mg cada 12 h. Caminar 30 min por día. Volver antes si hay dolor de cabeza fuerte.">${e(s.indicaciones || opts.prefill?.indicaciones || '')}</textarea></div>
      <div class="field"><label>Próximo control</label>
        <div class="chips" id="csChips" style="margin-bottom:8px">${CONTROLES.map(([v, t]) => `<button type="button" class="chip ${chipActivo(v) ? 'active' : ''}" data-v="${v}">${t}</button>`).join('')}</div>
        <input type="date" id="csFecha" value="${e(control)}" min="${masDias(1)}" style="${conEstudios ? 'display:none' : ''}">
        <div id="csEst" style="${conEstudios ? '' : 'display:none'}">
          <input id="csEstTxt" value="${e(s.control_estudios || opts.prefill?.estudios || '')}" placeholder="Qué estudios (ej.: laboratorio, ecografía abdominal)" maxlength="500" style="margin-bottom:6px">
          <select id="csEstDias"><option value="7">Recordarle a los 7 días</option><option value="15" selected>Recordarle a los 15 días</option><option value="30">Recordarle a los 30 días</option></select>
          <small class="muted" style="display:block;margin-top:4px">El paciente ve "Cuando tengas los resultados, reservá tu turno" con el botón para reservar.</small></div></div>
      <div class="field"><label>Avisarme si no vuelve</label><select id="csRec"><option value="">No</option><option value="30">Si en 1 mes no volvió ni escribió</option><option value="60">Si en 2 meses no volvió</option><option value="90">Si en 3 meses no volvió</option><option value="180">Si en 6 meses no volvió</option></select></div>
      <div id="csWa" style="border:1.5px solid #E3E8F1;border-radius:14px;padding:12px 14px;margin:6px 0 14px;background:#FAFBFD"></div>
      <p id="csErr" class="error" style="min-height:0;margin-bottom:8px"></p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-outline" id="csSolo" style="flex:1">Solo finalizar</button>
        <button class="btn btn-primary" id="csOk" style="flex:2">${yaEnviado ? 'Guardar cambios' : opts.status === 'completed' && s.id  ? 'Guardar y enviar' : puedeEnviar && d.envio === 'manual' ? 'Finalizar y abrir WhatsApp' : 'Finalizar y enviar'}</button>
      </div>`;
    sheet.querySelector('[data-x]').onclick = () => cerrar(false);

    const wa = $('csWa');
    const tel = d.telefono ? e(d.telefono) : '';
    if (yaEnviado) {
      wa.innerHTML = `<b>✅ Resumen enviado</b>${s.visto_at ? ' · el paciente ya lo abrió' : ''}<p class="muted" style="font-size:12px;margin-top:4px">Si cambiás el texto, el link muestra la versión nueva.</p>`;
    } else if (!puedeEnviar) {
      wa.innerHTML = d.config.whatsappConectado
        ? `<b>El seguimiento por WhatsApp está desactivado</b><p class="muted" style="font-size:12px;margin-top:4px">Se activa en Configuración → Seguimiento de pacientes.</p>`
        : `<b>Conectá tu WhatsApp Business para enviar el resumen</b><p class="muted" style="font-size:12px;margin-top:4px">En Configuración → Tu WhatsApp Business. Mientras tanto podés guardar el resumen.</p>`;
    } else {
      wa.innerHTML = `
        <label style="display:flex;gap:10px;align-items:flex-start;font-size:14px;cursor:pointer"><input type="checkbox" id="csEnviar" checked style="width:20px;height:20px;accent-color:var(--primary);flex-shrink:0;margin-top:1px">
          <span><b>Enviar por WhatsApp</b> al <input id="csTel" value="${tel}" placeholder="Celular" style="border:none;border-bottom:1.5px dashed #C9D3CE;background:none;font:inherit;font-weight:600;width:150px;padding:0 2px">
          ${d.envio ? `<small data-costo="${e(d.envio)}" style="display:block;font-weight:600;margin:4px 0;color:${d.envio === 'gratis' ? '#1B7F4B' : '#9A5B00'}">${{
            gratis: '✓ Sale solo y sin costo: el paciente escribió en las últimas 24 hs.',
            manual: 'No hay un chat iniciado con el paciente en las últimas 24 hs. Para que no tenga costo, al finalizar se abre WhatsApp con el mensaje listo y lo enviás vos.',
            pago: '⚠️ Este envío tendrá un costo (Meta cobra unos US$ 0,03) porque no hay un chat iniciado con el paciente en las últimas 24 hs.' }[d.envio] || ''}</small>` : ''}
          <small class="muted" style="display:block">Resumen hoy · “¿Cómo seguís?” a los ${d.config.seguimientoDias} días · aviso ${d.config.controlAvisoDias} días antes del control</small></span></label>
        ${d.consentimiento ? `<p class="muted" style="font-size:12px;margin:8px 0 0 30px">✓ El paciente aceptó recibirlo ${d.consentimientoOrigen === 'reserva' ? 'al reservar el turno' : 'en el consultorio'}.</p>`
          : `<label style="display:flex;gap:10px;align-items:flex-start;font-size:13px;margin-top:10px;cursor:pointer"><input type="checkbox" id="csConsent" style="width:18px;height:18px;accent-color:var(--primary);flex-shrink:0;margin-top:1px">
              <span>El paciente aceptó recibir el resumen, las indicaciones y el seguimiento por WhatsApp. <small class="muted" style="display:block">Queda registrado (Ley 25.326, datos de salud). Puede darse de baja respondiendo BAJA.</small></span></label>`}`;
    }

    $('csChips').onclick = (ev) => {
      const b = ev.target.closest('.chip'); if (!b) return;
      conEstudios = b.dataset.v === 'estudios';
      control = !conEstudios && b.dataset.v ? masDias(+b.dataset.v) : '';
      $('csFecha').value = control;
      $('csFecha').style.display = conEstudios ? 'none' : ''; $('csEst').style.display = conEstudios ? '' : 'none';
      $('csChips').querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === b));
    };
    $('csFecha').onchange = () => { control = $('csFecha').value; conEstudios = false; $('csChips').querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', chipActivo(c.dataset.v ? +c.dataset.v : ''))); };

    const guardar = async (enviarResumen) => {
      const err = $('csErr'); err.textContent = '';
      const body = {
        loQueVimos: $('csVimos').value, indicaciones: $('csInd').value, controlFecha: conEstudios ? null : ($('csFecha').value || null),
        controlConEstudios: conEstudios, estudios: conEstudios ? $('csEstTxt').value : null, estudiosDias: conEstudios ? +$('csEstDias').value : null,
        enviar: !yaEnviado && enviarResumen && puedeEnviar && !!$('csEnviar')?.checked,
        consentimiento: !!$('csConsent')?.checked, telefono: $('csTel')?.value || undefined, recordarEnDias: +$('csRec').value || null,
      };
      if (yaEnviado) body.enviar = false;
      if (body.enviar && !d.consentimiento && !body.consentimiento) { err.textContent = 'Marcá que el paciente aceptó recibirlo por WhatsApp, o desmarcá “Enviar por WhatsApp”.'; return; }
      const vacio = !body.loQueVimos.trim() && !body.indicaciones.trim() && !body.controlFecha && !body.controlConEstudios;
      const ok = $('csOk'), solo = $('csSolo');
      ok.disabled = solo.disabled = true;
      // La ventana se abre en el mismo toque (si no, el navegador la bloquea) y después se le pone el chat del paciente
      const chat = body.enviar && d.envio === 'manual' && !vacio ? window.open('', '_blank') : null;
      const cerrarChat = () => { try { chat && chat.close(); } catch {} };
      try {
        if (!enviarResumen && vacio) {
          if (!['completed'].includes(opts.status)) await apiFetch(`/api/v1/appointments/${apptId}/status`, { method: 'PUT', body: { status: 'completed' } }).catch((x) => { if (!/transici|completed/i.test(x.message)) throw x; });
          return cerrar(true);
        }
        if (vacio) { err.textContent = 'Completá al menos un campo, o tocá “Solo finalizar”.'; ok.disabled = solo.disabled = false; return; }
        const r = await apiFetch(`/api/v1/seguimiento/turno/${apptId}`, { method: 'POST', body });
        if (!(body.enviar && !r.resumenEnviado && r.manual)) cerrarChat();
        if (body.enviar && !r.resumenEnviado) {
          const m = r.manual;
          if (m && chat && !chat.closed) { try { chat.opener = null; chat.location.href = `https://wa.me/${m.telefono}?text=${encodeURIComponent(m.texto)}`; } catch {} }
          sheet.innerHTML = m
            ? `<h2>Falta enviarlo</h2><p class="muted" style="margin:8px 0 14px">La consulta y las indicaciones quedaron guardadas. ${chat ? 'Se abrió WhatsApp con el mensaje escrito: solo tenés que enviarlo. Si no se abrió, tocá el botón.' : 'Tocá el botón: se abre WhatsApp con el mensaje escrito para el paciente y solo tenés que enviarlo.'}</p>
              <a class="btn btn-primary" data-wa target="_blank" rel="noopener" style="display:flex;justify-content:center;text-align:center;text-decoration:none" href="https://wa.me/${e(m.telefono)}?text=${encodeURIComponent(m.texto)}">Enviar por WhatsApp</a>
              <p class="muted" style="font-size:12px;margin:10px 0">Por qué no salió solo: ${e(r.error || '')}.</p><button class="btn btn-outline" style="width:100%">Listo</button>`
            : `<h2>Consulta cerrada</h2><p class="muted" style="margin:8px 0 14px">El resumen quedó guardado pero el WhatsApp no salió: ${e(r.error || 'se reintenta automáticamente')}.</p><button class="btn btn-primary" style="width:100%">Listo</button>`;
          sheet.querySelector('button').onclick = () => cerrar(true);
          return;
        }
        if (typeof showToast === 'function') showToast(body.enviar ? '✓ Consulta cerrada y resumen enviado por WhatsApp' : '✓ Consulta cerrada');
        cerrar(true);
      } catch (x) { cerrarChat(); err.textContent = x.message; ok.disabled = solo.disabled = false; }
    };
    $('csOk').onclick = () => guardar(true);
    $('csSolo').onclick = () => guardar(false);
  };

  // ─── Dashboard: respuestas que piden atención + resultados ───
  window.renderSeguimiento = async function (id) {
    const box = $(id); if (!box) return;
    const [al, m, rec] = await Promise.all([
      apiFetch('/api/v1/seguimiento/alertas').catch(() => []),
      apiFetch('/api/v1/seguimiento/metricas?dias=90').catch(() => null),
      apiFetch('/api/v1/seguimiento/recordatorios').catch(() => []),
    ]);
    const avisados = rec.filter((r) => r.estado === 'avisado'), pend = rec.filter((r) => r.estado === 'pendiente');
    if (!$(id)) return;
    if (!al.length && !rec.length && !(m && (m.resumenes || m.controles_avisados))) { box.innerHTML = ''; return; }
    const ico = { peor: '🔴', igual: '🟡', otro: '💬' }, txt = { peor: 'Está peor', igual: 'Sigue igual', otro: 'Escribió' };
    box.innerHTML = `<div class="card">
      <div class="card-title" style="justify-content:space-between"><span>🩺 Seguimiento de pacientes</span><span class="muted" style="font-size:12px;font-weight:500">últimos 90 días</span></div>
      ${al.map((a) => `<div class="appt-row" style="align-items:flex-start">
          <div style="font-size:20px">${ico[a.respuesta] || '💬'}</div>
          <div style="flex:1;min-width:0"><b style="cursor:pointer" onclick="abrirPaciente('${a.patient_id}')">${e(a.paciente)}</b>
            <div class="muted" style="font-size:12px">${txt[a.respuesta] || ''} · consulta del ${fmtDate(a.fecha_consulta)}</div>
            ${a.comentario ? `<div style="font-size:13px;margin-top:4px">“${e(a.comentario)}”</div>` : ''}
            <div class="flex" style="gap:6px;margin-top:8px;flex-wrap:wrap">
              ${a.telefono ? `<a class="btn btn-sm btn-ok" target="_blank" rel="noopener" href="${waLink(a.telefono, '')}">WhatsApp</a>` : ''}
              <button class="btn btn-sm btn-outline" onclick="segRevisado('${a.id}',this)">Ya lo contacté</button></div></div></div>`).join('')}
      ${avisados.map((r) => `<div class="appt-row" style="align-items:flex-start"><div style="font-size:20px">🔔</div>
          <div style="flex:1;min-width:0"><b style="cursor:pointer" onclick="abrirPaciente('${r.patient_id}')">${e(r.paciente)}</b>
            <div class="muted" style="font-size:12px">${e(r.nota || (r.condicion === 'si_no_volvio' ? 'No volvió ni escribió' : 'Recordatorio'))}</div>
            <div class="flex" style="gap:6px;margin-top:8px;flex-wrap:wrap">${r.telefono ? `<a class="btn btn-sm btn-ok" target="_blank" rel="noopener" href="${waLink(r.telefono, '')}">WhatsApp</a>` : ''}
              <button class="btn btn-sm btn-outline" onclick="recHecho('${r.id}',this)">Listo</button></div></div></div>`).join('')}
      ${pend.length ? `<p class="muted" style="font-size:12px;margin:8px 0 0">⏰ ${pend.length} recordatorio(s) programado(s). El próximo: ${e(pend[0].paciente)}, ${fmtDate(String(pend[0].avisar_at).slice(0, 10))}.</p>` : ''}
      ${m ? `<div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-top:${al.length ? 12 : 0}px">
        <div style="background:#F1F7F4;border-radius:12px;padding:12px"><div style="font-size:24px;font-weight:700;color:var(--deep)">${m.volvieron}</div><div class="muted" style="font-size:12px">volvieron a sacar turno con el aviso de control${m.controles_avisados ? ` (de ${m.controles_avisados})` : ''}</div></div>
        <div style="background:#EBF0F8;border-radius:12px;padding:12px"><div style="font-size:24px;font-weight:700">${m.resumenes}</div><div class="muted" style="font-size:12px">resúmenes enviados · ${m.resumenes_vistos} abiertos</div></div>
        <div style="background:#EBF0F8;border-radius:12px;padding:12px"><div style="font-size:24px;font-weight:700">${m.respuestas}<span style="font-size:13px;font-weight:500"> / ${m.seguimientos}</span></div><div class="muted" style="font-size:12px">respondieron “¿cómo seguís?” · ${m.mejor} mejor</div></div>
        <div style="background:#EBF0F8;border-radius:12px;padding:12px"><div style="font-size:24px;font-weight:700">${m.resenas_pedidas}</div><div class="muted" style="font-size:12px">reseñas pedidas</div></div>
      </div>` : ''}</div>`;
  };
  window.recHecho = async function (id, btn) {
    btn.disabled = true;
    try { await apiFetch(`/api/v1/seguimiento/recordatorios/${id}/hecho`, { method: 'POST' }); btn.closest('.appt-row').remove(); } catch (x) { btn.disabled = false; alert(x.message); }
  };
  window.segRevisado = async function (id, btn) {
    btn.disabled = true;
    try { await apiFetch(`/api/v1/seguimiento/alertas/${id}/revisado`, { method: 'POST' }); btn.closest('.appt-row').remove(); } catch (x) { btn.disabled = false; alert(x.message); }
  };

  // ─── Configuración ───
  window.renderSeguimientoConfig = async function (id) {
    const box = $(id); if (!box) return;
    let c;
    try { c = await apiFetch('/api/v1/seguimiento/config'); } catch { box.remove(); return; }
    box.innerHTML = `<div class="card-title">🩺 Seguimiento de pacientes por WhatsApp</div>
      <p class="muted" style="font-size:13px;margin-bottom:10px">Al cerrar cada consulta completás lo que vieron, las indicaciones y el próximo control. El paciente recibe el resumen, a los días le preguntamos cómo sigue y antes del control le avisamos para que reserve. Solo a pacientes que lo aceptaron.</p>
      ${c.whatsappConectado ? '' : '<p class="muted" style="font-size:12px;color:var(--warning)">Necesita tu WhatsApp Business conectado (arriba).</p>'}
      <label style="display:flex;gap:8px;align-items:center;font-size:13px"><input type="checkbox" id="sgActivo" ${c.activo ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--primary)"> Activado</label>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px">
        <div class="field" style="margin:0"><label>“¿Cómo seguís?” a los</label><select id="sgDias">${[3, 5, 7, 10, 14, 21, 30].map((n) => `<option value="${n}" ${n === c.seguimientoDias ? 'selected' : ''}>${n} días</option>`).join('')}</select></div>
        <div class="field" style="margin:0"><label>Aviso del control</label><select id="sgAviso">${[7, 10, 14, 21, 30].map((n) => `<option value="${n}" ${n === c.controlAvisoDias ? 'selected' : ''}>${n} días antes</option>`).join('')}</select></div>
      </div>
      <div class="field" style="margin-top:10px"><label>Link para dejar reseña (opcional)</label><input id="sgResena" type="url" placeholder="https://g.page/r/... (tu ficha de Google)" value="${e(c.resenaUrl)}"></div>
      <p class="muted" style="font-size:11px">Se lo mandamos solo a quien responde que está mejor. Si respondió “igual” o “peor”, te avisamos en el Dashboard y en la app.</p>
      <button class="btn btn-sm" id="sgGuardar" style="margin-top:8px">Guardar</button> <span id="sgMsg" style="font-size:12px"></span>`;
    const guardar = async () => {
      const m = $('sgMsg');
      try {
        await apiFetch('/api/v1/seguimiento/config', { method: 'PUT', body: { activo: $('sgActivo').checked, seguimientoDias: +$('sgDias').value, controlAvisoDias: +$('sgAviso').value, resenaUrl: $('sgResena').value.trim() } });
        m.textContent = '✅ Guardado'; m.style.color = 'var(--success)';
      } catch (x) { m.textContent = x.message; m.style.color = 'var(--danger)'; }
    };
    $('sgGuardar').onclick = guardar;
    ['sgActivo', 'sgDias', 'sgAviso'].forEach((k) => { $(k).onchange = guardar; });
  };
})();
