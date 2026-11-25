# Desplegar el inventario temporal en un servidor con Ubuntu

La guía parte de un VPS con Ubuntu 24.04 recién instalado, acceso por SSH con un usuario con `sudo` y el dominio `veterinariacastro.com` registrado en Namecheap. Termina con la aplicación respondiendo en `https://www.veterinariacastro.com`, con una base de datos nueva, un respaldo diario verificado y la actualización automática desde la rama `main`.

La dirección de la aplicación es `www.veterinariacastro.com`. `veterinariacastro.com`, sin `www`, redirige a ella. Las entradas y salidas registradas sin internet se guardan en el navegador según la dirección, así que cada equipo tiene que entrar siempre por la misma; por eso `veterinariacastro.com` redirige a `www`.

La aplicación escucha en `127.0.0.1:3000`. Nginx recibe las peticiones en los puertos 80 y 443 y las reenvía a ese puerto.

## Antes de empezar

- Acceso por SSH al servidor con un usuario que pueda usar `sudo`.
- La IP pública del servidor (IPv4), que aparece en el panel del proveedor del VPS. En la guía se escribe `<ip-del-servidor>`.
- Acceso a la cuenta de Namecheap donde está registrado `veterinariacastro.com`.
- Acceso de administrador al repositorio en GitHub, para registrar la clave de despliegue.

## 1. Apuntar el dominio al servidor en Namecheap

Los cambios de DNS tardan en llegar a todo internet, normalmente menos de 30 minutos y como mucho 48 horas. Haz esta sección primero y sigue con las demás mientras tanto: el certificado HTTPS de la sección 9 necesita que el dominio ya apunte al servidor.

1. Entra en Namecheap, abre **Domain List** en el menú de la izquierda y haz clic en **Manage** junto a `veterinariacastro.com`.

2. En la pestaña **Domain**, en **NAMESERVERS**, comprueba que esté elegido **Namecheap BasicDNS**. Si hay otra opción, elige **Namecheap BasicDNS** y guarda con la marca verde. Los registros del paso siguiente solo funcionan con los nameservers de Namecheap.

3. Abre la pestaña **Advanced DNS**. En **HOST RECORDS**, borra con el icono de la papelera los registros que trae el dominio nuevo: el **CNAME Record** con host `www` (apunta a `parkingpage.namecheap.com`) y el **URL Redirect Record** con host `@`. Borra también cualquier **AAAA Record**: el servidor no se configura para IPv6 y un registro AAAA puede hacer fallar el certificado.

4. Haz clic en **ADD NEW RECORD**, elige **A Record** y rellena:

   | Campo     | Valor               |
   | --------- | ------------------- |
   | **Host**  | `@`                 |
   | **Value** | `<ip-del-servidor>` |
   | **TTL**   | `Automatic`         |

   Guarda con la marca verde.

5. Repite el paso anterior con **Host** `www` y la misma IP.

   **HOST RECORDS** queda con estos dos registros y ninguno más de tipo A, AAAA, CNAME o URL Redirect:

   | Type     | Host  | Value               |
   | -------- | ----- | ------------------- |
   | A Record | `@`   | `<ip-del-servidor>` |
   | A Record | `www` | `<ip-del-servidor>` |

6. Comprueba desde el servidor:

   ```bash
   getent ahostsv4 veterinariacastro.com | head -1
   getent ahostsv4 www.veterinariacastro.com | head -1
   ```

   Cada comando muestra una línea que empieza por `<ip-del-servidor>`. Si no muestra nada o muestra otra IP, el cambio todavía no llegó: sigue con la sección 2 y vuelve a comprobar antes de la sección 9.

## 2. Preparar el sistema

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

## 3. Instalar Node.js 22

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
```

Comprobación:

```bash
node --version
```

Deberías ver algo como `v22.19.0`.

## 4. Instalar PostgreSQL

1. Instala el servidor:

   ```bash
   sudo apt install -y postgresql
   ```

2. Crea el usuario y la base de datos de la aplicación. Cambia `<contraseña-db>` por una contraseña larga de solo letras y números y guárdala; se usa en la sección 6. Una comilla rompe el comando y los caracteres `@`, `:`, `/` o `#` rompen `DATABASE_URL`. Este comando genera una de 32 caracteres:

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

## 5. Obtener el código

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

## 6. Configurar

