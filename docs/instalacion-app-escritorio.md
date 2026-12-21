# Instalar y actualizar la aplicación de escritorio

El mismo instalador instala la aplicación la primera vez y la actualiza después. Corre en Windows 10 y 11 de 64 bits, no necesita internet ni permisos de administrador, y no instala nada aparte.

## Qué instala y dónde

| Qué | Dónde |
|---|---|
| Programa | `%LOCALAPPDATA%\Programs\Veterinaria Castro`, o la carpeta que se elija al instalar |
| Base de datos de la sucursal | `%APPDATA%\Veterinaria Castro\datos\veterinaria.db` |
| Copia diaria y copia de antes de actualizar | `%APPDATA%\Veterinaria Castro\copias` (`copia-diaria.db` y `antes-de-actualizar.db`) |
| Registro de errores de la actualización | `%APPDATA%\Veterinaria Castro\datos\errores.log` |
| Accesos directos | Escritorio y menú Inicio, con el nombre **Veterinaria Castro** |

La aplicación se instala para el usuario de Windows que ejecuta el instalador, y los datos quedan en la carpeta de ese usuario.

> [!WARNING]
> Instala, actualiza y usa la aplicación siempre con el mismo usuario de Windows. Con otro usuario, la aplicación abre una base vacía y pide preparar la computadora otra vez.

Actualizar, reinstalar o desinstalar no toca la carpeta `%APPDATA%\Veterinaria Castro`.

## 1. Obtener el instalador

El instalador se llama `veterinaria-castro-<versión>-instalador.exe`, donde `<versión>` es el número de la versión, por ejemplo `1.0.0`.

1. En GitHub, abre la pestaña **Actions** del repositorio y elige la última ejecución en verde del flujo **App de escritorio** sobre `main`.
2. En **Artifacts**, descarga `instalador-windows`.
3. Descomprime el `.zip` descargado. Adentro está el instalador.
4. Copia el instalador a una memoria USB para llevarlo a la sucursal.

Para comprobarlo, haz clic derecho sobre el instalador, elige **Propiedades** y abre la pestaña **Detalles**. **Versión del producto** muestra el mismo número que el nombre del archivo.

## 2. Instalar por primera vez

1. Cierra cualquier otro programa abierto en la computadora de la sucursal.
2. Haz doble clic en el instalador.
3. Windows muestra el aviso **Windows protegió su PC**, porque el instalador no tiene firma de código. Haz clic en **Más información** y luego en **Ejecutar de todas formas**.
4. En la bienvenida, haz clic en **Siguiente**.
5. Deja la carpeta sugerida y haz clic en **Instalar**.
6. En la última pantalla, deja marcada la casilla **Ejecutar Veterinaria Castro** y haz clic en **Terminar**.

La aplicación abre la pantalla **Preparar esta computadora**.

## 3. Preparar la computadora

Esta pantalla aparece una sola vez, en la primera apertura.

1. Escribe el nombre de la sucursal.
2. Escribe el usuario y la clave del superadmin. Anota la clave en un lugar seguro: no se puede recuperar desde la aplicación.
3. Escribe la clave inicial del administrador y la del cajero. Cada uno la cambia al entrar por primera vez.
4. Deja marcada la casilla **Empezar en modo pruebas** durante la etapa en que la sucursal usa la aplicación junto al libro. Desmárcala solo si la sucursal empieza directamente en uso normal.
5. Haz clic en **Preparar**.

La aplicación pasa a **Iniciar sesión**. Debajo de **Ayuda para entrar** se ve la versión instalada, por ejemplo `Versión 1.0.0`.

Para comprobar el modo pruebas, entra con el superadmin y abre **Configuración**. El panel **Puesta en marcha** muestra el interruptor **Modo pruebas** en `Sí`. Solo el superadmin ve ese panel.

Después, configura el respaldo externo desde la pantalla **Respaldo externo**, con el superadmin.

## 4. Actualizar

La actualización se hace con el instalador de la versión nueva, en la misma computadora y con el mismo usuario de Windows.

1. Pide al cajero que termine la venta o el cobro que tenga en curso. El instalador cierra la aplicación si está abierta, y lo que no se guardó se pierde.
2. Haz doble clic en el instalador de la versión nueva y acepta el aviso de Windows como en el paso 3 de la instalación.
3. Si la aplicación está abierta, el instalador avisa que la va a cerrar. Haz clic en **Aceptar**.
4. Haz clic en **Siguiente** y luego en **Instalar**. La carpeta ya viene puesta: déjala igual.
5. Espera a que termine. El instalador guarda una copia de la base, reemplaza el programa y aplica los cambios a la base. Con una base grande puede tardar varios minutos.
6. Haz clic en **Terminar** con la casilla **Ejecutar Veterinaria Castro** marcada.

