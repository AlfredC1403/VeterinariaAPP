# Desplegar el inventario temporal en un servidor con Ubuntu

La guía parte de un VPS con Ubuntu 24.04 recién instalado, acceso por SSH con un usuario con `sudo` y un dominio que apunta a la IP del servidor. Termina con la aplicación respondiendo en `https://<dominio>` y un respaldo diario verificado de la base de datos.

La aplicación escucha en `127.0.0.1:3000`. Nginx recibe las peticiones en los puertos 80 y 443 y las reenvía a ese puerto.

En toda la guía, cambia `<dominio>` por el dominio del servidor, por ejemplo `inventario.ejemplo.com`.

## Antes de empezar

- Acceso por SSH al servidor con un usuario que pueda usar `sudo`.
- Un registro DNS de tipo `A` que apunte `<dominio>` a la IP del servidor.
- Acceso de administrador al repositorio en GitHub, para registrar la clave de despliegue.

## 1. Preparar el sistema

1. Actualiza los paquetes:

   ```bash
   sudo apt update
   sudo apt upgrade -y
   ```

2. Instala git y curl:

   ```bash
   sudo apt install -y git curl ca-certificates
   ```

3. Comprueba:

   ```bash
   git --version
   ```

   Deberías ver algo como `git version 2.43.0`.

## 2. Instalar Node.js 22

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
```

Comprobación:

```bash
node --version
```

Deberías ver algo como `v22.19.0`.

## 3. Instalar PostgreSQL

1. Instala el servidor:

   ```bash
   sudo apt install -y postgresql
   ```

2. Crea el usuario y la base de datos de la aplicación. Cambia `<contraseña-db>` por una contraseña larga de solo letras y números y guárdala; se usa en el paso 5. Una comilla rompe el comando y los caracteres `@`, `:`, `/` o `#` rompen `DATABASE_URL`. Este comando genera una de 32 caracteres:

   ```bash
   openssl rand -hex 16
   ```

   Crea el usuario y la base:

   ```bash
   sudo -u postgres psql -c "CREATE USER inventario WITH PASSWORD '<contraseña-db>';"
   sudo -u postgres psql -c "CREATE DATABASE inventario OWNER inventario;"
   ```

3. Comprueba la conexión:

   ```bash
   psql -h localhost -U inventario -d inventario -c "SELECT version();"
   ```

   Pide la contraseña y muestra una línea que empieza por `PostgreSQL 16`.

## 4. Obtener el código

1. Crea el usuario del sistema que ejecuta la aplicación:

   ```bash
   sudo adduser --system --group --home /opt/inventario --shell /bin/bash inventario
   sudo chmod 755 /opt/inventario
   ```

2. Genera una clave SSH para ese usuario. Deja la passphrase vacía con `Enter` dos veces:

   ```bash
   sudo -u inventario ssh-keygen -t ed25519 -C "inventario-vps" -f /opt/inventario/.ssh/id_ed25519
   ```

3. Muestra la clave pública y cópiala completa (empieza por `ssh-ed25519`):

   ```bash
   sudo cat /opt/inventario/.ssh/id_ed25519.pub
   ```

4. En GitHub, abre el repositorio, entra en **Settings**, en el menú lateral **Deploy keys**, y haz clic en **Add deploy key**. Pega la clave en **Key**, ponle un título que identifique al servidor y guarda con **Add key**. Deja **Allow write access** sin marcar.

5. Comprueba la conexión:

   ```bash
   sudo -u inventario ssh -T git@github.com
   ```

   La primera vez pregunta si confías en el host; responde `yes`. Después muestra `Hi AlfredC1403/VeterinariaAPP! You've successfully authenticated, but GitHub does not provide shell access.`

6. Clona el repositorio:

   ```bash
   sudo -u inventario git clone git@github.com:AlfredC1403/VeterinariaAPP.git /opt/inventario/app
   ```

7. Instala las dependencias:

   ```bash
   cd /opt/inventario/app/inventario-temporal
   sudo -u inventario npm ci --omit=dev
   ```

   La salida termina con una línea como `added 14 packages`.

## 5. Configurar

1. Crea el archivo de configuración a partir del ejemplo:

   ```bash
   cd /opt/inventario/app/inventario-temporal
   sudo -u inventario cp .env.example .env
   sudo chmod 600 .env
   sudo -u inventario nano .env
   ```

