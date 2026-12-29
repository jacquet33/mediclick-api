import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool, PoolClient, QueryResult, types } from 'pg';

// COUNT(*) (int8) y NUMERIC llegan como texto por defecto: las apps esperan números.
// Montos y conteos de este sistema entran holgados en un número de JavaScript.
types.setTypeParser(20, (v: string) => (v === null ? null : Number(v)) as any);
types.setTypeParser(1700, (v: string) => (v === null ? null : Number(v)) as any);
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private pool: Pool;
  private readonly logger = new Logger(DatabaseService.name);

  constructor(private config: ConfigService) {}

  /**
   * Ejecuta una tarea programada solo si ninguna otra copia del servidor la está corriendo
   * (bloqueo de PostgreSQL). Así, con varias instancias, cada recordatorio sale una sola vez.
   */
  async conBloqueo<T>(clave: string, fn: () => Promise<T>): Promise<T | undefined> {
    const client = await this.pool.connect();
    try {
      const r = await client.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [clave]);
      if (!r.rows[0]?.ok) return undefined;
      try {
        return await fn();
      } finally {
        await client.query('SELECT pg_advisory_unlock(hashtext($1))', [clave]).catch(() => undefined);
      }
    } finally {
      client.release();
    }
  }

  async onModuleInit() {
    this.pool = new Pool({
      connectionString: this.config.get<string>('DATABASE_URL'),
      // CURRENT_DATE, now()::date y to_char() en hora argentina: con UTC, desde las 21 la base decía que ya era mañana
      options: '-c timezone=America/Argentina/Buenos_Aires',
      // Conexiones abiertas: se reusan 5 minutos (antes 30 s: cada ráfaga de pedidos tenía que reabrirlas)
      max: Math.max(5, Number(this.config.get('PG_POOL_MAX')) || 20),
      idleTimeoutMillis: Number(this.config.get('PG_IDLE_MS')) || 300_000,
      connectionTimeoutMillis: 5000,
      statement_timeout: 30000,
      keepAlive: true,
    });

    this.pool.on('error', (err) => {
      this.logger.error('Unexpected pool error', err.stack);
    });

    // Verificar conexión
    try {
      const client = await this.pool.connect();
      const res = await client.query('SELECT NOW()');
      this.logger.log(`PostgreSQL connected: ${res.rows[0].now}`);
      client.release();
    } catch (err) {
      this.logger.error('Failed to connect to PostgreSQL', err.stack);
      throw err;
    }

    await this.runMigrations().catch((e) => this.logger.error(`Migraciones: ${e.message}`));
  }

  /**
   * Aplica los .sql de migrations/ que todavía no corrieron (tabla schema_migrations).
   * En una base que ya existía sin registro, se toman como aplicados los archivos hasta el 019
   * (la base se creó con ellos) y el 020 completa lo que faltara. Cada archivo corre en una transacción;
   * si uno falla se registra el error y la API sigue arrancando.
   */
  private async runMigrations() {
    const dir = [join(__dirname, '..', '..', 'migrations'), join(__dirname, 'migrations'), join(process.cwd(), 'src', 'database', 'migrations')]
      .find((d) => existsSync(d));
    if (!dir) return;
    const files = readdirSync(dir).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
    const c = await this.pool.connect();
    // API, réplicas y worker arrancan a la vez: un solo proceso migra, los demás esperan y ven todo aplicado
    await c.query(`SELECT pg_advisory_lock(hashtext('schema_migrations'))`);
    try {
      await c.query(`CREATE TABLE IF NOT EXISTS schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT NOW())`);
      const done = new Set((await c.query('SELECT filename FROM schema_migrations')).rows.map((r) => r.filename));
      // Bases viejas creadas sin registro de migraciones: se toman como aplicadas hasta la 019.
      // Una base nueva (creada con init.sql, p. ej. el entorno de fiscalización) corre todas.
      if (done.size === 0 && process.env.ENTORNO !== 'fiscalizacion') {
        const existing = await c.query(`SELECT to_regclass('public.doctors') IS NOT NULL AS ok`);
        if (existing.rows[0].ok) {
          for (const f of files.filter((f) => f < '020')) {
            await c.query('INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING', [f]);
            done.add(f);
          }
        }
      }
      for (const f of files) {
        if (done.has(f)) continue;
        try {
          await c.query('BEGIN');
          await c.query(readFileSync(join(dir, f), 'utf8'));
          await c.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [f]);
          await c.query('COMMIT');
          this.logger.log(`Migración aplicada: ${f}`);
        } catch (e) {
          await c.query('ROLLBACK').catch(() => undefined);
          this.logger.error(`Migración ${f} falló: ${e.message}`);
        }
      }
    } finally {
      await c.query(`SELECT pg_advisory_unlock(hashtext('schema_migrations'))`).catch(() => undefined);
      c.release();
    }
  }

  async onModuleDestroy() {
    await this.pool.end();
    this.logger.log('PostgreSQL pool closed');
  }

  /** Ejecutar query simple con parámetros */
  async query<T = any>(text: string, params?: any[]): Promise<QueryResult<T>> {
    const start = Date.now();
    try {
      const result = await this.pool.query<T>(text, params);
      const duration = Date.now() - start;
      if (duration > 1000) {
        this.logger.warn(`Slow query (${duration}ms): ${text.substring(0, 80)}`);
      }
      return result;
    } catch (err) {
      this.logger.error(`Query error: ${text.substring(0, 80)}`, err.stack);
      throw err;
    }
  }

  /** Obtener un solo registro o null */
  async queryOne<T = any>(text: string, params?: any[]): Promise<T | null> {
    const result = await this.query<T>(text, params);
    return result.rows[0] || null;
  }

  /** Obtener múltiples registros */
  async queryMany<T = any>(text: string, params?: any[]): Promise<T[]> {
    const result = await this.query<T>(text, params);
    return result.rows;
  }

  /** Transacción con rollback automático en error */
  async transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /** Health check */
  async isHealthy(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }
}
