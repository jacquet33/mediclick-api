/* Equipo: a qué médicos les maneja la agenda cada secretaria, y quién envía los avisos de turno de cada médico. */
(() => {
  let equipo = [];
  const url = (r) => `/api/v1/organizations/${orgIdActual()}/members/${r}`;

  window.quienesManeja = (m, todos) => {
    equipo = todos;
    const meds = todos.filter((x) => x.member_type === 'doctor'), a = m.medicos_asignados;
    const txt = !a ? 'Todos los médicos' : meds.filter((x) => a.includes(x.doctor_id)).map((x) => x.full_name).join(', ') || 'Ninguno';
    return `<div style="max-width:260px"><div style="font-size:13px">${esc(txt)}</div>${meds.length > 1 ? `<button class="btn btn-sm btn-outline" style="margin-top:6px" onclick="elegirMedicosDe('${m.staff_id}')">Elegir médicos</button>` : ''}</div>`;
  };

  window.avisosDe = (m) => {
    const o = [['manual', 'A mano y si el paciente lo pide'], ['secretaria', 'Solo a mano, los envía la secretaria'], ['auto', 'Automáticos']];
    return `<select aria-label="Avisos de ${esc(m.full_name)}" style="max-width:260px;padding:7px 9px;font:inherit;font-size:13px;border:1px solid #cbd5e1;border-radius:9px;background:#fff" onchange="guardarAvisos('${m.doctor_id}',this)">${o.map(([v, t]) => `<option value="${v}" ${m.avisos === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
  };

  window.guardarAvisos = async (id, el) => {
    try { await apiFetch(url(`medico/${id}/avisos`), { method: 'PUT', body: { modo: el.value } }); } catch (e) { alert(e.message); }
    loadEquipo();
  };

  window.elegirMedicosDe = (id) => {
    const m = equipo.find((x) => x.staff_id === id), meds = equipo.filter((x) => x.member_type === 'doctor'), a = m.medicos_asignados;
    const back = document.createElement('div'); back.className = 'ag-back';
    const fila = 'display:flex;gap:10px;align-items:center;padding:9px 0', caja = 'width:20px;height:20px;flex:none';
    back.innerHTML = `<div class="ag-sheet" role="dialog" aria-modal="true" style="max-width:460px"><h2 style="margin:0 0 4px">Médicos de ${esc(m.full_name)}</h2>
      <p class="muted" style="margin:0 0 14px">Ve y maneja la agenda, la sala de espera y los recordatorios solo de los que marques.</p>
      <label style="${fila};font-weight:600"><input type="checkbox" id="smTodos" ${a ? '' : 'checked'} style="${caja}"> Todos, incluso los que se sumen después</label>
      <div id="smLista">${meds.map((x) => `<label style="${fila};border-top:1px solid #eef2f7"><input type="checkbox" class="sm" value="${x.doctor_id}" ${a && a.includes(x.doctor_id) ? 'checked' : ''} style="${caja}"> <span>${esc(x.full_name)}${x.specialty ? `<br><small class="muted">${esc(x.specialty)}</small>` : ''}</span></label>`).join('')}</div>
      <p id="smMsg" class="error"></p><div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px"><button class="btn btn-sm btn-outline" id="smNo">Cancelar</button><button class="btn btn-sm btn-primary" id="smOk">Guardar</button></div></div>`;
    document.body.appendChild(back);
    const $ = (s) => back.querySelector(s), pintar = () => { $('#smLista').style.opacity = $('#smTodos').checked ? 0.45 : 1; };
    $('#smTodos').onchange = pintar; pintar();
    back.querySelectorAll('.sm').forEach((c) => { c.onchange = () => { $('#smTodos').checked = false; pintar(); }; });
    $('#smNo').onclick = () => back.remove(); back.onclick = (e) => { if (e.target === back) back.remove(); };
    $('#smOk').onclick = async () => {
      const ids = [...back.querySelectorAll('.sm:checked')].map((c) => c.value), todos = $('#smTodos').checked;
      if (!todos && !ids.length) { $('#smMsg').textContent = 'Marcá al menos un médico, o "Todos".'; return; }
      try { await apiFetch(url(`staff/${id}/medicos`), { method: 'PUT', body: { doctorIds: todos ? null : ids } }); back.remove(); loadEquipo(); } catch (e) { $('#smMsg').textContent = e.message; }
    };
  };
})();
