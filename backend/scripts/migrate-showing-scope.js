import { mysqlPool } from '../src/config/database.js';

const sql = `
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
  for (const statement of sql.split(';').map(value => value.trim()).filter(Boolean)) await connection.query(statement);
  console.log('Showing-code scope migration completed.');
} catch (error) {
  console.error('Migration failed:', error.code || error.name);
  process.exitCode = 1;
} finally {
  connection?.release();
  await mysqlPool.end();
}
