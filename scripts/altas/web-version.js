// Diagnóstico: qué versión de las páginas públicas está sirviendo el servidor.
(async () => {
  const B = `http://127.0.0.1:${process.env.PORT || 3000}`;
  for (const [ruta, marcas] of [['/', ['link-medico', 'searchCity']], ['/para-medicos.html', ['demoForm', 'pais-bar', 'para-quien']], ['/para-medicos', ['demoForm']]]) {
    const r = await fetch(B + ruta).catch(() => null);
    const t = r ? await r.text() : '';
    console.log(`ALTA ${ruta} HTTP ${r ? r.status : 'x'} cache=${r?.headers.get('cache-control') || '-'} ` + marcas.map((m) => `${m}=${t.includes(m)}`).join(' '));
  }
})();
