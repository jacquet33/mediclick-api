// Solo lectura: ID del portfolio comercial dueño de la app de Meta de TusRecetasMed (para agregarlo como socio).
(async () => {
  const id = process.env.META_APP_ID, tok = `${process.env.META_APP_ID}|${process.env.META_APP_SECRET}`;
  const r = await fetch(`https://graph.facebook.com/v21.0/${id}?fields=name,owner_business&access_token=${encodeURIComponent(tok)}`);
  const j = await r.json();
  console.log(`ALTA app="${j.name || '-'}" portfolio="${j.owner_business?.name || '-'}" id=${j.owner_business?.id || '-'} ${j.error ? 'error=' + j.error.message : ''}`);
})().catch((e) => { console.log('ALTA error', e.message); process.exit(1); });