1. Crea el archivo de configuración a partir del ejemplo:

   ```bash
   cd /opt/inventario/app/inventario-temporal
   sudo -u inventario cp .env.example .env
   sudo chmod 600 .env
   sudo -u inventario nano .env
   ```

2. Deja el archivo así, con la contraseña de la sección 4 en `DATABASE_URL`:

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

3. Comprueba que solo el usuario `inventario` puede leer el archivo:

   ```bash
   sudo ls -l /opt/inventario/app/inventario-temporal/.env
   ```

   La línea empieza por `-rw-------` y muestra `inventario inventario`.

> [!WARNING]
> El archivo `.env` contiene la contraseña de la base de datos. No hagas commit de él; el repositorio ya lo excluye en `.gitignore`.

## 7. Crear la base, el superadmin y las sucursales

1. Crea las tablas:

   ```bash
   cd /opt/inventario/app/inventario-temporal
   sudo -u inventario node --env-file=.env src/cli.js migrate
   ```

   Muestra `Base de datos actualizada.`

2. Crea el superadmin. Es el usuario del programador que da mantenimiento: el único que crea usuarios y sucursales y cambia las alertas (días de aviso y existencia mínima). Cambia `<usuario-superadmin>` por el nombre de usuario para entrar (de 3 a 40 letras sin tilde, números, punto o guion) y `<Nombre completo>` por el nombre de la persona. El comando pide la contraseña, de 8 caracteres como mínimo:

   ```bash
   sudo -u inventario node --env-file=.env src/cli.js create-superadmin <usuario-superadmin> "<Nombre completo>"
   ```

   Muestra `Superadmin creado: <usuario-superadmin> (...)`.

3. Crea las tres sucursales, un comando por cada una. El encabezado de la aplicación ya muestra la palabra «Sucursal» junto al nombre, así que el nombre no la repite:

   ```bash
   sudo -u inventario node --env-file=.env src/cli.js create-branch "Principal"
   sudo -u inventario node --env-file=.env src/cli.js create-branch "Culuco"
   sudo -u inventario node --env-file=.env src/cli.js create-branch "El Carbón"
   ```

   Cada comando muestra `Sucursal creada: <nombre> (...)`, por ejemplo `Sucursal creada: Principal (...)`. Las sucursales también se pueden crear después entrando como superadmin, en **Administración**, **Sucursales**.

## 8. Arrancar como servicio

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

## 9. Exponer con HTTPS

1. Instala Nginx:

   ```bash
   sudo apt install -y nginx
   ```

2. Crea la configuración del sitio:

   ```bash
   sudo nano /etc/nginx/sites-available/veterinariacastro.com
   ```

   Contenido del archivo:

   ```nginx
   limit_req_zone $binary_remote_addr zone=inventario_login:10m rate=10r/m;

   server {
       listen 80;
       server_name veterinariacastro.com;

       location / {
           return 301 https://www.veterinariacastro.com$request_uri;
       }
   }

   server {
       listen 80;
       server_name www.veterinariacastro.com;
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

   El primer bloque `server` manda `veterinariacastro.com` a `https://www.veterinariacastro.com`. El segundo sirve la aplicación. El bloque `location = /api/auth/login` limita los intentos de inicio de sesión desde una misma IP: acepta hasta 6 seguidos y después uno cada 6 segundos (10 por minuto). A los que pasen de ahí responde `429`.

3. Activa el sitio y recarga Nginx:

   ```bash
   sudo ln -s /etc/nginx/sites-available/veterinariacastro.com /etc/nginx/sites-enabled/
   sudo nginx -t
   sudo systemctl reload nginx
   ```

   `nginx -t` termina con `syntax is ok` y `test is successful`.

4. Comprueba la redirección y la compresión:

   ```bash
   curl -s -o /dev/null -D - -H 'Host: veterinariacastro.com' http://127.0.0.1/
   ```

   La respuesta empieza por `HTTP/1.1 301 Moved Permanently` e incluye `Location: https://www.veterinariacastro.com/`.

   ```bash
   curl -s -o /dev/null -D - -H 'Host: www.veterinariacastro.com' -H 'Accept-Encoding: gzip' http://127.0.0.1/img/logo.svg
   ```

   La respuesta incluye `Content-Encoding: gzip` y una línea `ETag`.

