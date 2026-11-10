import { createServer } from 'node:http';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { logEvent } from './log.js';

const config = loadConfig();
const pool = createPool(config.databaseUrl);
const applied = await migrate(pool);
if (applied.length) logEvent('info', 'migrations_applied', { applied });

const server = createServer(createApp({ pool, config }));
server.listen(config.port, config.host, () => {
  logEvent('info', 'server_started', { host: config.host, port: config.port });
});

const shutdown = () => {
  server.close(() => pool.end().then(() => process.exit(0)));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
