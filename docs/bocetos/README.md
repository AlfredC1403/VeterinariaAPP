# Bocetos

Bocetos navegables de la aplicación final para que el cliente apruebe las pantallas antes de programarlas (Fase 0 del plan). Todo queda en un solo archivo, `bocetos.html`, que se abre con doble clic y funciona sin internet. Los datos son de ejemplo y lo que se registra se pierde al cerrar la página.

La barra gris de arriba cambia entre cajero y administrador. El botón Modo oscuro cambia entre los colores claros y los oscuros.

## Stack

| Capa           | Tecnología                                                                                                  | Versión        |
| -------------- | ----------------------------------------------------------------------------------------------------------- | -------------- |
| Pantallas      | JavaScript sin framework, con los componentes y estilos de la web temporal (`inventario-temporal/public`)   |                |
| Tema           | `src/theme.css`: colores claros y oscuros, medidas y tipografía Source Sans 3 (`@fontsource/source-sans-3`) | 5.3.1          |
| Empaquetado    | `build.mjs`, que junta módulos, CSS, fuentes y logo en un solo HTML                                         | Node.js 22     |
| Pruebas        | `node:test`                                                                                                 | Node.js 22     |
| Lint y formato | ESLint y Prettier                                                                                           | 9.39.1 y 3.6.2 |

## Requisitos

- Node.js 22 o superior, solo para volver a generar el archivo o ejecutar las pruebas. Para ver los bocetos basta un navegador.

## Ejecución

Abre `bocetos.html` en el navegador.

Para volver a generarlo después de cambiar algo en `src/` o en la web temporal, desde `docs/bocetos`:

```bash
npm install
npm run build
```

## Comandos

| Comando          | Qué hace                                            |
| ---------------- | --------------------------------------------------- |
| `npm run build`  | Genera `bocetos.html`                               |
| `npm run check`  | Falla si `bocetos.html` no coincide con las fuentes |
| `npm test`       | Pruebas del empaquetador y de la lógica de venta    |
| `npm run lint`   | ESLint y Prettier                                   |
| `npm run format` | Da formato con Prettier                             |

## Estructura

```text
docs/bocetos/
├── bocetos.html   archivo generado que se entrega al cliente
├── build.mjs      empaquetador
├── src/           pantallas, datos de ejemplo, ayuda, tema y estilos propios
└── test/          pruebas
```

Qué punto de la propuesta cubre cada pantalla está en [`../07_trazabilidad_bocetos.md`](../07_trazabilidad_bocetos.md).
