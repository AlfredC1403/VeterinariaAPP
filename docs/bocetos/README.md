# Bocetos

Bocetos navegables de la aplicación final para que el cliente apruebe las pantallas y elija un diseño (Fase 0 del plan). Hay un archivo por diseño en `designs/`: todos tienen las mismas pantallas y datos de ejemplo, y cambian los colores, las letras y el marco. Cada archivo se abre con doble clic y funciona sin internet; lo que se registra se pierde al cerrar la página.

| Diseño                         | Archivo                          |
| ------------------------------ | -------------------------------- |
| Actual (el de la web temporal) | `designs/bocetos-actual.html`    |
| Terracota                      | `designs/bocetos-terracota.html` |
| Verde                          | `designs/bocetos-verde.html`     |

El cliente eligió Terracota con los colores de Actual y el recuadro Vendido hoy de Actual (decisión 14 de [`../06_plan_fases.md`](../06_plan_fases.md)). Cómo se combinan está en [`aplicar-diseno.md`](aplicar-diseno.md), sección Diseño elegido.

La barra de arriba cambia entre cajero y administrador. El botón Modo oscuro cambia entre los colores claros y los oscuros. El administrador de la web temporal ve los tres en la sección Diseños.

## Stack

| Capa                  | Tecnología                                                                                                | Versión        |
| --------------------- | --------------------------------------------------------------------------------------------------------- | -------------- |
| Pantallas y controles | JavaScript sin framework, con los componentes y estilos de la web temporal (`inventario-temporal/public`) |                |
| Fuentes               | Nunito (de la web temporal), `@fontsource/inter` y `@fontsource/plus-jakarta-sans`                        | 5.3.0          |
| Empaquetado           | `build.mjs`, que junta módulos, CSS, fuentes y logo en un HTML por diseño                                 | Node.js 22     |
| Pruebas               | `node:test`                                                                                               | Node.js 22     |
| Lint y formato        | ESLint y Prettier                                                                                         | 9.39.1 y 3.6.2 |

## Requisitos

- Node.js 22 o superior, solo para volver a generar los archivos o ejecutar las pruebas. Para ver los bocetos basta un navegador.

## Ejecución

Abre el archivo del diseño en el navegador.

Para volver a generarlos después de cambiar algo en `src/` o en la web temporal, desde `docs/bocetos`:

```bash
npm install
npm run build
```

## Comandos

| Comando          | Qué hace                                                         |
| ---------------- | ---------------------------------------------------------------- |
| `npm run build`  | Genera un HTML por diseño en `designs/`                          |
| `npm run check`  | Falla si algún archivo de `designs/` no coincide con las fuentes |
| `npm test`       | Pruebas del empaquetador y de la lógica de venta                 |
| `npm run lint`   | ESLint y Prettier                                                |
| `npm run format` | Da formato con Prettier                                          |

## Estructura

```text
docs/bocetos/
├── designs/            archivos generados, uno por diseño
├── build.mjs           empaquetador
├── src/                pantallas, datos de ejemplo y ayuda, iguales para todos los diseños
│   ├── styles/         tokens y estilos comunes: marco, pantallas e Inicio
│   └── designs/        un directorio por diseño: tokens.css, frame.css y fonts.css si tiene letras propias
│       └── designs.json   lista de diseños con su nombre y archivo
└── test/               pruebas
```

Cómo agregar un diseño o pasar el elegido a la aplicación está en [`aplicar-diseno.md`](aplicar-diseno.md). Qué punto de la propuesta cubre cada pantalla está en [`../07_trazabilidad_bocetos.md`](../07_trazabilidad_bocetos.md).
