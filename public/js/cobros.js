/* Cobro de consultas particulares y comprobante para reintegro de obra social / prepaga */
(function () {
  const $ = (id) => document.getElementById(id);
  const e = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pesos = (n) => '$' + Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 });
  const MEDIOS = [['efectivo', 'Efectivo'], ['transferencia', 'Transferencia'], ['debito', 'Débito'], ['credito', 'Crédito'], ['mercadopago', 'Mercado Pago'], ['otro', 'Otro']];

  async function verPdf(id) {
    const w = window.open('', '_blank');
    try {
      const orgs = JSON.parse(localStorage.getItem('mediclick_orgs') || '[]');
      const h = { Authorization: 'Bearer ' + (typeof token !== 'undefined' ? token : '') };
      if (orgs[0]) h['x-organization-id'] = orgs[0].org_id || orgs[0].organization_id || '';
      const r = await fetch(`/api/v1/cobros/${id}/pdf`, { headers: h });
      if (!r.ok) throw new Error('No se pudo generar el PDF');
      const url = URL.createObjectURL(await r.blob());
      if (w) w.location = url; else location.href = url;
    } catch (x) { if (w) w.close(); alert(x.message); }
  }
  window.verComprobante = verPdf;

  function hoja(html) {
    const back = document.createElement('div');
    back.className = 'ag-back';
    back.innerHTML = `<div class="ag-sheet" role="dialog" aria-modal="true" style="max-width:540px">${html}</div>`;
    document.body.appendChild(back);
    back.onclick = (ev) => { if (ev.target === back) back.remove(); };
    return back;
  }

  function formFiscales(f) {
    return `<div style="background:#DFF0D8;border-radius:14px;padding:12px 14px;margin-bottom:12px">
      <b style="font-size:13px">Tus datos fiscales</b><p class="muted" style="font-size:12px;margin:2px 0 8px">Van en el comprobante. Se cargan una sola vez.</p>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div class="field" style="margin:0"><label>CUIT</label><input id="fCuit" inputmode="numeric" placeholder="20-12345678-3" value="${e(f.cuit)}"></div>
        <div class="field" style="margin:0"><label>Condición</label><select id="fIva">
          <option value="monotributo" ${f.condicionIva === 'monotributo' ? 'selected' : ''}>Monotributo</option>
          <option value="responsable_inscripto" ${f.condicionIva === 'responsable_inscripto' ? 'selected' : ''}>Responsable inscripto</option>
          <option value="exento" ${f.condicionIva === 'exento' ? 'selected' : ''}>Exento</option></select></div>
      </div>
      <div class="field" style="margin:8px 0 0"><label>Domicilio del consultorio</label><input id="fDom" placeholder="Calle 123, Ciudad" value="${e(f.domicilio)}"></div></div>`;
  }

  /** opts: { appointmentId } o { patientId } */
  window.abrirCobro = async function (opts = {}) {
    const back = hoja('<div class="spinner" style="margin:30px auto"></div>');
    const sheet = back.firstElementChild;
    let d;
    try {
      const q = new URLSearchParams(opts.appointmentId ? { appointmentId: opts.appointmentId } : { patientId: opts.patientId });
      d = await apiFetch('/api/v1/cobros/borrador?' + q);
    } catch (x) { sheet.innerHTML = `<p class="error">${e(x.message)}</p>`; return; }
    if (d.existente) {
      sheet.innerHTML = `<h2>Comprobante N° ${String(d.existente.numero).padStart(6, '0')}</h2><p class="muted" style="margin:6px 0 14px">Esta consulta ya tiene un comprobante.</p>
        <div style="display:flex;gap:8px"><button class="btn btn-outline" style="flex:1" id="cbOtro">Hacer otro</button><button class="btn btn-primary" style="flex:2" id="cbVer">Ver / descargar PDF</button></div>`;
      $('cbVer').onclick = () => verPdf(d.existente.id);
      $('cbOtro').onclick = () => { back.remove(); d.existente = null; window.abrirCobro({ patientId: d.patientId, _d: d }); };
      return;
    }
    sheet.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <span class="pill" style="background:var(--primary);color:#fff">Comprobante para reintegro</span>
        <button class="btn btn-sm btn-outline" data-x aria-label="Cerrar">✕</button></div>
      <h2>${e(d.paciente)}</h2>
      <p class="muted" style="margin-bottom:12px">Registrá lo que cobraste y bajá el comprobante para que el paciente pida el reintegro a su obra social o prepaga.</p>
      ${d.fiscales.completos ? '' : formFiscales(d.fiscales)}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div class="field" style="margin:0"><label>Importe cobrado</label><input id="cbImp" type="number" inputmode="decimal" min="1" step="0.01" placeholder="25000" value="${d.importe ?? ''}"></div>
        <div class="field" style="margin:0"><label>Fecha</label><input id="cbFecha" type="date" value="${e(d.fecha)}"></div>
      </div>
      <div class="field" style="margin-top:10px"><label>Medio de pago</label><div class="chips" id="cbMedio">${MEDIOS.map(([v, t], i) => `<button type="button" class="chip ${i === 0 ? 'active' : ''}" data-v="${v}">${t}</button>`).join('')}</div></div>
      <div style="display:grid;grid-template-columns:2fr 1fr;gap:10px">
        <div class="field" style="margin:0"><label>Prestación</label><input id="cbPrest" value="${e(d.prestacion)}" placeholder="Consulta médica"></div>
        <div class="field" style="margin:0"><label>Código (opcional)</label><input id="cbCod" value="${e(d.codigoPrestacion)}" placeholder="42.01.01"></div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px">
        <div class="field" style="margin:0"><label>Obra social / prepaga</label><input id="cbOs" value="${e(d.obraSocial)}"></div>
        <div class="field" style="margin:0"><label>N° de afiliado</label><input id="cbAf" value="${e(d.nroAfiliado)}"></div>
      </div>
      <div class="field" style="margin-top:10px"><label>Diagnóstico (opcional)</label><input id="cbDx" value="${e(d.diagnostico)}" placeholder="Algunas prepagas lo piden"></div>
      <details style="margin:4px 0 10px"><summary style="cursor:pointer;font-size:13px;color:var(--primary);font-weight:600">Agregar N° de factura C (ARCA)</summary>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:8px">
          <div class="field" style="margin:0"><label>N° de factura</label><input id="cbFac" placeholder="00002-00000045"></div>
          <div class="field" style="margin:0"><label>CAE</label><input id="cbCae" inputmode="numeric" placeholder="76123456789012"></div></div>
        <p class="muted" style="font-size:11px;margin-top:6px">La factura C la emitís en ARCA (Comprobantes en línea). Muchas obras sociales piden las dos cosas.</p></details>
      <p id="cbErr" class="error" style="min-height:0"></p>
      <button class="btn btn-primary" id="cbOk" style="width:100%">Guardar y descargar comprobante</button>`;
    sheet.querySelector('[data-x]').onclick = () => back.remove();
    let medio = 'efectivo';
    $('cbMedio').onclick = (ev) => { const b = ev.target.closest('.chip'); if (!b) return; medio = b.dataset.v; $('cbMedio').querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === b)); };
    $('cbOk').onclick = async () => {
      const err = $('cbErr'); err.textContent = '';
      const ok = $('cbOk'); ok.disabled = true;
      try {
        if (!d.fiscales.completos) {
          await apiFetch('/api/v1/cobros/fiscales', { method: 'PUT', body: { cuit: $('fCuit').value, condicionIva: $('fIva').value, domicilio: $('fDom').value } });
        }
        const r = await apiFetch('/api/v1/cobros', { method: 'POST', body: {
          patientId: d.patientId, appointmentId: opts.appointmentId || undefined, importe: +$('cbImp').value, fecha: $('cbFecha').value, medioPago: medio,
          prestacion: $('cbPrest').value, codigoPrestacion: $('cbCod').value, obraSocial: $('cbOs').value, nroAfiliado: $('cbAf').value,
          diagnostico: $('cbDx').value, facturaNumero: $('cbFac').value, facturaCae: $('cbCae').value } });
        back.remove();
        verPdf(r.id);
        if ($('cobrosBox')) window.renderCobros('cobrosBox');
      } catch (x) { err.textContent = x.message; ok.disabled = false; }
    };
  };

  window.renderCobros = async function (id) {
    const box = $(id); if (!box) return;
    let r; try { r = await apiFetch('/api/v1/cobros'); } catch (x) { box.innerHTML = `<div class="card"><p class="error">${e(x.message)}</p></div>`; return; }
    box.innerHTML = `<div class="card">
      <div class="card-title" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><span>💵 Consultas particulares y reintegros</span>
        <span class="muted" style="font-size:12px;font-weight:500">Últimos 31 días · ${r.cantidad} cobros · <b style="color:var(--primary)">${pesos(r.total)}</b></span></div>
      <p class="muted" style="font-size:13px;margin-bottom:10px">Cobrás la consulta y le das al paciente el comprobante para pedir el reintegro. Se hace desde cada turno finalizado (“💵 Comprobante”) o desde la ficha del paciente.</p>
      ${r.sinFactura ? `<p style="font-size:12px;background:#FFF6DF;border-radius:10px;padding:8px 10px;margin-bottom:10px">🧾 ${r.sinFactura} comprobante(s) sin N° de factura C. Si el paciente lo necesita, emitila en ARCA y cargá el número.</p>` : ''}
      ${r.cobros.length ? r.cobros.map((c) => `<div class="appt-row" style="${c.anulado_at ? 'opacity:.5' : ''}">
          <div style="min-width:64px;font-size:12px" class="muted">N° ${String(c.numero).padStart(6, '0')}<br>${fmtDate(c.fecha)}</div>
          <div style="flex:1;min-width:0"><b>${e(c.paciente)}</b><div class="muted" style="font-size:12px">${e(c.prestacion)}${c.obra_social ? ' · ' + e(c.obra_social) : ''}${c.factura_numero ? ' · Factura ' + e(c.factura_numero) : ''}${c.anulado_at ? ' · ANULADO' : ''}</div></div>
          <b style="white-space:nowrap">${pesos(c.importe)}</b>
          <button class="btn btn-sm btn-outline" onclick="verComprobante('${c.id}')">PDF</button>
          ${c.anulado_at ? '' : `<button class="btn btn-sm btn-outline" onclick="cobroFactura('${c.id}')">${c.factura_numero ? 'Factura' : '+ Factura'}</button>`}
        </div>`).join('') : '<p class="muted" style="text-align:center;padding:14px">Todavía no registraste cobros.</p>'}
    </div>`;
  };

  /** Elegir un paciente y abrir el comprobante */
  window.abrirCobroPaciente = function () {
    const back = hoja(`<h2>Nuevo comprobante</h2><p class="muted" style="margin:4px 0 10px">Buscá al paciente por nombre o DNI.</p>
      <input id="cbBus" placeholder="Nombre o DNI" autocomplete="off" style="width:100%"><div id="cbRes" style="margin-top:8px;max-height:320px;overflow:auto"></div>`);
    let t;
    const buscar = async () => {
      const q = $('cbBus').value.trim(); if (q.length < 2) { $('cbRes').innerHTML = ''; return; }
      try {
        const r = await apiFetch('/api/v1/patients?limit=10&search=' + encodeURIComponent(q));
        const l = Array.isArray(r) ? r : (r.data || r.patients || r.items || []);
        $('cbRes').innerHTML = l.length ? l.map((p) => `<div class="appt-row" style="cursor:pointer" data-id="${p.id}"><b>${e((p.first_name || '') + ' ' + (p.last_name || ''))}</b><span class="muted" style="font-size:12px">${e(p.dni || '')}</span></div>`).join('') : '<p class="muted">Sin resultados</p>';
        $('cbRes').querySelectorAll('[data-id]').forEach((x) => { x.onclick = () => { back.remove(); window.abrirCobro({ patientId: x.dataset.id }); }; });
      } catch (x) { $('cbRes').innerHTML = `<p class="error">${e(x.message)}</p>`; }
    };
    $('cbBus').oninput = () => { clearTimeout(t); t = setTimeout(buscar, 250); };
    $('cbBus').focus();
  };

  // ─── Facturas C de TusRecetasMed (pago del plan) ───
  async function verPdfRuta(ruta) {
    const w = window.open('', '_blank');
    try {
      const orgs = JSON.parse(localStorage.getItem('mediclick_orgs') || '[]');
      const h = { Authorization: 'Bearer ' + (typeof token !== 'undefined' ? token : '') };
      if (orgs[0]) h['x-organization-id'] = orgs[0].org_id || orgs[0].organization_id || '';
      const r = await fetch(ruta, { headers: h });
      if (!r.ok) throw new Error('La factura todavía no está disponible');
      const url = URL.createObjectURL(await r.blob());
      if (w) w.location = url; else location.href = url;
    } catch (x) { if (w) w.close(); alert(x.message); }
  }
  window.verFacturaPlan = (id) => verPdfRuta(`/api/v1/facturas/${id}/pdf`);
  window.renderMisFacturas = async function (id, esAdmin) {
    const box = $(id); if (!box) return;
    const [l, adm] = await Promise.all([apiFetch('/api/v1/facturas').catch(() => []), esAdmin ? apiFetch('/api/v1/facturas/admin/estado').catch(() => null) : null]);
    let h = '';
    if (adm) {
      const a = adm.arca;
      h += `<div class="card"><div class="card-title">🧾 Facturación de la plataforma (ARCA · solo administradores)</div>
        <p style="font-size:13px">${a.listo ? '✅ Lista para facturar' : '⚠️ Todavía no se puede facturar'} · certificado ${a.certificado ? '✓' : '✗'} · punto de venta ${a.puntoVenta || '✗ (variable ARCA_PTO_VTA)'} · ${a.entorno}</p>
        <p class="muted" style="font-size:12px">${adm.emitidas} emitidas · ${adm.pendientes} pendientes · facturado este mes ${pesos(adm.facturado_mes)}</p>
        ${adm.ultimas.filter((f) => f.estado !== 'emitida').slice(0, 5).map((f) => `<p style="font-size:12px;color:var(--danger)">Pendiente: ${e(f.receptor_nombre)} ${pesos(f.importe)} — ${e(f.ultimo_error || 'esperando ARCA')}</p>`).join('')}
        ${adm.pendientes ? '<button class="btn btn-sm btn-outline" onclick="apiFetch(\'/api/v1/facturas/admin/reintentar\',{method:\'POST\'}).then(()=>renderMisFacturas(\'' + id + '\',true))">Reintentar ahora</button>' : ''}</div>`;
    }
    h += `<div class="card"><div class="card-title">🧾 Mis facturas</div>${l.length ? l.map((f) => `<div class="appt-row">
        <div style="flex:1;min-width:0"><b>${f.numero ? 'Factura C ' + String(f.punto_venta).padStart(5, '0') + '-' + String(f.numero).padStart(8, '0') : 'Factura en proceso'}</b><div class="muted" style="font-size:12px">${fmtDate(f.fecha)} · ${e(f.concepto)}</div></div>
        <b>${pesos(f.importe)}</b>${f.estado === 'emitida' ? `<button class="btn btn-sm btn-outline" onclick="verFacturaPlan('${f.id}')">PDF</button>` : '<span class="muted" style="font-size:12px">en proceso</span>'}</div>`).join('')
      : '<p class="muted" style="font-size:13px">Cuando pagues tu plan, la factura C te llega por mail y queda acá.</p>'}</div>`;
    box.innerHTML = h;
  };

  window.cobroFactura = async function (id) {
    const n = prompt('N° de factura C (ej. 00002-00000045):'); if (n === null) return;
    const cae = prompt('CAE (opcional):') || '';
    try { await apiFetch(`/api/v1/cobros/${id}/factura`, { method: 'PUT', body: { facturaNumero: n, facturaCae: cae } }); window.renderCobros('cobrosBox'); } catch (x) { alert(x.message); }
  };
})();
