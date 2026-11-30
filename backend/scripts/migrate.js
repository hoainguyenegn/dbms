import { readFile } from 'node:fs/promises';
import { mysqlPool } from '../src/config/database.js';

const showingScopeSql = `
SET @has_old_index = (SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'event_showings' AND index_name = 'uq_showings_code');
SET @ddl = IF(@has_old_index > 0,
  'ALTER TABLE event_showings DROP INDEX uq_showings_code, ADD UNIQUE KEY uq_showings_event_code (event_id, showing_code)',
  'SELECT 1');
PREPARE scope_migration FROM @ddl;
EXECUTE scope_migration;
DEALLOCATE PREPARE scope_migration;
`;

let connection;
try {
  connection = await mysqlPool.getConnection();
  // The base schema must already exist. Never replay schema/seed on an existing DB.
  for (const statement of showingScopeSql.split(';').map(value => value.trim()).filter(Boolean)) {
    await connection.query(statement);
  }
  const initSql = await readFile(new URL('../../database/mysql/migrations/001_init_schema.sql', import.meta.url), 'utf8');
  const otpTableMatch = initSql.match(/CREATE TABLE IF NOT EXISTS registration_otps[\s\S]*?ENGINE=InnoDB[^;]*;/);
  if (otpTableMatch) await connection.query(otpTableMatch[0]);
  const indexSql = await readFile(new URL('../../database/mysql/migrations/004_catalog_indexes.sql', import.meta.url), 'utf8');
  for (const statement of indexSql.split(';').map(value => value.trim()).filter(Boolean)) {
    await connection.query(statement);
  }
  console.log('Applied 004_catalog_indexes.sql');
  await connection.query('ALTER TABLE users MODIFY username VARCHAR(254) NOT NULL');
  await connection.query('ALTER TABLE registration_otps MODIFY username VARCHAR(254) NOT NULL');
  const [[column]] = await connection.query("SELECT EXTRA AS extra FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'booking_items' AND COLUMN_NAME = 'subtotal_vnd'");
  if (!column) throw new Error('Missing booking_items.subtotal_vnd; initialize base schema first.');
  if (!column.extra.includes('GENERATED')) {
    const [[inconsistent]] = await connection.query('SELECT COUNT(*) AS total FROM booking_items WHERE subtotal_vnd <> unit_price_vnd * quantity');
    if (inconsistent.total) throw new Error('Existing subtotals differ from price × quantity; review data before conversion.');
    await connection.query('ALTER TABLE booking_items DROP COLUMN subtotal_vnd, ADD COLUMN subtotal_vnd BIGINT UNSIGNED GENERATED ALWAYS AS (unit_price_vnd * quantity) STORED');
    console.log('Converted subtotal_vnd to a generated column.');
  }
  console.log('Integration migrations completed.');
} catch (error) {
  console.error('Migration failed:', error.code || error.message);
  process.exitCode = 1;
} finally {
  connection?.release();
  await mysqlPool.end();
}