2. Deja el archivo así, con la contraseña del paso 3 en `DATABASE_URL`:

   ```ini
   DATABASE_URL=postgres://inventario:<contraseña-db>@localhost:5432/inventario
   PORT=3000
   HOST=127.0.0.1
   SECURE_COOKIES=true
   SESSION_IDLE_MINUTES=30
   APP_TIME_ZONE=America/Tegucigalpa
   ```

   Para guardar en `nano`: `Ctrl+O`, `Enter`, `Ctrl+X`.

   | Variable               | Qué es                                    | Valor                                                             |
   | ---------------------- | ----------------------------------------- | ----------------------------------------------------------------- |
   | `DATABASE_URL`         | Conexión a PostgreSQL                     | `postgres://inventario:<contraseña-db>@localhost:5432/inventario` |
   | `PORT`                 | Puerto local de la aplicación             | `3000`                                                            |
   | `HOST`                 | Interfaz en la que escucha                | `127.0.0.1`                                                       |
   | `SECURE_COOKIES`       | La cookie de sesión solo viaja por HTTPS  | `true`                                                            |
   | `SESSION_IDLE_MINUTES` | Minutos sin uso antes de cerrar la sesión | `30`                                                              |
   | `APP_TIME_ZONE`        | Zona horaria de las sucursales            | `America/Tegucigalpa`                                             |

> [!WARNING]
> El archivo `.env` contiene la contraseña de la base de datos. No hagas commit de él; el repositorio ya lo excluye en `.gitignore`.

## 6. Crear la base, el superadmin y las sucursales

1. Crea las tablas:

   ```bash
   cd /opt/inventario/app/inventario-temporal
   sudo -u inventario node --env-file=.env src/cli.js migrate
   ```

   Muestra `Base de datos actualizada.`

2. Crea el superadmin, el único usuario que administra usuarios, sucursales y ajustes. Cambia `<usuario-superadmin>` por el nombre de usuario para entrar (letras sin tilde, números, punto o guion) y `<Nombre completo>` por el nombre de la persona. El comando pide la contraseña, de 8 caracteres como mínimo:

   ```bash
   sudo -u inventario node --env-file=.env src/cli.js create-superadmin <usuario-superadmin> "<Nombre completo>"
   ```

   Muestra `Superadmin creado: <usuario-superadmin> (...)`.

3. Crea las tres sucursales de Veterinaria Castro, un comando por cada una:

   ```bash
   sudo -u inventario node --env-file=.env src/cli.js create-branch "Sucursal Principal"
   sudo -u inventario node --env-file=.env src/cli.js create-branch "Sucursal Culuco"
   sudo -u inventario node --env-file=.env src/cli.js create-branch "Sucursal El Carbón"
   ```

   Cada comando muestra `Sucursal creada: <nombre> (...)`, por ejemplo `Sucursal creada: Sucursal Principal (...)`. Las sucursales también se pueden crear después entrando como superadmin, en **Administración**, **Sucursales**.

## 7. Arrancar como servicio

1. Copia el servicio de systemd que trae el repositorio:

   ```bash
   sudo cp /opt/inventario/app/inventario-temporal/deploy/inventario.service /etc/systemd/system/
   ```

