// TusRecetasMed — modo Odontología (solo para profesionales registrados con especialidad odontológica)
// Odontograma, ficha odontológica de la consulta, plan de tratamiento / presupuesto y prestaciones.
(function () {
  const $ = (id) => document.getElementById(id);
  const e = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const main = () => $('mainContent');
  const plata = (n) => (n == null || n === '' ? '' : '$ ' + Number(n).toLocaleString('es-AR', { maximumFractionDigits: 0 }));

  window.esOdontologo = function () {
    try { return typeof userType !== 'undefined' && userType === 'doctor' && /odont|dentist|ortodon|endodon|periodon|implantolog/i.test((userData && userData.specialty) || ''); } catch { return false; }
  };

  // ─── Menú: cambia "Historial médico" y agrega Presupuestos ───
  window.navOdonto = function (items) {
    if (!esOdontologo()) return items;
    return items.map((g) => ({
      ...g,
      items: g.section === 'Pacientes'
        ? g.items.flatMap((i) => i.id === 'historial' ? [{ ...i, label: 'Fichas odontológicas', icon: '🦷' }, { id: 'presupuestos', icon: '🧾', label: 'Presupuestos y tratamientos' }] : [i])
        : g.items,
    }));
  };

  // ─── Catálogo de prestaciones (los aranceles los guarda cada profesional en este navegador) ───
  const CATALOGO = [
    'Consulta y diagnóstico', 'Limpieza (tartrectomía)', 'Fluoración', 'Sellador de fosas y fisuras',
    'Obturación resina 1 cara', 'Obturación resina 2 caras', 'Obturación resina 3 caras o más', 'Reconstrucción',
    'Endodoncia unirradicular', 'Endodoncia birradicular', 'Endodoncia multirradicular',
    'Extracción simple', 'Extracción compleja / cordal', 'Perno', 'Corona', 'Incrustación',
    'Implante', 'Prótesis parcial', 'Prótesis completa', 'Blanqueamiento', 'Placa miorrelajante',
    'Radiografía periapical', 'Radiografía panorámica', 'Control de ortodoncia', 'Urgencia',
  ];
  const ARK = 'trm_aranceles_odonto';
  const aranceles = () => { try { return JSON.parse(localStorage.getItem(ARK) || '{}'); } catch { return {}; } };
  const guardarArancel = (p, v) => { try { if (!p || v === '' || v == null) return; const a = aranceles(); a[p] = +v; localStorage.setItem(ARK, JSON.stringify(a)); } catch {} };

  // ─── Odontograma ───
  const FILAS = {
    adulto: [[18, 17, 16, 15, 14, 13, 12, 11], [21, 22, 23, 24, 25, 26, 27, 28], [48, 47, 46, 45, 44, 43, 42, 41], [31, 32, 33, 34, 35, 36, 37, 38]],
    temporal: [[55, 54, 53, 52, 51], [61, 62, 63, 64, 65], [85, 84, 83, 82, 81], [71, 72, 73, 74, 75]],
  };
  const ROJO = '#D33A2C', AZUL = '#2563EB', VERDE = '#1F8A4C';
  const HERR = [
    // [id, etiqueta, tipo, color de muestra]
    ['caries', 'Caries', 'cara', ROJO],
    ['obt', 'Obturación existente', 'cara', AZUL],
    ['obt_p', 'Obturación a realizar', 'cara', ROJO],
    ['sel', 'Sellador existente', 'cara', VERDE],
    ['sel_p', 'Sellador a realizar', 'cara', ROJO],
    ['ausente', 'Ausente', 'pieza', AZUL],
    ['extraccion', 'Extracción indicada', 'pieza', ROJO],
    ['endodoncia', 'Endodoncia', 'pieza', null],
    ['corona', 'Corona', 'pieza', null],
    ['implante', 'Implante', 'pieza', null],
    ['protesis', 'Prótesis', 'pieza', null],
    ['fractura', 'Fractura', 'pieza', ROJO],
    ['sano', 'Borrar / sano', 'pieza', '#8A968E'],
  ];
  const COLOR_CARA = { caries: ROJO, obt: AZUL, obt_p: ROJO, sel: VERDE, sel_p: ROJO };
  const anterior = (n) => (n % 10) <= 3;
  const superior = (n) => [1, 2, 5, 6].includes(Math.floor(n / 10));
  const derechaPaciente = (n) => [1, 4, 5, 8].includes(Math.floor(n / 10)); // se dibuja a la izquierda: mesial hacia la derecha
  // caras del dibujo → cara anatómica
  function caraDe(n, pos) {
    if (pos === 'c') return 'O';
    if (pos === 't') return superior(n) ? 'V' : 'L';
    if (pos === 'b') return superior(n) ? 'L' : 'V';
    if (pos === 'l') return derechaPaciente(n) ? 'D' : 'M';
    return derechaPaciente(n) ? 'M' : 'D';
  }
  const nombreCara = (n, c) => (c === 'O' ? (anterior(n) ? 'I' : 'O') : c === 'L' ? (superior(n) ? 'P' : 'L') : c);

  function svgPieza(n, d, editable) {
    d = d || { estado: 'sano', caras: {} };
    const col = (pos) => { const m = (d.caras || {})[caraDe(n, pos)]; return m ? COLOR_CARA[m] : '#fff'; };
    const pc = d.plan ? ROJO : AZUL;
    const P = { t: '2,2 38,2 28,12 12,12', b: '12,28 28,28 38,38 2,38', l: '2,2 12,12 12,28 2,38', r: '38,2 38,38 28,28 28,12' };
    let caras = Object.entries(P).map(([pos, pts]) => `<polygon points="${pts}" fill="${col(pos)}" stroke="#5A6678" stroke-width="1" ${editable ? `data-p="${n}" data-pos="${pos}" style="cursor:pointer"` : ''}/>`).join('');
    caras += `<rect x="12" y="12" width="16" height="16" fill="${col('c')}" stroke="#5A6678" stroke-width="1" ${editable ? `data-p="${n}" data-pos="c" style="cursor:pointer"` : ''}/>`;
    let enc = '';
    if (d.estado === 'ausente' || d.estado === 'extraccion') enc = `<path d="M3 3L37 37M37 3L3 37" stroke="${d.estado === 'extraccion' ? ROJO : AZUL}" stroke-width="3.5" stroke-linecap="round"/>`;
    else if (d.estado === 'corona') enc = `<circle cx="20" cy="20" r="18" fill="none" stroke="${pc}" stroke-width="3"/>`;
    else if (d.estado === 'endodoncia') enc = `<path d="M20 -6V46" stroke="${pc}" stroke-width="3.5"/>`;
    else if (d.estado === 'implante') enc = `<text x="20" y="27" text-anchor="middle" font-size="20" font-weight="800" fill="${pc}">I</text>`;
    else if (d.estado === 'protesis') enc = `<path d="M0 -4H40" stroke="${pc}" stroke-width="3.5"/><path d="M0 44H40" stroke="${pc}" stroke-width="3.5"/>`;
    else if (d.estado === 'fractura') enc = `<path d="M8 4L18 18L14 22L30 36" fill="none" stroke="${ROJO}" stroke-width="3"/>`;
    return `<div class="od-p" title="Pieza ${n}${d.nota ? ' · ' + e(d.nota) : ''}">
      <div class="od-n">${n}</div>
      <svg viewBox="-2 -8 44 56" width="38" height="48" ${editable ? `data-pieza="${n}"` : ''}>${caras}${enc}</svg></div>`;
  }

  function htmlOdontograma(od, editable) {
    const den = od.denticion || 'adulto';
    const filas = den === 'temporal' ? FILAS.temporal : FILAS.adulto;
    const fila = (a, b) => `<div class="od-fila"><div class="od-q">${a.map((n) => svgPieza(n, od.piezas[n], editable)).join('')}</div><div class="od-sep"></div><div class="od-q">${b.map((n) => svgPieza(n, od.piezas[n], editable)).join('')}</div></div>`;
    let h = fila(filas[0], filas[1]);
    if (den === 'mixta') h += fila(FILAS.temporal[0], FILAS.temporal[1]) + fila(FILAS.temporal[2], FILAS.temporal[3]);
    h += `<div class="od-linea"></div>` + fila(filas[2], filas[3]);
    return `<div class="od-wrap">${h}</div>`;
  }

  const CSS = `<style id="odCss">
    .od-wrap{overflow-x:auto;padding:6px 0}
    .od-fila{display:flex;justify-content:center;gap:0;min-width:max-content}
    .od-q{display:flex;gap:2px}.od-sep{width:10px;border-left:2px dashed #C9D6CD;margin:0 6px}
    .od-linea{border-top:2px dashed #C9D6CD;margin:4px 0}
    .od-p{display:flex;flex-direction:column;align-items:center}.od-n{font-size:11px;font-weight:700;color:#5A6678}
    .od-herr{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
    .od-h{border:1.5px solid #E3E8F1;background:#fff;border-radius:999px;padding:6px 11px;font:inherit;font-size:13px;cursor:pointer;display:inline-flex;gap:6px;align-items:center}
    .od-h.on{border-color:var(--primary,#1F6B4F);background:#E8EEF8;font-weight:700}
    .od-sw{width:12px;height:12px;border-radius:3px;display:inline-block}
    .od-tabla{width:100%;border-collapse:collapse;font-size:13px}.od-tabla td,.od-tabla th{padding:7px 6px;border-bottom:1px solid #EEF2EF;text-align:left;vertical-align:middle}
    .od-tabla input,.od-tabla select{width:100%;padding:7px 8px;border:1.5px solid #E3E8F1;border-radius:8px;font:inherit;font-size:13px}
    .od-ref{display:flex;flex-wrap:wrap;gap:12px;font-size:12px;color:#5A6678;margin-top:4px}
    @media print{body *{visibility:hidden}#odPrint,#odPrint *{visibility:visible}#odPrint{position:absolute;left:0;top:0;width:100%}}
  </style>`;
  const css = () => { if (!$('odCss')) document.head.insertAdjacentHTML('beforeend', CSS); };

  // Prestaciones sugeridas a partir de lo marcado en rojo
  function sugeridas(piezas) {
    const out = [];
    for (const [n, d] of Object.entries(piezas || {})) {
      const rojas = Object.entries(d.caras || {}).filter(([, m]) => m === 'caries' || m === 'obt_p').map(([c]) => nombreCara(+n, c));
      if (rojas.length) out.push({ pieza: n, caras: rojas.join(''), prestacion: rojas.length === 1 ? 'Obturación resina 1 cara' : rojas.length === 2 ? 'Obturación resina 2 caras' : 'Obturación resina 3 caras o más' });
      if (Object.values(d.caras || {}).includes('sel_p')) out.push({ pieza: n, caras: '', prestacion: 'Sellador de fosas y fisuras' });
      if (d.estado === 'extraccion') out.push({ pieza: n, caras: '', prestacion: 'Extracción simple' });
      if (d.plan && d.estado === 'endodoncia') out.push({ pieza: n, caras: '', prestacion: [1, 2, 3].includes(+n % 10) ? 'Endodoncia unirradicular' : [4, 5].includes(+n % 10) ? 'Endodoncia birradicular' : 'Endodoncia multirradicular' });
      if (d.plan && ['corona', 'implante', 'protesis'].includes(d.estado)) out.push({ pieza: n, caras: '', prestacion: d.estado === 'corona' ? 'Corona' : d.estado === 'implante' ? 'Implante' : 'Prótesis parcial' });
    }
    const ar = aranceles();
    return out.map((x) => ({ ...x, precio: ar[x.prestacion] ?? '' }));
  }
  function resumenOdontograma(piezas) {
    const partes = [];
    for (const [n, d] of Object.entries(piezas || {})) {
      const car = Object.entries(d.caras || {}).filter(([, m]) => m === 'caries').map(([c]) => nombreCara(+n, c)).join('');
      if (car) partes.push(`caries ${n} ${car}`);
      if (d.estado === 'extraccion') partes.push(`extracción indicada ${n}`);
      if (d.estado === 'fractura') partes.push(`fractura ${n}`);
      if (d.plan && d.estado === 'endodoncia') partes.push(`endodoncia indicada ${n}`);
    }
    return partes.length ? partes.join(', ').replace(/^./, (c) => c.toUpperCase()) : '';
  }

  // ═══════════════════════════════════════════════════════
  // Ficha odontológica de la consulta (reemplaza la historia clínica médica para odontólogos)
  // ═══════════════════════════════════════════════════════
  const ALERTAS = ['Alergia a penicilina', 'Alergia a anestesia local', 'Anticoagulado / antiagregado', 'Diabetes', 'Hipertensión', 'Cardiopatía', 'Embarazo', 'Bifosfonatos', 'Marcapasos', 'Fumador'];
  const IND = {
    'Post extracción': 'No enjuagarse ni escupir por 24 h. Morder la gasa 30 minutos. Frío local las primeras horas. Comidas blandas y frías. No fumar ni usar sorbete por 72 h. Si hay sangrado abundante, comunicarse con el consultorio.',
    'Post endodoncia': 'Puede haber molestias 2 a 3 días. No masticar del lado tratado hasta la restauración definitiva.',
    'Post obturación': 'Esperar a que pase la anestesia para comer. Puede haber sensibilidad al frío unos días.',
    'Higiene': 'Cepillado 3 veces por día con técnica indicada, hilo dental diario. Control en 6 meses.',
    'Analgésico': 'Ibuprofeno 400 mg cada 8 h solo si hay dolor, con comidas.',
  };
  let O = null;

  window.abrirFichaOdonto = async function (patientId, opts = {}) {
    css();
    O = { patientId, recordId: opts.recordId || null, appointmentId: opts.appointmentId || null, nombre: opts.nombre || '', volver: opts.volver,
      herr: 'caries', motivo: '', diagnostico: '', alertas: '', alergias: '', medicacion: '', indicaciones: '', notas: '', nuevas: [], hechas: {}, od: { piezas: {}, denticion: 'adulto' }, pend: [] };
    main().innerHTML = '<div class="spinner"></div>';
    try {
      const [od, pac, prev, rec] = await Promise.all([
        apiFetch(`/api/v1/odontologia/pacientes/${patientId}`),
        apiFetch(`/api/v1/patients/${patientId}`).catch(() => null),
        O.recordId ? null : apiFetch(`/api/v1/medical-records?patient_id=${patientId}`).catch(() => []),
        O.recordId ? apiFetch(`/api/v1/medical-records/${O.recordId}`) : null,
      ]);
      O.od = { piezas: od.piezas || {}, denticion: od.denticion || 'adulto', notas: od.notas || '' };
      O.pend = (od.prestaciones || []).filter((x) => x.estado === 'pendiente');
      O.pac = pac;
      if (pac && !O.nombre) O.nombre = `${pac.first_name || ''} ${pac.last_name || ''}`.trim();
      const j = (x) => (Array.isArray(x) ? x.join(', ') : x || '');
      if (rec) Object.assign(O, { motivo: rec.chief_complaint || '', diagnostico: rec.diagnosis || '', alertas: rec.personal_history || '', alergias: rec.allergies || '', medicacion: rec.current_medications || '', indicaciones: rec.instructions || '', notas: rec.private_notes || '' });
      else {
        const u = (Array.isArray(prev) ? prev : prev?.data || [])[0];
        O.alertas = u?.personal_history || pac?.personal_history || '';
        O.alergias = u?.allergies || j(pac?.allergies);
        O.medicacion = u?.current_medications || j(pac?.current_medications);
      }
    } catch (err) { O.error = err.message; }
    pintar();
  };

  function campo(k, label, rows, ph) {
    return rows
      ? `<div class="field"><label>${label}</label><textarea data-o="${k}" rows="${rows}" placeholder="${e(ph || '')}">${e(O[k])}</textarea></div>`
      : `<div class="field"><label>${label}</label><input data-o="${k}" value="${e(O[k])}" placeholder="${e(ph || '')}"></div>`;
  }
  const contiene = (t, x) => String(t || '').toLowerCase().includes(x.toLowerCase());

  function filaNueva(x, i) {
    return `<tr><td style="width:62px"><input data-nv="${i}" data-c="pieza" value="${e(x.pieza || '')}" placeholder="16" maxlength="2"></td>
      <td style="width:62px"><input data-nv="${i}" data-c="caras" value="${e(x.caras || '')}" placeholder="OM" maxlength="5"></td>
      <td><input data-nv="${i}" data-c="prestacion" list="odCat" value="${e(x.prestacion || '')}" placeholder="Prestación"></td>
      <td style="width:110px"><input data-nv="${i}" data-c="precio" value="${e(x.precio ?? '')}" inputmode="decimal" placeholder="$"></td>
      <td style="width:92px;text-align:center"><label style="font-size:12px;display:flex;gap:4px;align-items:center;justify-content:center"><input type="checkbox" data-nv="${i}" data-c="hecha" ${x.hecha ? 'checked' : ''} style="width:auto">Hecha hoy</label></td>
      <td style="width:30px"><button type="button" class="btn btn-sm btn-outline" data-quitar="${i}" title="Quitar">✕</button></td></tr>`;
  }

  function pintar() {
    const totalNuevas = O.nuevas.filter((x) => !x.hecha).reduce((a, x) => a + (+x.precio || 0), 0);
    const totalPend = O.pend.filter((x) => !O.hechas[x.id]).reduce((a, x) => a + (+x.precio || 0), 0);
    const herr = HERR.find((h) => h[0] === O.herr);
    main().innerHTML = `
      <div class="topbar"><button class="btn btn-sm btn-outline" onclick="odCancelar()">Cancelar</button>
        <h1 style="font-size:18px;text-align:center">Ficha odontológica<br><small class="muted" style="font-weight:500">${e(O.nombre)}</small></h1>
        <button class="btn btn-sm btn-primary" onclick="odGuardar()" ${O.saving ? 'disabled' : ''}>${O.saving ? 'Guardando…' : 'Guardar'}</button></div>
      ${window.encabezadoPaciente ? encabezadoPaciente(O.pac) : ''}
      ${O.error ? `<div class="card" style="color:var(--danger)">${e(O.error)}</div>` : ''}
      <div class="card">
        ${campo('motivo', 'Motivo de consulta *', 0, 'Ej: Dolor en molar superior derecho, control, limpieza…')}
        <div class="field"><label>Alertas médicas <small class="muted">· tocá para marcar</small></label>
          <div class="tags">${ALERTAS.map((a) => `<button type="button" class="chip ${contiene(O.alertas, a) ? 'active' : ''}" data-alerta="${e(a)}">${e(a)}</button>`).join('')}</div></div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:0 12px">
          ${campo('alertas', 'Antecedentes', 1, 'Se completa con las alertas o escribilo')}${campo('alergias', 'Alergias', 1)}${campo('medicacion', 'Medicación habitual', 1)}</div>
      </div>
      <div class="card"><div class="card-title" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><span>Odontograma</span>
          <span class="tags">${[['adulto', 'Permanente'], ['temporal', 'Temporal'], ['mixta', 'Mixta']].map(([k, l]) => `<button type="button" class="chip ${O.od.denticion === k ? 'active' : ''}" data-den="${k}">${l}</button>`).join('')}</span></div>
        <div class="od-herr">${HERR.map(([id, l, t, c]) => `<button type="button" class="od-h ${O.herr === id ? 'on' : ''}" data-h="${id}">${c ? `<span class="od-sw" style="background:${c}"></span>` : ''}${l}</button>`).join('')}</div>
        ${herr && herr[2] === 'pieza' && !herr[3] ? `<div class="tags" style="margin-bottom:6px"><button type="button" class="chip ${!O.herrPlan ? 'active' : ''}" data-hp="0">🔵 Existente</button><button type="button" class="chip ${O.herrPlan ? 'active' : ''}" data-hp="1">🔴 A realizar</button></div>` : ''}
        <p class="muted" style="font-size:12px;margin-bottom:4px">${herr && herr[2] === 'cara' ? 'Tocá la cara del diente (O/I al centro, V, L/P, M, D). Tocá de nuevo para borrarla.' : 'Tocá el diente.'}</p>
        <div id="odGraf">${htmlOdontograma(O.od, true)}</div>
        <div class="od-ref"><span><b style="color:${ROJO}">Rojo</b>: a realizar / patología</span><span><b style="color:${AZUL}">Azul</b>: existente</span></div>
        ${sugeridas(O.od.piezas).length ? `<button type="button" class="btn btn-sm btn-soft" style="margin-top:10px" id="odSugerir">+ Pasar lo marcado en rojo al plan de tratamiento</button>` : ''}
      </div>
      <div class="card"><div class="card-title">Prestaciones</div>
        ${O.pend.length ? `<p class="muted" style="margin-bottom:6px"><b>Plan de tratamiento pendiente</b> · marcá lo que hiciste hoy</p>
          <table class="od-tabla">${O.pend.map((x) => `<tr><td style="width:62px"><b>${e(x.pieza || '—')}</b></td><td style="width:62px">${e(x.caras || '')}</td><td>${e(x.prestacion)}</td><td style="width:110px">${plata(x.precio)}</td>
            <td style="width:122px"><label style="font-size:12px;display:flex;gap:4px;align-items:center"><input type="checkbox" data-hecha="${x.id}" ${O.hechas[x.id] ? 'checked' : ''} style="width:auto">Hecha hoy</label></td></tr>`).join('')}</table>` : ''}
        <p class="muted" style="margin:12px 0 6px"><b>Agregar</b> · lo que hiciste hoy o lo que queda en el plan</p>
        <datalist id="odCat">${CATALOGO.map((c) => `<option value="${e(c)}">`).join('')}</datalist>
        <table class="od-tabla"><tr><th>Pieza</th><th>Caras</th><th>Prestación</th><th>Precio</th><th></th><th></th></tr>${O.nuevas.map(filaNueva).join('')}</table>
        <button type="button" class="btn btn-sm btn-outline" style="margin-top:8px" id="odAgregar">+ Agregar prestación</button>
        <p style="margin-top:10px;font-size:14px">Presupuesto pendiente: <b>${plata(totalPend + totalNuevas) || '$ 0'}</b></p>
      </div>
      <div class="card">
        ${campo('diagnostico', 'Diagnóstico *', 0, resumenOdontograma(O.od.piezas) || 'Ej: Caries 16 OM, gingivitis')}
        <div class="field"><label>Indicaciones al paciente <small class="muted">· es el mensaje que le llega por WhatsApp al cerrar la consulta</small></label>
          <div class="tags" style="margin-bottom:6px">${Object.keys(IND).map((k) => `<button type="button" class="chip" data-ind="${e(k)}">+ ${e(k)}</button>`).join('')}</div>
          <textarea data-o="indicaciones" rows="4">${e(O.indicaciones)}</textarea></div>
        <details ${O.notas ? 'open' : ''}><summary class="muted" style="cursor:pointer">🔒 Notas privadas</summary>${campo('notas', '', 3, 'Solo las ves vos')}</details>
      </div>
      <div style="margin:8px 0 30px;text-align:right"><button class="btn btn-primary" onclick="odGuardar()" ${O.saving ? 'disabled' : ''}>${O.saving ? 'Guardando…' : 'Guardar consulta'}</button></div>`;
    enlazar();
  }

  function enlazar() {
    const m = main();
    m.querySelectorAll('[data-o]').forEach((i) => (i.oninput = () => { O[i.dataset.o] = i.value; }));
    m.querySelectorAll('[data-alerta]').forEach((b) => (b.onclick = () => {
      const a = b.dataset.alerta; const t = String(O.alertas || '');
      O.alertas = contiene(t, a) ? t.replace(new RegExp(`(,\\s*)?${a.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`, 'i'), '').replace(/^,\s*/, '').trim() : (t.trim() ? t.trim().replace(/[,.]$/, '') + ', ' : '') + a;
      keep(pintar);
    }));
    m.querySelectorAll('[data-den]').forEach((b) => (b.onclick = () => { O.od.denticion = b.dataset.den; keep(pintar); }));
    m.querySelectorAll('[data-h]').forEach((b) => (b.onclick = () => { O.herr = b.dataset.h; keep(pintar); }));
    m.querySelectorAll('[data-hp]').forEach((b) => (b.onclick = () => { O.herrPlan = b.dataset.hp === '1'; keep(pintar); }));
    m.querySelectorAll('#odGraf [data-p]').forEach((el) => (el.onclick = () => {
      const n = el.dataset.p, h = HERR.find((x) => x[0] === O.herr);
      const d = O.od.piezas[n] || { estado: 'sano', caras: {} };
      d.caras = d.caras || {};
      if (h[2] === 'cara') {
        const c = caraDe(+n, el.dataset.pos);
        if (d.caras[c] === h[0]) delete d.caras[c]; else d.caras[c] = h[0];
      } else if (h[0] === 'sano') { delete O.od.piezas[n]; keep(pintar); return; }
      else if (d.estado === h[0] && !!d.plan === !!(O.herrPlan || h[3] === ROJO)) { d.estado = 'sano'; delete d.plan; }
      else { d.estado = h[0]; if (O.herrPlan || h[0] === 'extraccion' || h[0] === 'fractura') d.plan = true; else delete d.plan; }
      O.od.piezas[n] = d;
      keep(pintar);
    }));
    const sug = $('odSugerir');
    if (sug) sug.onclick = () => {
      const ya = new Set([...O.nuevas, ...O.pend].map((x) => `${x.pieza}|${x.prestacion}`));
      sugeridas(O.od.piezas).forEach((x) => { if (!ya.has(`${x.pieza}|${x.prestacion}`)) O.nuevas.push(x); });
      if (!O.diagnostico) O.diagnostico = resumenOdontograma(O.od.piezas);
      keep(pintar);
    };
    $('odAgregar').onclick = () => { O.nuevas.push({ pieza: '', caras: '', prestacion: '', precio: '', hecha: true }); keep(pintar); };
    m.querySelectorAll('[data-nv]').forEach((i) => {
      const f = () => {
        const x = O.nuevas[+i.dataset.nv], c = i.dataset.c;
        x[c] = i.type === 'checkbox' ? i.checked : i.value;
        if (c === 'prestacion' && (x.precio === '' || x.precio == null)) { const p = aranceles()[x.prestacion]; if (p != null) { x.precio = p; const pi = m.querySelector(`[data-nv="${i.dataset.nv}"][data-c="precio"]`); if (pi) pi.value = p; } }
      };
      i.oninput = f; if (i.type === 'checkbox') i.onchange = () => { f(); keep(pintar); };
      if (i.dataset.c === 'precio') i.onchange = () => { f(); keep(pintar); };
    });
    m.querySelectorAll('[data-quitar]').forEach((b) => (b.onclick = () => { O.nuevas.splice(+b.dataset.quitar, 1); keep(pintar); }));
    m.querySelectorAll('[data-hecha]').forEach((c) => (c.onchange = () => { O.hechas[c.dataset.hecha] = c.checked; keep(pintar); }));
    m.querySelectorAll('[data-ind]').forEach((b) => (b.onclick = () => { const t = IND[b.dataset.ind]; if (!String(O.indicaciones).includes(t)) O.indicaciones = (O.indicaciones ? O.indicaciones.trim() + '\n' : '') + t; keep(pintar); }));
  }
  const keep = (fn) => { const y = window.scrollY; fn(); window.scrollTo(0, y); };

  window.odCancelar = function () {
    const v = O?.volver, id = O?.patientId; O = null;
    if (typeof v === 'function') return v();
    if (id && window.abrirPaciente) return abrirPaciente(id);
    navigateTo('historial');
  };

  window.odGuardar = async function () {
    if (!O || O.saving) return;
    if (!O.diagnostico.trim()) O.diagnostico = resumenOdontograma(O.od.piezas) || (O.nuevas.find((x) => x.prestacion)?.prestacion || '');
    if (!O.motivo.trim()) { O.error = 'Completá el motivo de consulta.'; pintar(); window.scrollTo(0, 0); return; }
    if (!O.diagnostico.trim()) { O.error = 'Completá el diagnóstico (o marcá algo en el odontograma).'; pintar(); return; }
    O.saving = true; O.error = null; keep(pintar);
    try {
      const nuevas = O.nuevas.filter((x) => String(x.prestacion || '').trim());
      const hechasHoy = [...nuevas.filter((x) => x.hecha).map((x) => x), ...O.pend.filter((x) => O.hechas[x.id])];
      const plan = [...O.pend.filter((x) => !O.hechas[x.id]), ...nuevas.filter((x) => !x.hecha)];
      const txt = (l) => l.map((x) => [x.pieza, x.caras].filter(Boolean).join(' ') + (x.pieza ? ': ' : '') + x.prestacion).join('; ');
      const body = {
        recordType: 'odontologia', chiefComplaint: O.motivo.trim(), diagnosis: O.diagnostico.trim(),
        personalHistory: O.alertas.trim() || null, allergies: O.alergias.trim() || null, currentMedications: O.medicacion.trim() || null,
        findings: hechasHoy.length ? 'Realizado: ' + txt(hechasHoy) : null, treatmentPlan: plan.length ? txt(plan) : null,
        instructions: O.indicaciones.trim() || null, privateNotes: O.notas.trim() || null,
      };
      let recId = O.recordId;
      if (recId) await apiFetch(`/api/v1/medical-records/${recId}`, { method: 'PUT', body: { ...body, changeReason: 'Corrección' } });
      else {
        const r = await apiFetch('/api/v1/medical-records', { method: 'POST', body: { ...body, patientId: O.patientId, ...(O.appointmentId ? { appointmentId: O.appointmentId } : {}) } });
        recId = r?.id || null;
      }
      await apiFetch(`/api/v1/odontologia/pacientes/${O.patientId}/odontograma`, { method: 'PUT', body: { piezas: O.od.piezas, denticion: O.od.denticion, notas: O.od.notas, medicalRecordId: recId } });
      if (nuevas.length) {
        nuevas.forEach((x) => guardarArancel(x.prestacion, x.precio));
        await apiFetch(`/api/v1/odontologia/pacientes/${O.patientId}/prestaciones`, { method: 'POST', body: { items: nuevas.map((x) => ({ pieza: x.pieza, caras: String(x.caras || '').toUpperCase().replace(/[^OMDVLIP]/g, ''), prestacion: x.prestacion, precio: x.precio, estado: x.hecha ? 'realizada' : 'pendiente', medicalRecordId: recId })) } });
      }
      for (const id of Object.keys(O.hechas).filter((k) => O.hechas[k])) await apiFetch(`/api/v1/odontologia/prestaciones/${id}`, { method: 'PATCH', body: { estado: 'realizada' } });
      const pid = O.patientId, appt = O.appointmentId, nuevo = !O.recordId, ind = O.indicaciones, dx = O.diagnostico;
      const vimos = hechasHoy.length ? 'Hoy hicimos: ' + txt(hechasHoy) : dx;
      O = null;
      if (appt && nuevo && window.abrirCierreConsulta) await new Promise((ok) => abrirCierreConsulta(appt, { status: 'completed', prefill: { loQueVimos: vimos, indicaciones: ind }, onDone: ok }));
      if (confirm('Consulta guardada. ¿Querés hacer una receta para este paciente?')) return abrirNuevaReceta({ patientId: pid, medicalRecordId: recId, diagnosis: dx });
      if (window.abrirPaciente) abrirPaciente(pid); else navigateTo('historial');
    } catch (err) { if (O) { O.saving = false; O.error = err.message || 'No se pudo guardar.'; pintar(); } else alert(err.message); }
  };

  // ═══════════════════════════════════════════════════════
  // Tarjeta en la ficha del paciente
  // ═══════════════════════════════════════════════════════
  window.pintarOdontoFicha = async function (patientId, nombre, telefono) {
    const el = $('odontoFicha'); if (!el) return;
    css();
    el.innerHTML = '<div class="card"><div class="card-title">Odontograma</div><div class="spinner"></div></div>';
    try {
      const d = await apiFetch(`/api/v1/odontologia/pacientes/${patientId}`);
      const pend = (d.prestaciones || []).filter((x) => x.estado === 'pendiente');
      const hechas = (d.prestaciones || []).filter((x) => x.estado === 'realizada').slice(0, 15);
      const total = pend.reduce((a, x) => a + (+x.precio || 0), 0);
      el.innerHTML = `<div class="card"><div class="card-title" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><span>Odontograma</span>
          <span class="flex" style="gap:6px"><button class="btn btn-sm btn-primary" onclick="abrirFichaOdonto('${patientId}',{nombre:${e(JSON.stringify(nombre || ''))}})">Nueva consulta</button></span></div>
          ${Object.keys(d.piezas || {}).length ? htmlOdontograma({ piezas: d.piezas, denticion: d.denticion }, false) : '<p class="muted">Todavía no tiene odontograma. Se carga en la primera consulta.</p>'}
          ${d.actualizado ? `<p class="muted" style="font-size:12px">Actualizado ${new Date(d.actualizado).toLocaleDateString('es-AR')}</p>` : ''}</div>
        <div class="card"><div class="card-title" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><span>Plan de tratamiento</span>
          ${pend.length ? `<span class="flex" style="gap:6px"><button class="btn btn-sm btn-soft" onclick="odPresupuesto('${patientId}')">🖨️ Presupuesto</button>${telefono ? `<button class="btn btn-sm" style="background:#25D366;color:#fff" onclick="odPresupuestoWa('${patientId}')">WhatsApp</button>` : ''}</span>` : ''}</div>
          ${pend.length ? `<table class="od-tabla">${pend.map((x) => `<tr><td style="width:56px"><b>${e(x.pieza || '—')}</b> ${e(x.caras || '')}</td><td>${e(x.prestacion)}</td><td style="width:100px">${plata(x.precio)}</td>
              <td style="width:150px;text-align:right"><button class="btn btn-sm btn-soft" onclick="odMarcar('${x.id}','realizada','${patientId}')">✓ Hecha</button> <button class="btn btn-sm btn-outline" title="Quitar del plan" onclick="odMarcar('${x.id}','cancelada','${patientId}')">✕</button></td></tr>`).join('')}</table>
              <p style="margin-top:8px">Total pendiente: <b>${plata(total) || '$ 0'}</b></p>` : '<p class="muted">Sin tratamientos pendientes.</p>'}
          ${hechas.length ? `<details style="margin-top:10px"><summary class="muted" style="cursor:pointer">Realizadas (${hechas.length})</summary><table class="od-tabla">${hechas.map((x) => `<tr><td style="width:90px">${x.realizada_at ? new Date(x.realizada_at).toLocaleDateString('es-AR') : ''}</td><td style="width:56px">${e(x.pieza || '')} ${e(x.caras || '')}</td><td>${e(x.prestacion)}</td><td>${plata(x.precio)}</td></tr>`).join('')}</table></details>` : ''}
        </div>`;
      window._odFicha = { patientId, nombre, telefono, pend };
    } catch (err) { el.innerHTML = `<div class="card"><p class="muted">No se pudo cargar el odontograma: ${e(err.message)}</p></div>`; }
  };
  window.odMarcar = async function (id, estado, patientId) {
    if (estado === 'cancelada' && !confirm('¿Quitar esta prestación del plan de tratamiento?')) return;
    try { await apiFetch(`/api/v1/odontologia/prestaciones/${id}`, { method: 'PATCH', body: { estado } }); pintarOdontoFicha(patientId, window._odFicha?.nombre, window._odFicha?.telefono); }
    catch (err) { alert(err.message); }
  };
  function textoPresupuesto() {
    const f = window._odFicha || { pend: [] };
    const total = f.pend.reduce((a, x) => a + (+x.precio || 0), 0);
    return { f, total, lineas: f.pend.map((x) => `• ${[x.pieza, x.caras].filter(Boolean).join(' ')}${x.pieza ? ' — ' : ''}${x.prestacion}${x.precio != null ? ': ' + plata(x.precio) : ''}`) };
  }
  window.odPresupuesto = function () {
    const { f, total } = textoPresupuesto();
    const consultorio = (JSON.parse(localStorage.getItem('mediclick_orgs') || '[]')[0] || {}).org_name || '';
    const prof = userData?.full_name || [userData?.first_name, userData?.last_name].filter(Boolean).join(' ');
    let d = $('odPrint'); if (!d) { d = document.createElement('div'); d.id = 'odPrint'; document.body.appendChild(d); }
    d.innerHTML = `<div style="font-family:system-ui;padding:30px;max-width:720px">
      <h2 style="margin:0">${e(consultorio || 'Presupuesto odontológico')}</h2><p>Od. ${e(prof)}${userData?.medical_license ? ' · M.P. ' + e(userData.medical_license) : ''}</p>
      <h3>Presupuesto</h3><p>Paciente: <b>${e(f.nombre || '')}</b> · Fecha: ${new Date().toLocaleDateString('es-AR')}</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px"><tr><th style="text-align:left;border-bottom:1px solid #999;padding:6px">Pieza</th><th style="text-align:left;border-bottom:1px solid #999;padding:6px">Prestación</th><th style="text-align:right;border-bottom:1px solid #999;padding:6px">Importe</th></tr>
      ${f.pend.map((x) => `<tr><td style="padding:6px;border-bottom:1px solid #eee">${e([x.pieza, x.caras].filter(Boolean).join(' '))}</td><td style="padding:6px;border-bottom:1px solid #eee">${e(x.prestacion)}</td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">${plata(x.precio)}</td></tr>`).join('')}
      <tr><td></td><td style="padding:8px;text-align:right"><b>Total</b></td><td style="padding:8px;text-align:right"><b>${plata(total) || '$ 0'}</b></td></tr></table>
      <p style="font-size:12px;color:#555;margin-top:20px">Presupuesto válido por 30 días. Los valores pueden variar según lo que se encuentre durante el tratamiento.</p></div>`;
    setTimeout(() => window.print(), 50);
  };
  window.odPresupuestoWa = function () {
    const { f, total, lineas } = textoPresupuesto();
    const tel = String(f.telefono || '').replace(/\D/g, '');
    const txt = `Hola ${String(f.nombre || '').split(' ')[0]}, te paso el presupuesto del tratamiento:\n${lineas.join('\n')}\nTotal: ${plata(total)}\nCualquier duda, escribinos.`;
    window.open(`https://wa.me/${tel.startsWith('54') ? tel : '549' + tel}?text=${encodeURIComponent(txt)}`, '_blank');
  };

  // ═══════════════════════════════════════════════════════
  // Sección "Presupuestos y tratamientos"
  // ═══════════════════════════════════════════════════════
  window.loadPresupuestos = async function () {
    const el = main();
    try {
      const l = await apiFetch('/api/v1/odontologia/pendientes');
      const total = l.reduce((a, x) => a + (+x.total || 0), 0);
      el.innerHTML = `<div class="topbar"><h1>Presupuestos y tratamientos</h1></div>
        <div class="stats"><div class="stat-card primary"><div class="stat-value">${l.length}</div><div class="stat-label">Pacientes con tratamiento pendiente</div></div>
          <div class="stat-card"><div class="stat-value" style="font-size:22px">${plata(total) || '$ 0'}</div><div class="stat-label">Total presupuestado pendiente</div></div></div>
        <div class="card">${l.length ? l.map((x) => `<div class="appt-row" style="cursor:pointer" onclick="abrirPaciente('${x.patient_id}')"><div class="who"><strong>${e(x.paciente)}</strong><small>${x.pendientes} prestación${x.pendientes === 1 ? '' : 'es'} pendiente${x.pendientes === 1 ? '' : 's'} · desde ${new Date(x.ultimo).toLocaleDateString('es-AR')}</small></div><b>${plata(x.total)}</b></div>`).join('')
          : '<p class="muted">No hay tratamientos pendientes. Se cargan desde la ficha odontológica de cada consulta.</p>'}</div>`;
    } catch (err) { el.innerHTML = `<div class="card">${e(err.message)}</div>`; }
  };

  // Para odontólogos, "Nueva consulta" abre la ficha odontológica
  const original = window.abrirFormularioHC;
  window.abrirFormularioHC = function (patientId, opts = {}) {
    if (esOdontologo()) return window.abrirFichaOdonto(patientId, opts);
    return original ? original(patientId, opts) : null;
  };
})();
