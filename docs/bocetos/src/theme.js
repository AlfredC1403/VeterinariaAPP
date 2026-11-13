// Tema que se aplica: el elegido con el botón si es válido; si no, el del sistema.
export function initialTheme(chosen, prefersDark) {
  if (chosen === 'dark' || chosen === 'light') return chosen;
  return prefersDark ? 'dark' : 'light';
}