5. Abre el firewall. Abre SSH antes de activarlo para no perder la conexión:

   ```bash
   sudo ufw allow OpenSSH
   sudo ufw allow 80
   sudo ufw allow 443
   sudo ufw enable
   ```

   `ufw enable` avisa que puede cortar las conexiones SSH y pregunta si continuar. Responde `y`: la regla de OpenSSH ya está abierta. `sudo ufw status` muestra `Status: active` y las tres reglas.

6. Comprueba que los dos nombres ya apuntan al servidor, con los comandos del paso 6 de la sección 1. Si alguno no muestra `<ip-del-servidor>`, espera y vuelve a probar antes de seguir: Let's Encrypt rechaza el certificado y, después de 5 fallos en una hora, hay que esperar para volver a intentar.

7. Instala Certbot y obtén un certificado para los dos nombres:

   ```bash
   sudo apt install -y certbot python3-certbot-nginx
   sudo certbot --nginx -d www.veterinariacastro.com -d veterinariacastro.com
   ```

   Certbot pide un correo de contacto, pide aceptar los términos (`Y`) y pregunta si compartir el correo con la EFF (`N` o `Y`, da igual). Después agrega HTTPS a los dos bloques `server`, hace que `http://` redirija a `https://` y programa la renovación automática. La salida incluye `Congratulations! You have successfully enabled HTTPS on https://www.veterinariacastro.com and https://veterinariacastro.com`.

8. Comprueba desde el servidor:

   ```bash
   curl -sI https://www.veterinariacastro.com/ | head -1
   curl -sI https://veterinariacastro.com/ | grep -i '^location'
   ```

   El primero muestra `HTTP/1.1 200 OK`. El segundo muestra `location: https://www.veterinariacastro.com/` o `Location: https://www.veterinariacastro.com/`.

9. Comprueba que la renovación funciona:

   ```bash
   sudo certbot renew --dry-run
   ```

   La salida incluye `Congratulations, all simulated renewals succeeded`.

10. Obliga al navegador a usar siempre HTTPS (HSTS). Abre el archivo del sitio:

    ```bash
    sudo nano /etc/nginx/sites-available/veterinariacastro.com
    ```

    Certbot agregó a cada bloque `server` las líneas `listen 443 ssl; # managed by Certbot`. En los dos bloques que tienen esa línea, agrega debajo de ella:

    ```nginx
    add_header Strict-Transport-Security "max-age=31536000" always;
    ```

    Guarda y recarga:

    ```bash
    sudo nginx -t
    sudo systemctl reload nginx
    curl -sI https://www.veterinariacastro.com/ | grep -i strict-transport-security
    ```

    El último comando muestra `Strict-Transport-Security: max-age=31536000`. Durante un año el navegador ya no abre el sitio por `http://`, así que haz este paso solo con HTTPS funcionando.

> [!NOTE]
> Con `SECURE_COOKIES=true` el inicio de sesión solo funciona por `https://`. Si HTTPS todavía no funciona, por `http://` la página carga, pero el navegador no guarda la sesión.

## 10. Programar el respaldo diario

El respaldo se ejecuta todos los días a las 02:30 hora de Honduras (`America/Tegucigalpa`), sin importar la zona horaria del servidor. Cada respaldo se restaura en una base aparte para comprobar que sirve antes de guardarlo, y se conservan los de los últimos 30 días en `/var/backups/inventario`.

