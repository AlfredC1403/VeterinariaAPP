# Respaldo externo: preparación, revisión y restauración

Cada sucursal sube a Google Drive archivos cifrados con sus datos: una copia base completa cada 30 días y paquetes con los cambios (cada 3 horas, después de cada cierre de caja y al menos uno al día). Solo el superadmin ve el estado, en la pantalla **Respaldo externo** del grupo Administración. El cajero, el administrador y la ayuda no lo mencionan. Los fallos van solo al log interno.

Los scripts de esta guía se ejecutan en el equipo de Moises, no en las sucursales. Ninguno se incluye en el instalador.

## Archivos y dónde se guardan

| Archivo | Qué es | Dónde va |
|---|---|---|
| `clave-publica.pem` | Clave con la que cada sucursal cifra sus archivos. | Se pega en cada sucursal. Puede copiarse sin riesgo. |
| `clave-privada.pem` | Clave que abre los archivos, cifrada con una frase. | Fuera del repositorio y fuera de las sucursales, con una copia en un segundo lugar. |
| La frase de la clave privada | Abre `clave-privada.pem`. | Separada de la clave privada. |
| `cuenta-moises.json` | Permiso de Google para los scripts de revisión y descarga. | Fuera del repositorio. |
| `base-000001.vcr`, `paquete-000002.vcr` | Archivos cifrados de una sucursal. El número sube de uno en uno. | En Drive, dentro de `Veterinaria Castro respaldos/<sucursal> <código>`. |

> [!WARNING]
> Sin `clave-privada.pem` y su frase no se puede abrir ningún respaldo. No hay forma de recuperarlas. Los scripts se niegan a guardar la clave privada o el permiso dentro del repositorio.

En cada sucursal, la cola de archivos por subir y el permiso cifrado de la cuenta están en `%APPDATA%\Veterinaria Castro\respaldo-externo`. Los datos están en `%APPDATA%\Veterinaria Castro\datos\veterinaria.db`.

## 1. Preparar el equipo de Moises

Los comandos van en **PowerShell**.

1. Instala git:

   ```powershell
   winget install --id Git.Git -e --source winget
   ```

2. Instala Node.js. La aplicación necesita la versión 22 o posterior:

   ```powershell
   winget install --id OpenJS.NodeJS.LTS -e --source winget
   ```

3. Cierra PowerShell y abre una nueva. Comprueba las versiones:

   ```powershell
   git --version
   node --version
   ```

   `node --version` tiene que mostrar `v22` o un número mayor.

4. Clona el repositorio y entra en la carpeta de la aplicación:

   ```powershell
   git clone https://github.com/alfredc1403/veterinariaapp.git
   cd veterinariaapp\app-escritorio
   ```

5. Instala las dependencias:

   ```powershell
   npm ci
   ```

Todos los comandos de las secciones siguientes se ejecutan desde `veterinariaapp\app-escritorio`.

Comprobación:

```powershell
node herramientas/respaldo/restaurar.js
```

La salida empieza con `Falta --carpeta, --clave, --salida.` seguida del uso del script.

## 2. Crear el cliente de Google

El cliente identifica a la aplicación ante Google. Se crea una sola vez y sirve para todas las sucursales y para los scripts.

