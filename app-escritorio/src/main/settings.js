const THEMES = new Set(['light', 'dark']);

export function getSettings(db) {
  const row = db.prepare('SELECT branch_name, theme FROM branch_settings WHERE id = 1').get();
  return { branchName: row.branch_name, theme: row.theme };
}

export function setTheme(db, theme) {
  if (!THEMES.has(theme)) throw new TypeError('Tema no válido');
  db.prepare('UPDATE branch_settings SET theme = ?, updated_at = ?, change_count = change_count + 1 WHERE id = 1').run(
    theme,
    new Date().toISOString(),
  );
  return getSettings(db);
}