> [!WARNING]
> Los respaldos quedan en el mismo VPS. Sirven si se borran o dañan datos, pero no si se pierde el servidor completo. Para tener una copia fuera, descarga de vez en cuando el último respaldo a otro equipo con los comandos de [Copiar un respaldo a otro equipo](#copiar-un-respaldo-a-otro-equipo).

1. Crea la carpeta de respaldos:

   ```bash
   sudo install -d -o postgres -g postgres -m 700 /var/backups/inventario
   ```

2. Instala el script de respaldo. El servicio ejecuta esta copia, que solo root puede modificar:

   ```bash
   sudo install -o root -g root -m 755 /opt/inventario/app/inventario-temporal/scripts/backup.sh /usr/local/sbin/inventario-backup
   ```

3. Copia el servicio y el temporizador:

   ```bash
   sudo cp /opt/inventario/app/inventario-temporal/deploy/inventario-backup.service /etc/systemd/system/
   sudo cp /opt/inventario/app/inventario-temporal/deploy/inventario-backup.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now inventario-backup.timer
   ```

4. Ejecuta un respaldo ahora para comprobarlo:

   ```bash
   sudo systemctl start inventario-backup
   sudo journalctl -u inventario-backup -n 5 --no-pager
   ```

   La salida incluye una línea como `Respaldo verificado: /var/backups/inventario/inventario-2026-01-15_0230.dump (0 operaciones)`.

5. Comprueba que el temporizador quedó programado:

   ```bash
   systemctl list-timers inventario-backup.timer
   ```

   La columna `NEXT` muestra la próxima ejecución a las 02:30 de Honduras. Si el servidor está en UTC, aparece como 08:30 UTC.

## 11. Crear los usuarios y verificar

1. Desde tu equipo, abre `https://www.veterinariacastro.com`. Se muestra el logo de Veterinaria Castro con los campos **Usuario** y **Contraseña**. Abre también `veterinariacastro.com`: la barra de direcciones cambia a `https://www.veterinariacastro.com`.
2. Entra con el superadmin de la sección 7.
3. En **Administración**, **Usuarios**, haz clic en **Nuevo usuario** y crea el usuario del dueño con rol **Administrador**. Este rol ve todas las sucursales, crea productos en una o varias sucursales a la vez, los copia a otras sucursales, registra entradas, salidas y anulaciones, y descarga los CSV. No ve la auditoría, que es solo del superadmin. No lleva sucursal.
4. Crea un usuario con rol **Cajero** para cada sucursal y elige la suya en **Sucursal**: uno para **Principal**, uno para **Culuco** y uno para **El Carbón**. El cajero solo ve y registra en su sucursal.
5. Cierra sesión y entra con el usuario del dueño. Arriba aparece el selector **Sucursal** con las tres sucursales, y en el menú no aparece **Administración**.
6. Cierra sesión y entra con uno de los cajeros. El inventario está vacío: cada sucursal tiene su propio catálogo, y el cajero crea los productos de la suya con **Nuevo producto**, en **Inventario**.

## 12. Activar la actualización automática

Un temporizador revisa cada 5 minutos si la rama `main` tiene una versión nueva. Si la hay, hace un respaldo, descarga el código, instala las dependencias, los servicios y los scripts si cambiaron, reinicia la aplicación y comprueba que responde. Si algo falla después de descargar, vuelve a la versión anterior y no vuelve a intentar ese commit hasta que `main` tenga otro. Usa la deploy key de la sección 5, que solo puede leer.

En un servidor que ya funcionaba sin actualización automática, haz primero una vez [Actualizar a mano](#actualizar-a-mano) y después sigue esta sección.

1. Instala el script de actualización. El servicio ejecuta esta copia, que solo root puede modificar; cada actualización la reemplaza por la del commit instalado:

   ```bash
   sudo install -o root -g root -m 755 /opt/inventario/app/inventario-temporal/scripts/auto-update.sh /usr/local/sbin/inventario-auto-update
   ```

2. Copia el servicio y el temporizador, y actívalo:

   ```bash
   sudo cp /opt/inventario/app/inventario-temporal/deploy/inventario-update.service /etc/systemd/system/
   sudo cp /opt/inventario/app/inventario-temporal/deploy/inventario-update.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now inventario-update.timer
   ```

3. Ejecuta una revisión ahora y mira el resultado:

   ```bash
   sudo systemctl start inventario-update
   systemctl show -p Result inventario-update
   ```

   Muestra `Result=success`. Si había una versión nueva, entre las últimas líneas de `sudo journalctl -u inventario-update -n 20 --no-pager` aparece `Actualizado a <commit>.`, donde `<commit>` son los primeros 7 caracteres del commit instalado. Si muestra otro resultado, sigue [Si la actualización automática informa un error](#si-la-actualización-automática-informa-un-error).

4. Comprueba que el temporizador quedó programado:

   ```bash
   systemctl list-timers inventario-update.timer
   ```

   La columna `NEXT` muestra la próxima revisión, dentro de 5 minutos o menos.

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

### Ver las actualizaciones automáticas

Las actualizaciones aplicadas:

```bash
sudo journalctl -u inventario-update --since "7 days ago" --no-pager | grep -E "Versión nueva|Actualizado a"
```

Cada actualización deja una línea `Versión nueva:` y otra `Actualizado a`.

Los errores y avisos:

```bash
sudo journalctl -u inventario-update -p warning --since "7 days ago" --no-pager
```

El resultado de la última revisión, en la línea `Active:`:

```bash
systemctl status inventario-update --no-pager
```

Para pausar las actualizaciones automáticas:

```bash
sudo systemctl disable --now inventario-update.timer
```

Para reanudarlas, `sudo systemctl enable --now inventario-update.timer`.

### Si la actualización automática informa un error

Busca el mensaje en los errores y avisos de [Ver las actualizaciones automáticas](#ver-las-actualizaciones-automáticas):

| Mensaje                                                                                           | Qué hacer                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Hay archivos modificados en /opt/inventario/app. No se actualiza: revisar a mano.`               | Sigue el paso 1 de abajo.                                                                                                                                                                                                                                                                                                                       |
| `La copia del servidor tiene commits que no están en main. No se actualiza: revisar a mano.`      | Sigue el paso 2 de abajo.                                                                                                                                                                                                                                                                                                                       |
| `No se pudo aplicar <commit> sobre la copia del servidor.`                                        | Las líneas anteriores de `sudo journalctl -u inventario-update -n 20 --no-pager` dicen qué archivo lo impide, en general uno sin seguimiento que la versión nueva agrega. Muévelo fuera de `/opt/inventario/app` y sigue el paso 3 de abajo.                                                                                                    |
| `Volviendo a la versión <commit>.`                                                                | La versión nueva falló y la aplicación sigue con la anterior. Las líneas anteriores de `sudo journalctl -u inventario-update -n 50 --no-pager` dicen en qué paso falló, y `sudo journalctl -u inventario -n 50 --no-pager` muestra el error de la aplicación. Corrige el error con un commit nuevo en `main`; la siguiente revisión lo instala. |
| `La versión anterior <commit> tampoco responde. Restaurar el respaldo hecho antes de actualizar.` | La aplicación no arranca con ninguna de las dos versiones, en general por una migración de la versión nueva. Sigue [Restaurar un respaldo](#restaurar-un-respaldo) con el último archivo de `/var/backups/inventario`, que es el que se hizo a la hora de la línea `Versión nueva:`.                                                            |
| `La versión <commit> ya falló y no se reintenta hasta que main cambie.`                           | Aparece en cada revisión después de un fallo. Se quita sola cuando `main` tiene un commit nuevo. Para reintentar el mismo commit, por ejemplo después de liberar espacio en el disco, sigue el paso 3 de abajo.                                                                                                                                 |
| `No se pudo hacer el respaldo. No se actualiza; se vuelve a intentar en la próxima revisión.`     | `sudo journalctl -u inventario-backup -n 20 --no-pager` muestra el error del respaldo. La actualización espera hasta que el respaldo funcione.                                                                                                                                                                                                  |
| `No se pudo descargar la rama main.`                                                              | Comprueba la conexión con GitHub con `sudo -u inventario ssh -T git@github.com`, igual que en la sección 5.                                                                                                                                                                                                                                     |

1. Para ver los archivos modificados a mano en el servidor y descartar los cambios:

   ```bash
   sudo -u inventario git -C /opt/inventario/app status
   sudo -u inventario git -C /opt/inventario/app checkout -- .
   ```

2. Para ver los commits que están solo en el servidor y descartarlos:

   ```bash
   sudo -u inventario git -C /opt/inventario/app log --oneline origin/main..HEAD
   sudo -u inventario git -C /opt/inventario/app reset --hard "$(sudo -u inventario git -C /opt/inventario/app merge-base HEAD origin/main)"
   ```

   El código vuelve al último commit que tiene en común con `main`, y la siguiente revisión lo actualiza.

   > [!WARNING]
   > `reset --hard` borra los commits que muestra `log` y cualquier archivo modificado. Si alguno hace falta, cópialo antes fuera de `/opt/inventario/app`.

3. Para reintentar un commit que ya falló o que no se pudo aplicar:

   ```bash
   sudo rm /var/lib/inventario-update/failed
   ```

Para comprobar cualquiera de los tres, ejecuta una revisión:

```bash
sudo systemctl start inventario-update
systemctl show -p Result inventario-update
```

Muestra `Result=success`.

### Actualizar a mano

Con la actualización automática activa (sección 12) no hace falta: para actualizar en el momento, ejecuta `sudo systemctl start inventario-update`. Estos pasos sirven para un servidor que todavía no tiene la actualización automática, o si la actualización automática no se puede aplicar.

1. Si la actualización automática está activa, pausa el temporizador para que no actualice a la vez:

   ```bash
   sudo systemctl stop inventario-update.timer
   ```

2. Haz un respaldo antes de actualizar:

   ```bash
   sudo systemctl start inventario-backup
   sudo journalctl -u inventario-backup -n 2 --no-pager
   ```

   La salida incluye una línea `Respaldo verificado:` con la hora de ahora.

3. Guarda la versión instalada, descarga el código y las dependencias:

   ```bash
   cd /opt/inventario/app
   ANTES=$(sudo -u inventario git rev-parse HEAD)
   sudo -u inventario git pull
   cd inventario-temporal
   sudo -u inventario npm ci --omit=dev
   ```

4. Comprueba si la versión cambió los servicios o los scripts que ejecuta root:

   ```bash
   sudo -u inventario git -C /opt/inventario/app diff --stat "$ANTES" HEAD -- inventario-temporal/deploy inventario-temporal/scripts/auto-update.sh inventario-temporal/scripts/backup.sh
   ```

   Si no muestra nada, salta al paso 5. Si lista archivos, instala los scripts y vuelve a copiar los servicios y los temporizadores:

   ```bash
   cd /opt/inventario/app/inventario-temporal
   sudo install -o root -g root -m 755 scripts/auto-update.sh /usr/local/sbin/inventario-auto-update
   sudo install -o root -g root -m 755 scripts/backup.sh /usr/local/sbin/inventario-backup
   sudo cp deploy/*.service deploy/*.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   ```

5. Reinicia. Las migraciones nuevas se aplican solas al arrancar:

   ```bash
   sudo systemctl restart inventario
   sudo systemctl status inventario
   ```

   La línea `Active:` dice `active (running)`. Los navegadores reciben la versión nueva la próxima vez que abren la aplicación con internet.

6. Si pausaste el temporizador en el paso 1, reanúdalo:

   ```bash
   sudo systemctl start inventario-update.timer
   ```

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

### Copiar un respaldo a otro equipo

1. En el servidor, lista los respaldos y copia el último a tu carpeta personal. Cambia `<archivo>` por el nombre del respaldo que muestra `ls` y `<usuario>` por el usuario con el que entras por SSH:

   ```bash
   sudo ls -l /var/backups/inventario
   sudo install -o <usuario> -m 600 /var/backups/inventario/<archivo> /home/<usuario>/
   ```

2. En el otro equipo, en una terminal (en Windows, PowerShell), descárgalo:

   ```bash
   scp <usuario>@www.veterinariacastro.com:/home/<usuario>/<archivo> .
   ```

   El archivo queda en la carpeta donde se ejecutó el comando. Comprueba que pesa lo mismo que en `ls -l`.

3. En el servidor, borra la copia de tu carpeta personal:

   ```bash
   rm /home/<usuario>/<archivo>
   ```

### Ver cuándo vence el certificado

Certbot renueva el certificado solo, antes de que venza. Para ver la fecha:

```bash
sudo certbot certificates
```

La línea `Expiry Date:` muestra la fecha de vencimiento. Si quedan menos de 10 días, la renovación automática está fallando: ejecuta `sudo certbot renew` y revisa el mensaje de error.

### Crear otro superadmin

Si nadie recuerda la contraseña del superadmin, crea uno nuevo desde el servidor y cambia la contraseña del anterior en **Administración**, **Usuarios**:

```bash
cd /opt/inventario/app/inventario-temporal
sudo -u inventario node --env-file=.env src/cli.js create-superadmin <usuario-superadmin> "<Nombre completo>"
```

Los usuarios con rol **Administrador** o **Cajero** se crean desde **Administración**, **Usuarios**; la terminal solo crea superadmin.

### Desbloquear un usuario

Después de 5 contraseñas equivocadas desde un equipo, el usuario queda bloqueado 15 minutos solo en ese equipo. Si queda bloqueado en 3 equipos distintos en 24 horas, se bloquea en todos los equipos y en **Administración**, **Usuarios** aparece como **Bloqueado en todos los equipos**. El superadmin lo desbloquea al cambiarle la contraseña ahí.

Si el bloqueado es el superadmin, desbloquéalo desde el servidor:

```bash
cd /opt/inventario/app/inventario-temporal
sudo -u inventario node --env-file=.env src/cli.js unblock-user <usuario>
```

`<usuario>` es el nombre con el que entra el usuario bloqueado. Muestra `Usuario desbloqueado en todos los equipos: <usuario>`. El bloqueo se quita en todos los equipos y queda en la auditoría.
