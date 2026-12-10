#!/usr/bin/env bash
# Prueba de carga contra el entorno de fiscalización (corre en el servidor). Uso: correr.sh <perfil> [nombre]
# Protege producción: si /health de producción tarda más de 2 s tres veces seguidas, corta la prueba.
set -u
PERFIL="${1:-todo}"; NOMBRE="${2:-base}"
D=/opt/mediclick/carga; cd "$D" || exit 1
if [ "$(docker exec trm-fisc-api printenv ENTORNO 2>/dev/null)" != "fiscalizacion" ]; then echo "CARGA error: no hay entorno de fiscalización"; exit 1; fi
# Prueba funcional de turnos (crear, reprogramar, conflictos): sin carga
if [ "$PERFIL" = turnos ]; then
  docker exec -i -w /app trm-fisc-api node - < turnos-smoke.js 2>&1 | sed 's/^SMOKE /CARGA turnos /'
  exit 0
fi

docker exec -i trm-fisc-db psql -q -U trm_fisc -d trm_fiscalizacion -At < seed.sql 2>&1 | grep -E "CARGA|ERROR" | head -5
( umask 077; docker exec -i -w /app trm-fisc-api node - < tokens.js > tokens.json ) || { echo "CARGA error: tokens"; exit 1; }
echo "CARGA consultorios_con_token=$(grep -o '"org"' tokens.json | wc -l) nucleos=$(nproc) replicas_fisc=$(docker ps --filter name=trm-fisc-api --format '{{.Names}}' | wc -l)"

REPLICAS=$(docker ps --format '{{.Names}}' | grep -cE '^trm-fisc-api(-[0-9]+)?$')
if [ "$REPLICAS" -gt 1 ]; then BASE=http://fisc-api-lb:3000; else BASE=http://trm-fisc-api:3000; fi
echo "CARGA replicas_api=$REPLICAS destino=$BASE"
docker exec trm-fisc-db psql -q -U trm_fisc -d trm_fiscalizacion -c "CREATE EXTENSION IF NOT EXISTS pg_stat_statements" >/dev/null 2>&1 && \
  docker exec trm-fisc-db psql -q -U trm_fisc -d trm_fiscalizacion -c "SELECT pg_stat_statements_reset()" >/dev/null 2>&1
rm -f stats.txt prod.txt resultado.json
( while true; do docker stats --no-stream --format '{{.Name}} {{.CPUPerc}} {{.MemUsage}}' $(docker ps --format '{{.Names}}' | grep -E '^(trm-fisc-api|trm-fisc-db|mediclick-api|mediclick-db)' ) >> stats.txt 2>/dev/null; sleep 3; done ) & MON=$!
( lentos=0; while true; do t=$(curl -s -o /dev/null -m 10 -w '%{time_total}' http://127.0.0.1:3100/api/v1/health || echo 10); echo "$t" >> prod.txt
    if awk "BEGIN{exit !($t > 2)}"; then lentos=$((lentos+1)); else lentos=0; fi
    if [ $lentos -ge 3 ]; then echo "CARGA cortada: producción respondió lento 3 veces seguidas" >> corte.txt; docker stop -t 2 trm-k6 >/dev/null 2>&1; fi
    sleep 4; done ) & PROBE=$!

rm -f corte.txt
docker rm -f trm-k6 >/dev/null 2>&1
docker run --rm --name trm-k6 -u 0 --cpus 0.75 --memory 512m --network trm-fiscalizacion_fisc-net \
  -v "$D":/carga -e PERFIL="$PERFIL" -e BASE="$BASE" grafana/k6:latest run --quiet --no-color /carga/k6.js > k6.log 2>&1
kill $MON $PROBE 2>/dev/null; wait $MON $PROBE 2>/dev/null
rm -f tokens.json

[ -f corte.txt ] && cat corte.txt
grep -E "level=error|ERRO" k6.log | head -5 | cut -c1-200 | sed 's/^/CARGA k6 /'
echo "CARGA log_lineas=$(wc -l < k6.log) diag=$(grep -c DIAG k6.log)"; grep -v DIAG k6.log | head -3 | cut -c1-200 | sed 's/^/CARGA log /'
grep -o 'DIAG ep=[a-z_]* status=[0-9]*' k6.log | sort | uniq -c | sort -rn | head -12 | sed 's/^ */CARGA fallas_o_lentos /'
grep -o 'DIAG .*' k6.log | head -6 | cut -c1-220 | sed 's/^/CARGA ejemplo /'
grep -o 'DIAG .*' k6.log | sed -n 's/.*msg=\([^ "]*\).*/\1/p' | sort | uniq -c | sort -rn | head -6 | sed 's/^ */CARGA mensajes /'
echo "CARGA resultado[$NOMBRE] $(cat resultado.json 2>/dev/null || echo '{}')"
for c in $(awk '{print $1}' stats.txt | sort -u); do
  grep -E "^$c " stats.txt | awk -v c="$c" '{gsub("%","",$2); v=$2+0; s+=v; n++; if(v>m)m=v} END{if(n) printf "CARGA cpu %s prom=%.0f%% max=%.0f%% (100%% = 1 núcleo) muestras=%d\n", c, s/n, m, n}'
done
grep -E "^trm-fisc-api" stats.txt | awk '{print $1, $3}' | sort -k2 -h | tail -2 | sed 's/^/CARGA memoria_max /'
sort -n prod.txt | awk '{a[NR]=$1} END{if(NR) printf "CARGA produccion_health p50=%.0fms p95=%.0fms max=%.0fms muestras=%d\n", a[int(NR*0.5)+1]*1000, a[int(NR*0.95)]*1000, a[NR]*1000, NR}'
docker exec trm-fisc-db psql -U trm_fisc -d trm_fiscalizacion -At -c "select 'CARGA db conexiones_max_ahora=' || count(*) from pg_stat_activity where datname='trm_fiscalizacion'"
# Consultas que más tiempo de base consumieron (texto normalizado con $1, $2…: sin datos)
docker exec trm-fisc-db psql -U trm_fisc -d trm_fiscalizacion -At -F ' | ' -c "select round(total_exec_time)::text || 'ms total', calls || ' llamadas', round(mean_exec_time::numeric,2) || 'ms prom', left(regexp_replace(query, '\s+', ' ', 'g'), 150) from pg_stat_statements where query not ilike '%pg_stat%' order by total_exec_time desc limit 8" 2>/dev/null | sed 's/^/CARGA consulta /'
