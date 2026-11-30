import { mysqlPool } from '../src/config/database.js';
import { seedDemoDataset } from './data/demoDataset.js';

try {
  const result = await seedDemoDataset(mysqlPool, process.env.DEMO_BASE_TIME ? new Date(process.env.DEMO_BASE_TIME) : new Date());
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error('Demo seed failed:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await mysqlPool.end();
}
