// Colores, letras y medidas de las páginas que se imprimen (ticket y reporte en PDF). Esas páginas se imprimen solas,
// sin tokens.css, así que sus valores salen de aquí y no se escriben en cada página (RD-15).
export const PRINT_COLORS = {
  paper: '#fff',
  ink: '#000',
  // Texto secundario: notas y datos debajo del principal.
  inkSoft: '#333',
  // Filas anuladas.
  inkMuted: '#555',
  rule: '#999',
};

export const PRINT_FONTS = {
  text: "'Segoe UI', Arial, sans-serif",
  mono: "'Courier New', Courier, monospace",
};

// Líneas del ticket de la térmica.
export const PRINT_TICKET = {
  rule: '0.3mm',
  ruleThick: '0.8mm',
};

// Tamaños de letra del reporte en PDF, en puntos.
export const PRINT_SIZES = {
  title: '16pt',
  heading: '11pt',
  body: '9pt',
  small: '8pt',
};

// Espacios y líneas del reporte en PDF.
export const PRINT_SPACE = {
  cellY: '3pt',
  cellX: '4pt',
  gapSm: '4pt',
  gapMd: '6pt',
  gapLg: '14pt',
  gapXl: '16pt',
  footerSide: '10mm',
  ruleThin: '0.5pt',
  ruleThick: '1pt',
  lineHeight: '1.3',
};