Para comprobarlo:

1. En **Iniciar sesión**, la versión muestra el número nuevo.
2. Entra con un usuario y revisa que las ventas y el inventario de los últimos días estén.
3. Abre `%APPDATA%\Veterinaria Castro\copias` en el Explorador de archivos. `antes-de-actualizar.db` tiene la fecha y hora de la actualización.

### Si la actualización de la base falla

Si los cambios a la base no se pueden aplicar, el instalador no deja nada a medias:

- La base queda como estaba antes de actualizar.
- El instalador vuelve a dejar la versión anterior, que abre con los mismos datos.
- Muestra el aviso **No se pudo actualizar la base de datos de la sucursal**.

Volver a dejar la versión anterior puede tardar hasta un minuto. Mientras el instalador muestra **Volviendo a la versión** o **Reintentando volver a la versión**, no cierres el instalador ni apagues la computadora.

La sucursal puede seguir trabajando con la versión anterior. El detalle del problema queda en `%APPDATA%\Veterinaria Castro\datos\errores.log`. Lleva ese archivo y `antes-de-actualizar.db` para revisarlos.

Si tampoco se puede volver a dejar la versión anterior, el aviso dice **tampoco se pudo volver a dejar la versión** con el número de esa versión. La base queda como estaba. Ejecuta el instalador de esa versión, como en la sección 2: la aplicación abre con los mismos datos.

### Versión más vieja que la instalada

El instalador no instala una versión más vieja encima de una más nueva. Muestra un aviso con las dos versiones y no cambia nada. Para volver a una versión anterior, lee la sección 6.

## 5. Desinstalar

1. Abre **Configuración** de Windows y entra a **Aplicaciones**.
2. Busca **Veterinaria Castro** y haz clic en **Desinstalar**.
3. Confirma.

El programa y los accesos directos se quitan. La carpeta `%APPDATA%\Veterinaria Castro` queda con la base y las copias. Al instalar de nuevo con el mismo usuario de Windows, la aplicación abre con los mismos datos y no pide preparar la computadora.

## 6. Volver a la base de antes de actualizar

Este procedimiento reemplaza la base de la sucursal por la copia que el instalador guardó antes de la última actualización. Todo lo registrado después de esa actualización se pierde.

> [!WARNING]
> La versión que se va a usar después tiene que ser la anterior a la actualización. Una versión nueva vuelve a aplicar los cambios a la copia, y una base actualizada no abre con la versión anterior.

1. Cierra la aplicación.
2. Desinstala la aplicación como en la sección 5.
3. Abre PowerShell y guarda aparte la base actual:

   ```powershell
   $datos = "$env:APPDATA\Veterinaria Castro\datos"
   New-Item -ItemType Directory -Force "$env:APPDATA\Veterinaria Castro\base-reemplazada" | Out-Null
   Move-Item "$datos\veterinaria.db*" "$env:APPDATA\Veterinaria Castro\base-reemplazada"
   ```

4. Copia la copia de antes de actualizar como base de la sucursal:

   ```powershell
   Copy-Item "$env:APPDATA\Veterinaria Castro\copias\antes-de-actualizar.db" "$datos\veterinaria.db"
   ```

5. Instala la versión anterior como en la sección 2.

La aplicación abre en **Iniciar sesión**, con la versión anterior y los datos de antes de la actualización.

## Avisos del instalador

| Aviso | Qué hacer |
|---|---|
| Esta computadora tiene una versión más nueva | Usa el instalador de una versión igual o más nueva que la instalada. No se cambió nada. |
| No se pudo guardar una copia de la versión instalada | Libera espacio en el disco y ejecuta el instalador otra vez. No se cambió nada. |
| No se pudo actualizar la base de datos de la sucursal | La versión anterior quedó instalada y funciona. Revisa `errores.log` como en la sección 4. |
| No se pudo actualizar la base de datos de la sucursal y tampoco se pudo volver a dejar la versión | Ejecuta el instalador de la versión que nombra el aviso, como en la sección 2. |
| No se pudo preparar la base de datos de la sucursal | La base quedó como estaba. Cierra la aplicación si está abierta y ejecuta el instalador otra vez. Si sale el mismo aviso, sigue la sección 6. |
| No se pudo cerrar Veterinaria Castro | Cierra la aplicación a mano y haz clic en **Reintentar**. |