2. Actívalo y arráncalo:

   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now inventario
   ```

3. Comprueba:

   ```bash
   sudo systemctl status inventario
   ```

   La línea `Active:` dice `active (running)`.

   ```bash
   curl -s http://127.0.0.1:3000/api/auth/me
   ```

   Responde `{"error":"La sesión terminó. Iniciar sesión de nuevo.","code":"unauthenticated"}`.

## 8. Exponer con HTTPS

1. Instala Nginx:

   ```bash
   sudo apt install -y nginx
   ```

2. Crea la configuración del sitio:

   ```bash
   sudo nano /etc/nginx/sites-available/<dominio>
   ```

   Contenido del archivo:

   ```nginx
   limit_req_zone $binary_remote_addr zone=inventario_login:10m rate=10r/m;

   server {
       listen 80;
       server_name <dominio>;
       client_max_body_size 1m;
       gzip on;
       gzip_comp_level 6;
       gzip_types text/css text/javascript image/svg+xml;

       location = /api/auth/login {
           limit_req zone=inventario_login burst=5 nodelay;
           limit_req_status 429;
           proxy_pass http://127.0.0.1:3000;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
       }

       location / {
           proxy_pass http://127.0.0.1:3000;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
       }
   }
   ```

   Para guardar en `nano`: `Ctrl+O`, `Enter`, `Ctrl+X`.

   El bloque `location = /api/auth/login` acepta hasta 10 intentos de inicio de sesión por minuto desde una misma IP y responde `429` a los que pasen de ahí.

3. Activa el sitio y recarga Nginx:

   ```bash
   sudo ln -s /etc/nginx/sites-available/<dominio> /etc/nginx/sites-enabled/
   sudo nginx -t
   sudo systemctl reload nginx
   ```

   `nginx -t` termina con `syntax is ok` y `test is successful`.

   Para comprobar la compresión, pide el logo:

   ```bash
   curl -s -o /dev/null -D - -H 'Host: <dominio>' -H 'Accept-Encoding: gzip' http://127.0.0.1/img/logo.svg
   ```

   La respuesta incluye `Content-Encoding: gzip` y una línea `ETag`.

4. Abre el firewall. Abre SSH antes de activarlo para no perder la conexión:

   ```bash
   sudo ufw allow OpenSSH
   sudo ufw allow 80
   sudo ufw allow 443
   sudo ufw enable
   ```

   `ufw enable` avisa que puede cortar las conexiones SSH y pregunta si continuar. Responde `y`: la regla de OpenSSH ya está abierta. `sudo ufw status` muestra `Status: active` y las tres reglas.

5. Obtén el certificado:

   ```bash
   sudo apt install -y certbot python3-certbot-nginx
   sudo certbot --nginx -d <dominio>
   ```

   Certbot pide un correo, acepta los términos y modifica la configuración de Nginx para servir HTTPS. La renovación queda programada.

6. Obliga al navegador a usar siempre HTTPS (HSTS). En el bloque `server` que escucha en el puerto 443, el que agregó Certbot, añade esta línea y recarga Nginx con `sudo systemctl reload nginx`:

   ```nginx
   add_header Strict-Transport-Security "max-age=31536000" always;
   ```

   Hazlo solo cuando HTTPS ya funcione: durante un año el navegador no vuelve a abrir el sitio por `http://`.

> [!NOTE]
> Con `SECURE_COOKIES=true` el inicio de sesión solo funciona por `https://`. Por `http://` la página carga, pero el navegador no guarda la sesión.

## 9. Programar el respaldo diario

El respaldo se ejecuta todos los días a las 02:30 hora de Honduras (`America/Tegucigalpa`), sin importar la zona horaria del servidor. Cada respaldo se restaura en una base aparte para comprobar que sirve antes de guardarlo, y se conservan los de los últimos 30 días en `/var/backups/inventario`.

> [!WARNING]
> Los respaldos quedan en el mismo VPS. Sirven si se borran o dañan datos, pero no si se pierde el servidor completo. Para tener una copia fuera, descarga de vez en cuando el último archivo a otro equipo, por ejemplo con `scp <usuario>@<dominio>:/var/backups/inventario/<archivo> .` después de copiarlo a una carpeta que ese usuario pueda leer.

1. Crea la carpeta de respaldos:

   ```bash
   sudo install -d -o postgres -g postgres -m 700 /var/backups/inventario
   ```

2. Copia el servicio y el temporizador:

   ```bash
   sudo cp /opt/inventario/app/inventario-temporal/deploy/inventario-backup.service /etc/systemd/system/
   sudo cp /opt/inventario/app/inventario-temporal/deploy/inventario-backup.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now inventario-backup.timer
   ```

3. Ejecuta un respaldo ahora para comprobarlo:

   ```bash
   sudo systemctl start inventario-backup
   sudo journalctl -u inventario-backup -n 5 --no-pager
   ```

   La salida incluye una línea como `Respaldo verificado: /var/backups/inventario/inventario-2026-01-15_0230.dump (0 operaciones)`.

4. Comprueba que el temporizador quedó programado:

   ```bash
   systemctl list-timers inventario-backup.timer
   ```

   La columna `NEXT` muestra la próxima ejecución a las 02:30 de Honduras. Si el servidor está en UTC, aparece como 08:30 UTC.

## 10. Verificar

1. Desde tu equipo, abre `https://<dominio>`. Se muestra la pantalla **Inventario** con los campos **Usuario** y **Contraseña**.
2. Entra con el superadmin del paso 6.
3. En **Administración**, **Usuarios**, haz clic en **Nuevo usuario** y crea el usuario del dueño con rol **Administrador**. Este rol ve todas las sucursales y no registra ni edita nada, así que no lleva sucursal.
4. Repite **Nuevo usuario** por cada sucursal con rol **Cajero**, y en **Sucursal** elige la suya. El cajero solo ve y registra en esa sucursal.
5. Cierra sesión y entra con el usuario del dueño. Arriba a la derecha aparece el selector con todas las sucursales, y en el menú aparece **Auditoría** en lugar de **Administración**.

## Operación

### Ver logs

