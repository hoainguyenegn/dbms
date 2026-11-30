import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import mysql from 'mysql2/promise';
import { createClient } from 'redis';

const CATEGORIES = ['MUSIC', 'THEATER', 'SPORTS', 'WORKSHOP', 'FESTIVAL', 'EXHIBITION', 'COMEDY', 'ESPORTS', 'CLASSIC', 'SPECIAL'];
const CITIES = ['HCM', 'HN', 'DN', 'CT', 'DL'];

export function resolveMysqlAdminConfig() {
  if (process.env.DEMO_MYSQL_ADMIN_PASSWORD || process.env.MYSQL_ROOT_PASSWORD) {
    return {
      host: process.env.MYSQL_HOST || '127.0.0.1',
      port: Number(process.env.MYSQL_PORT || 3306),
      user: process.env.DEMO_MYSQL_ADMIN_USER || 'root',
      password: process.env.DEMO_MYSQL_ADMIN_PASSWORD || process.env.MYSQL_ROOT_PASSWORD,
    };
  }
  const container = JSON.parse(execFileSync('docker', ['inspect', 'eventbox-mysql'], { encoding: 'utf8' }))[0];
  const envMap = Object.fromEntries(container.Config.Env.map((entry) => {
    const idx = entry.indexOf('=');
    return [entry.slice(0, idx), entry.slice(idx + 1)];
  }));
  return {
    host: '127.0.0.1',
    port: Number(container.NetworkSettings.Ports['3306/tcp'][0].HostPort),
    user: 'root',
    password: envMap.MYSQL_ROOT_PASSWORD,
  };
}

export async function applySqlFile(connection, relativePath, transform = (s) => s) {
  const sql = transform(await readFile(new URL(relativePath, import.meta.url), 'utf8'));
  for (const statement of sql.split(';').map((s) => s.trim()).filter(Boolean)) {
    await connection.query(statement);
  }
}

export async function createIsolatedContext(label) {
  const suffix = randomBytes(5).toString('hex');
  const schema = `eventbox_${label}_${suffix}`;
  const redisPrefix = `${label}:${suffix}:`;
  const adminCfg = resolveMysqlAdminConfig();

  const db = await mysql.createConnection({
    ...adminCfg,
    multipleStatements: true,
    charset: 'utf8mb4',
    timezone: 'Z',
  });
  await db.query("SET time_zone = '+00:00'");
  await db.query(`CREATE DATABASE ${schema} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await db.query(`USE ${schema}`);

  for (const file of [
    '../../../database/mysql/migrations/001_init_schema.sql',
    '../../../database/mysql/migrations/002_showing_code_scope.sql',
    '../../../database/mysql/migrations/003_registration_otps.sql',
    '../../../database/mysql/migrations/004_catalog_indexes.sql',
  ]) {
    await applySqlFile(db, file, (s) => s.replaceAll('event_ticketing', schema));
  }

  const redis = createClient({
    socket: {
      host: process.env.REDIS_HOST || '127.0.0.1',
      port: Number(process.env.REDIS_PORT || 6379),
      connectTimeout: 3000,
    },
    password: process.env.REDIS_PASSWORD || undefined,
  });
  await redis.connect();

  return { adminCfg, schema, redisPrefix, db, redis };
}

export async function cleanupIsolatedContext({ db, pool, redis, schema, redisPrefix }) {
  if (redis?.isOpen) {
    for await (const batch of redis.scanIterator({ MATCH: `${redisPrefix}*`, COUNT: 1000 })) {
      const keys = Array.isArray(batch) ? batch : [batch];
      if (keys.length) await redis.del(keys);
    }
    await redis.quit();
  }
  if (pool) await pool.end();
  if (db) {
    await db.query(`DROP DATABASE IF EXISTS ${schema}`);
    await db.end();
  }
}

export async function seedScaleMysqlCatalog(queryable, totalEvents, codePrefix = 'IDX', batchSize = 500) {
  const baseMs = new Date('2027-01-01T00:00:00Z').getTime();
  const eventIds = [];

  for (let start = 0; start < totalEvents; start += batchSize) {
    const count = Math.min(batchSize, totalEvents - start);
    const values = [];
    for (let offset = 0; offset < count; offset += 1) {
      const i = start + offset;
      const category = i % 50 === 0 ? 'SPECIAL' : CATEGORIES[i % (CATEGORIES.length - 1)];
      const title = i % 100 === 0 ? `Đêm nhạc Giao hưởng Số ${i}` : `Sự kiện Giải trí Số ${i}`;
      values.push([`${codePrefix}-${String(i).padStart(6, '0')}`, title, category, i % 10 === 0 ? 'DRAFT' : 'PUBLISHED', `Mô tả dữ liệu ${i}`]);
    }
    const [result] = await queryable.query('INSERT INTO events (event_code, title, category, status, description) VALUES ?', [values]);
    for (let offset = 0; offset < count; offset += 1) eventIds.push(result.insertId + offset);
  }

  for (let start = 0; start < totalEvents; start += batchSize) {
    const count = Math.min(batchSize, totalEvents - start);
    const showingValues = [];
    for (let offset = 0; offset < count; offset += 1) {
      const i = start + offset;
      const eventId = eventIds[i];
      for (let s = 0; s < 2; s += 1) {
        const dayOffset = ((i * 2 + s) % 365) * 86400000;
        const startsAt = new Date(baseMs + dayOffset);
        const endsAt = new Date(baseMs + dayOffset + 7200000);
        const salesStart = new Date(baseMs - 864000000);
        const salesEnd = new Date(startsAt.getTime() - 3600000);
        const city = CITIES[(i + s) % CITIES.length];
        showingValues.push([eventId, `S${s + 1}`, `Địa điểm ${city}`, city, salesStart, salesEnd, startsAt, endsAt]);
      }
    }
    await queryable.query(
      'INSERT INTO event_showings (event_id, showing_code, venue_name, city_code, sales_start_at, sales_end_at, starts_at, ends_at) VALUES ?',
      [showingValues],
    );
  }
  await queryable.query('ANALYZE TABLE events, event_showings');
  return { baseMs, eventIds };
}

export async function seedRedisCatalogWithManualIndexes(redis, prefix, count, baseMs, codePrefix = 'IDX') {
  const pipe = redis.multi();
  for (let i = 0; i < count; i += 1) {
    const city = CITIES[i % CITIES.length];
    const category = i % 50 === 0 ? 'SPECIAL' : CATEGORIES[i % (CATEGORIES.length - 1)];
    const startsTs = Math.floor((baseMs + (i % 365) * 86400000) / 1000);
    pipe.hSet(`${prefix}evt:${i}`, {
      event_code: `${codePrefix}-${String(i).padStart(6, '0')}`,
      city,
      category,
      starts_ts: String(startsTs),
    });
    pipe.sAdd(`${prefix}idx:city:${city}`, String(i));
    pipe.sAdd(`${prefix}idx:cat:${category}`, String(i));
    pipe.zAdd(`${prefix}idx:starts`, [{ score: startsTs, value: String(i) }]);
  }
  await pipe.exec();
}