1. Abre [Google Cloud Console](https://console.cloud.google.com/) con la cuenta de Google donde se guardarán los respaldos.
2. Crea un proyecto nuevo desde el selector de proyectos.
3. En **APIs y servicios** > **Biblioteca**, busca **Google Drive API** y haz clic en **Habilitar**.
4. En **APIs y servicios** > **Pantalla de consentimiento de OAuth**, elige el tipo **Externo** y completa el nombre de la aplicación y el correo de contacto.
5. En **Permisos** (scopes), agrega `https://www.googleapis.com/auth/drive.file`. Es el único permiso que usa la aplicación: solo ve los archivos que ella misma creó.
6. En **Público** (audiencia), haz clic en **Publicar aplicación** para pasarla a producción.

   > [!WARNING]
   > Si la aplicación queda en modo de prueba, Google anula el permiso a los 7 días y las sucursales dejan de subir. El error queda en el log y en la pantalla del superadmin como un problema de permiso.

7. En **APIs y servicios** > **Credenciales**, haz clic en **Crear credenciales** > **ID de cliente de OAuth**, con el tipo **App de escritorio**.
8. Copia el **ID de cliente** y el **Secreto del cliente**.

Comprobación: el cliente aparece en **Credenciales** con el tipo **Escritorio**.

Usa el mismo ID de cliente en todas las sucursales y en `conectar.js`. Con `drive.file`, un cliente distinto no ve los archivos que subió el otro.

## 3. Generar las claves

Se hace una sola vez. Todas las sucursales usan la misma clave pública.

1. Crea las claves en una carpeta fuera del repositorio. `<carpeta-de-claves>` es esa carpeta, por ejemplo `C:\claves-respaldo`:

   ```powershell
   node herramientas/respaldo/generar-claves.js --carpeta <carpeta-de-claves>
   ```

2. Escribe una frase de al menos 12 caracteres y repítela. Lo que se escribe no aparece en pantalla.
3. Copia `clave-privada.pem` y la frase a un segundo lugar fuera de este equipo.

Comprobación: la salida termina con `Guardar la clave privada y la frase fuera de esta computadora.` y en `<carpeta-de-claves>` están `clave-publica.pem` y `clave-privada.pem`.

Si ya existe `clave-privada.pem` en esa carpeta, el script no la reemplaza: sin ella no se abren los respaldos ya subidos.

## 4. Conectar una sucursal

Se hace en la computadora de cada sucursal, con el usuario superadmin.

1. Inicia sesión como superadmin y abre **Respaldo externo**, en el grupo Administración del menú.
2. Haz clic en **Conectar la cuenta**.
3. Completa los campos:

   | Campo | Qué poner |
   |---|---|
   | ID del cliente de Google | El ID de cliente del paso 2. |
   | Secreto del cliente | El secreto del cliente del paso 2. |
   | Clave pública | Todo el contenido de `clave-publica.pem`, desde `-----BEGIN PUBLIC KEY-----` hasta `-----END PUBLIC KEY-----`. |

4. Haz clic en **Conectar**. Se abre el navegador con la página de permiso de Google.
5. Inicia sesión con la cuenta de los respaldos y acepta el permiso. El navegador muestra `Listo. Ya se puede cerrar esta ventana y volver al programa.`

Comprobación: la pantalla muestra el estado `Conectada` y el nombre de la carpeta de la sucursal. En unos minutos, **Último confirmado en la nube** muestra `base-000001.vcr`.

Si el estado dice `Esta computadora no puede cifrar el permiso: no se puede conectar`, Windows no ofrece cifrado para el usuario de la sesión. Inicia sesión en Windows con una cuenta de usuario normal (no invitado) y vuelve a abrir la aplicación.

### Qué hace la sucursal después de conectar

- Sube un archivo a la vez, de 256 KiB en 256 KiB, sin pasar el límite de velocidad (100 KB por segundo si no se cambia; se ajusta de 10 a 10000 en **Cambiar el límite**).
- Una subida cortada sigue desde donde quedó, también después de apagar la computadora.
- Un archivo cuenta como subido solo cuando el tamaño y el MD5 que da Drive coinciden con los del archivo local. Entonces se borra de la cola.
- La copia base completa se arma solo cuando pasan 20 minutos sin ventas.
- Cuando hay 3 copias base o más en Drive, manda a la papelera de Drive todo lo anterior a la penúltima copia base. Siempre quedan las dos últimas copias base con sus paquetes.
- Si un paquete lleva más de 30 días en la cola sin subir, arma una copia base nueva y descarta lo que había antes en la cola.
- Sin cuenta conectada no arma ni guarda nada.

**Subir ahora** empieza la subida sin esperar al siguiente intento.

## 5. Crear el permiso para los scripts

`revisar.js` y `descargar.js` necesitan su propio permiso de la cuenta de Google. Se crea una sola vez.

1. Ejecuta el script. `<id-de-cliente>` y `<secreto>` son los del paso 2. `<ruta-cuenta>` es la ruta del archivo que se crea, fuera del repositorio, por ejemplo `C:\claves-respaldo\cuenta-moises.json`:

   ```powershell
   node herramientas/respaldo/conectar.js --cliente <id-de-cliente> --secreto <secreto> --salida <ruta-cuenta>
   ```

2. Abre en el navegador la dirección que muestra el script y acepta el permiso con la cuenta de los respaldos.

Comprobación: la salida termina con `Listo: <ruta-cuenta>.`

## 6. Revisar las sucursales

Ejecuta la revisión cada día:

```powershell
node herramientas/respaldo/revisar.js --cuenta <ruta-cuenta>
```

Se muestra una línea por sucursal:

```text
Principal 3f2a9c1b | último archivo paquete-000042.vcr del 2026-11-28T21:05:11.000Z | última copia base base-000031.vcr del 2026-11-01T14:20:03.000Z
```

| En la línea | Qué significa | Qué hacer |
|---|---|---|
| `REVISAR` al inicio | La sucursal lleva más de 2 días sin subir nada. | Abre **Respaldo externo** en esa sucursal y revisa **Último problema** y **Por subir desde esta computadora**. |
| `faltan 35, 36` | Faltan esos números después de la última copia base. Sin ellos solo se restaura hasta el número anterior. | Revisa que la sucursal siga subiendo. Si siguen faltando, haz clic en **Subir ahora**. |
| `sin copia base` | La sucursal nunca terminó de subir su primera copia base. | Revisa **Último problema** en la sucursal. |

Las horas de la salida están en UTC.

## 7. Restaurar una sucursal

1. Descarga los archivos de la sucursal. `<sucursal>` es el nombre de la carpeta, como aparece en `revisar.js` (basta con el comienzo si no hay otra que empiece igual). `<carpeta-descarga>` es una carpeta vacía:

   ```powershell
   node herramientas/respaldo/descargar.js --cuenta <ruta-cuenta> --sucursal <sucursal> --carpeta <carpeta-descarga>
   ```

   La salida termina con `<cantidad> archivos de <sucursal> en <carpeta-descarga>.`

2. Arma la base. `<ruta-clave>` es la ruta de `clave-privada.pem` y `<ruta-base>` es el archivo que se crea, por ejemplo `C:\restaurar\veterinaria.db`. Si ya existe, el script no lo reemplaza:

   ```powershell
   node herramientas/respaldo/restaurar.js --carpeta <carpeta-descarga> --clave <ruta-clave> --salida <ruta-base>
   ```

3. Escribe la frase de la clave privada.

   El script toma la copia base más nueva, le aplica sus paquetes en orden y compara las filas y los totales de cada tabla con los que anotó la sucursal en el último paquete. Para usar una copia base anterior, agrega `--base <número>`, por ejemplo `--base 12`.

4. Revisa la fecha del `Último paquete` que muestra la salida. Si falta el último paquete de todos, el script no lo puede notar: la fecha tiene que coincidir con la última subida que muestra `revisar.js`.
5. En la computadora de la sucursal, cierra la aplicación.
6. Guarda aparte el contenido de `%APPDATA%\Veterinaria Castro\datos`, por si hace falta volver atrás.
7. Copia `<ruta-base>` a `%APPDATA%\Veterinaria Castro\datos\veterinaria.db` y borra `veterinaria.db-wal` y `veterinaria.db-shm` si existen en esa carpeta.
8. Abre la aplicación e inicia sesión como superadmin.
9. Si es otra computadora o se reinstaló Windows, conecta la cuenta otra vez como en el paso 4.

Comprobación: la salida del paso 3 muestra una línea por tabla con sus filas y `Filas y totales iguales a los del último paquete.` En la aplicación, los reportes del último día muestran las ventas esperadas.

La base restaurada recibe un código nuevo, así que la sucursal sube a una carpeta nueva con una copia base nueva. La carpeta anterior queda en Drive sin cambios.

## Problemas comunes

Todos estos casos quedan en el log interno (pantalla `respaldo nube`) una vez por día y en **Último problema** de la pantalla del superadmin. Nada aparece en las pantallas del cajero ni del administrador.

| Problema | Qué hace la sucursal | Qué hacer |
|---|---|---|
| Sin internet o Drive no responde | Reintenta a los 5 minutos y alarga la espera hasta una hora. La cola sigue guardada. | Nada. Al volver la conexión sube lo pendiente en orden. |
| Permiso vencido o anulado | Reintenta cada 6 horas. | En **Respaldo externo**, haz clic en **Cambiar la cuenta** y conecta otra vez. Revisa que la aplicación de Google esté publicada (paso 2.6). |
| La cuenta de Drive está llena | Reintenta cada 6 horas. | Libera espacio en Drive o vacía la papelera de Drive. |
| Alguien borró la carpeta de la sucursal en Drive | Crea la carpeta otra vez, arma una copia base nueva y descarta la cola anterior. | Nada. |
| `la frase no corresponde a la clave privada` al restaurar | La frase es incorrecta o `--clave` apunta a otro archivo. | Ejecuta el script otra vez y escribe la frase con cuidado. |
| `no se abre con esta clave privada` al restaurar | La sucursal cifró los archivos con otra clave pública. | Usa la clave privada que corresponde a la clave pública pegada en esa sucursal. |
| `Falta el paquete <número>` al restaurar | Falta un archivo en medio de la descarga. | Descarga otra vez. Si sigue faltando, restaura con `--base` desde una copia base anterior o acepta perder lo posterior. |