```bash
sudo journalctl -u inventario -f
```

Los errores de la aplicación y los que reporta el navegador aparecen como líneas JSON con `"level":"error"`.

### Reiniciar

```bash
sudo systemctl restart inventario
```

### Actualizar a una nueva versión

1. Haz un respaldo antes de actualizar:

   ```bash
   sudo systemctl start inventario-backup
   ```

2. Descarga el código y las dependencias:

   ```bash
   cd /opt/inventario/app
   sudo -u inventario git pull
   cd inventario-temporal
   sudo -u inventario npm ci --omit=dev
   ```

3. Si la versión cambió algún archivo de `deploy/`, vuelve a copiar los servicios y el temporizador:

   ```bash
   sudo -u inventario git -C /opt/inventario/app diff --stat HEAD@{1} -- inventario-temporal/deploy
   sudo cp /opt/inventario/app/inventario-temporal/deploy/*.service /opt/inventario/app/inventario-temporal/deploy/*.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   ```

   El primer comando lista los archivos de `deploy/` que cambiaron con el `git pull`; si no muestra nada, salta este paso.

4. Comprueba que Nginx comprime los archivos:

   ```bash
   grep gzip /etc/nginx/sites-available/<dominio>
   ```

   Si no muestra las líneas `gzip on;`, `gzip_comp_level 6;` y `gzip_types text/css text/javascript image/svg+xml;`, agrégalas debajo de `client_max_body_size 1m;` en el bloque `server` que escucha en el puerto 443, y recarga con `sudo nginx -t` y `sudo systemctl reload nginx`.

5. Comprueba que Nginx limita los intentos de inicio de sesión y obliga a usar HTTPS:

   ```bash
   grep -E 'limit_req|Strict-Transport-Security' /etc/nginx/sites-available/<dominio>
   ```

   Si no aparece `limit_req_zone`, agrega la línea `limit_req_zone` y el bloque `location = /api/auth/login` del paso 2 de la sección 8: la línea va arriba de todo el archivo y el bloque va dentro del `server` que escucha en el puerto 443, antes de `location /`. Si no aparece `Strict-Transport-Security`, agrega la línea del paso 6 de la sección 8. Recarga con `sudo nginx -t` y `sudo systemctl reload nginx`.

6. Reinicia. Las migraciones nuevas se aplican solas al arrancar:

   ```bash
   sudo systemctl restart inventario
   sudo systemctl status inventario
   ```

7. Entra como superadmin y revisa los roles en **Administración**, **Usuarios**. Si la base todavía no tenía el rol **Superadmin**, las migraciones pasan a **Superadmin** a todos los usuarios con rol **Administrador**. En ese caso, edita el usuario del dueño y cámbiale el rol a **Administrador**, que es de solo consulta.

### Restaurar un respaldo

1. Lista los respaldos y elige el archivo:

   ```bash
   sudo ls -l /var/backups/inventario
   ```

2. Detén la aplicación:

   ```bash
   sudo systemctl stop inventario
   ```

3. Restaura sobre la base. Cambia `<archivo>` por el nombre del respaldo:

   ```bash
   sudo -u postgres pg_restore --clean --if-exists --no-owner --role=inventario --dbname=inventario /var/backups/inventario/<archivo>
   ```

4. Arranca la aplicación:

   ```bash
   sudo systemctl start inventario
   ```

> [!WARNING]
> Restaurar reemplaza todos los datos por los del respaldo. Lo registrado después de la hora del respaldo se pierde.

### Crear otro superadmin

Si nadie recuerda la contraseña del superadmin, crea uno nuevo desde el servidor y cambia la contraseña del anterior en **Administración**, **Usuarios**:

```bash
cd /opt/inventario/app/inventario-temporal
sudo -u inventario node --env-file=.env src/cli.js create-superadmin <usuario-superadmin> "<Nombre completo>"
```

Los usuarios con rol **Administrador** se crean desde **Administración**, **Usuarios**; la terminal solo crea superadmin.

### Desbloquear un usuario bloqueado en todos los equipos

Un usuario que queda bloqueado en 3 equipos distintos en un día se bloquea en todos los equipos. El superadmin lo desbloquea al cambiarle la contraseña en **Administración**, **Usuarios**. Si el bloqueado es el superadmin, desbloquéalo desde el servidor:

```bash
cd /opt/inventario/app/inventario-temporal
sudo -u inventario node --env-file=.env src/cli.js unblock-user <usuario>
```

`<usuario>` es el nombre con el que entra el usuario bloqueado. El comando quita el bloqueo en todos los equipos y queda en la auditoría.
