export function loadConfig(env = process.env) {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error('Falta la variable DATABASE_URL');
  return {
    databaseUrl,
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? '127.0.0.1',
    secureCookies: env.SECURE_COOKIES !== 'false',
    sessionIdleMinutes: Number(env.SESSION_IDLE_MINUTES ?? 30),
    timeZone: env.APP_TIME_ZONE ?? 'America/Tegucigalpa',
  };
}
