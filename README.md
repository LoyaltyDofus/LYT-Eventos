# LYT Eventos — Eventos y torneos PvP de la alianza Loyalty (Dofus Touch)

## Cómo está armado

```
 Jugadores (celular / PC)
        │  https://TU-USUARIO.github.io/LYT_Eventos/
        ▼
 ┌────────────────────────┐        HTTPS (token)       ┌──────────────────────────────────────┐
 │  GitHub Pages          │ ─────────────────────────▶ │  Tu servidor Ubuntu 192.168.100.20   │
 │  frontend/  (estático) │                            │  server/  = API Node + SQLite        │
 │  deploy automático     │                            │  OCR de capturas, puntos, drafts,    │
 │  con GitHub Actions    │                            │  usuarios, historial                 │
 └────────────────────────┘                            │  publicado con Cloudflare Tunnel     │
                                                       │  o Tailscale Funnel                  │
                                                       └──────────────────────────────────────┘
```

**¿Por qué dos partes?** GitHub Pages solo sirve archivos estáticos (HTML, CSS, JS). No puede guardar datos, leer capturas con OCR ni validar nada. Además, todo lo que corre en el navegador se puede manipular. Por eso:
- **toda** la lógica que debe ser imposible de alterar (puntos, validación de capturas, permisos de admin, historial) vive en la API de tu servidor
- la página de GitHub Pages solo muestra y envía datos

```
LYT_Eventos/
├─ frontend/                 → se publica en GitHub Pages (no lleva secretos)
├─ server/                   → la API; se instala en tu servidor
│  ├─ src/                   código
│  ├─ deploy/                instalador, systemd, nginx
│  └─ data/                  base de datos y capturas (se crea sola, NUNCA se sube a GitHub)
└─ .github/workflows/pages.yml  → deploy automático del frontend
```

---

## Paso 1 · Subir el proyecto a GitHub

En tu PC, dentro de la carpeta descomprimida `LYT_Eventos`:
```bash
git init
git add .
git commit -m "LYT Eventos"
git branch -M main
git remote add origin https://github.com/TU-USUARIO/LYT_Eventos.git
git push -u origin main
```
- GitHub Pages gratis requiere que el repositorio sea **público**. No pasa nada: no hay contraseñas ni claves en el código (`.env` y `server/data/` están en `.gitignore`), y la seguridad no depende de que el código sea secreto.
- No subas nunca `server/.env` ni `server/data/`.

## Paso 2 · Instalar la API en tu servidor

```bash
ssh hyrule@192.168.100.20
cd /home/hyrule/hyrule/webpages
git clone https://github.com/TU-USUARIO/LYT_Eventos.git
cd LYT_Eventos/server
sudo bash deploy/install.sh https://TU-USUARIO.github.io
```
El argumento es el **origen** de tu GitHub Pages, sin `/LYT_Eventos`: es lo único que la API acepta como frontend (CORS).

El instalador:
- instala Node 22, Tesseract OCR (español), nginx y git
- instala las dependencias y crea `server/.env`
- registra el servicio `lyt-eventos` (systemd aislado: solo puede escribir en `data/`)
- configura nginx en el puerto 80, el firewall y un respaldo diario a las 03:30

Comprueba que responde:
```bash
curl http://127.0.0.1/api/health
```

Crea tu superadmin:
```bash
sudo -u hyrule npm run create-admin -- benja "Benja"
```

## Paso 3 · Publicar la API por HTTPS (obligatorio)

GitHub Pages es HTTPS, y el navegador **bloquea** llamadas a `http://192.168.100.20` desde una página HTTPS. Además, los jugadores están fuera de tu casa. Elige una opción:

**Opción A — Cloudflare Tunnel (recomendada, requiere un dominio en Cloudflare)**
```bash
curl -L https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared $(lsb_release -cs) main" | sudo tee /etc/apt/sources.list.d/cloudflared.list
sudo apt-get update && sudo apt-get install -y cloudflared
cloudflared tunnel login
cloudflared tunnel create lyt-api
cloudflared tunnel route dns lyt-api api.TUDOMINIO.com
```
Crea `/home/hyrule/.cloudflared/config.yml`:
```yaml
tunnel: lyt-api
credentials-file: /home/hyrule/.cloudflared/<ID-del-tunel>.json
ingress:
  - hostname: api.TUDOMINIO.com
    service: http://localhost:80
  - service: http_status:404
```
```bash
sudo cloudflared --config /home/hyrule/.cloudflared/config.yml service install
```
Luego, en `/etc/nginx/sites-available/lyt-eventos`, descomenta las dos líneas de `CF-Connecting-IP` para que los límites de intentos vean la IP real de cada jugador, y recarga nginx:
```bash
sudo systemctl reload nginx
```
Tu API queda en `https://api.TUDOMINIO.com`.

**Opción B — Tailscale Funnel (gratis, sin dominio)**
```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
sudo tailscale funnel --bg 80
```
- La primera vez te pedirá habilitar HTTPS y Funnel en la consola de Tailscale.
- Tu API queda en `https://<nombre-del-servidor>.<tu-tailnet>.ts.net`.

No abras puertos del router: ambas opciones salen desde tu servidor hacia afuera y no exponen la IP de tu casa.

## Paso 4 · Activar GitHub Pages con deploy automático

En tu repositorio de GitHub:
1. **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. **Settings → Secrets and variables → Actions → pestaña *Variables* → New repository variable**:
   - Nombre: `LYT_API_URL`
   - Valor: la URL HTTPS del paso 3 (ej. `https://api.TUDOMINIO.com`)
3. **Actions → "Publicar frontend en GitHub Pages" → Run workflow** (la primera vez; después corre solo con cada `push` que toque `frontend/`).
4. Abre `https://TU-USUARIO.github.io/LYT_Eventos/`.

El workflow hace tres cosas antes de publicar:
- escribe `config.js` con la URL de tu API
- ajusta la política de seguridad (CSP) para que la página solo pueda hablar con tu API
- versiona los archivos para que nadie vea una mezcla de versión vieja y nueva

**¿Dominio propio para la página?** Settings → Pages → Custom domain (ej. `eventos.TUDOMINIO.com`). Después agrega ese origen a `FRONTEND_ORIGINS` en `server/.env`, separado por coma, y reinicia:
```bash
sudo systemctl restart lyt-eventos
```

## Paso 5 · Primer ingreso

1. Entra con tu superadmin → **Mi perfil → Seguridad → activa la verificación en 2 pasos** (obligatoria para admins).
2. **Administración**:
   - **Equipos · Gremios · Alianzas**: crea gremios (aparecen en el registro), equipos y alianzas enemigas.
   - **Clases y mapas**: sube las imágenes de los mapas de Koliseo (y los íconos de clase si quieres).
   - **Eventos**: crea el evento (focus principal, equipos, puntaje, restricciones).
   - **Sitio**: banner 2026 / 2027 / propio, año de temporada, registro abierto o cerrado.
3. Comparte `https://TU-USUARIO.github.io/LYT_Eventos/#/registro` con la alianza. Tú apruebas a cada quien y le asignas equipo.

## Actualizar

- **Cambios en la página (frontend):** `git push` y GitHub Pages se vuelve a publicar solo.
- **Cambios en la API:** en el servidor:
  ```bash
  cd /home/hyrule/hyrule/webpages/LYT_Eventos/server
  sudo bash deploy/update.sh
  ```
  Respalda la base, hace `git pull`, instala dependencias y reinicia.

---

## Qué hace la plataforma

**Miembros**
- Registro con nombre, celular, gremio, rango, equipo y personajes del juego. Un admin aprueba cada solicitud.
- Inicio con el evento actual, la cuenta regresiva, la clasificación en vivo, anuncios y drafts en vivo.
- Eventos actuales, próximos y pasados: reglas, premios, tabla de puntos, clasificación, ranking de jugadores, combates, estadísticas por alianza enemiga, restricciones de razas y mapas, fase de grupos y playoffs.
- **Subir combate**: 1 a 4 capturas (arrastrar, elegir o pegar). En segundos se ven los puntos, los motivos y los bandos detectados.
- **Drafts** de mapas de Koliseo y clases: ban/pick alternado A/B (secuencia oficial de 16 acciones de KTArena para clases, más una fase de mapas). Temporizador, elección al azar si se acaba el tiempo y espectadores en vivo.
- Perfil, personajes, cambio de contraseña y 2FA.

**Admins**
- Solicitudes, usuarios, roles, equipos, gremios y alianzas (focus principal por evento).
- Eventos con puntaje configurable y restricciones.
- Cola de revisión de capturas: se puede corregir resultado, tipo, eliminados, alianza o puntos, y aprobar o rechazar.
- Bonos y sanciones, recálculo de puntos, exportar CSV.
- Torneos: grupos (todos contra todos), playoffs por siembra o sorteo con avance automático, draft oficial por partida.
- Clases y mapas con imagen, banner del sitio, anuncios.
- **Historial** de todo, con verificación de integridad.

## Validador de capturas

| Filtro | Qué hace | Resultado |
|---|---|---|
| Formato real | Bytes reales PNG/JPG/WEBP, tamaño y resolución | Rechazo |
| Lectura (OCR) | Victoria/Derrota, duración, turnos, nombres, niveles, Ganadores/Perdedores | Rechazo si no se lee |
| Calaveras | Quién murió en cada bando; en derrota cuenta enemigos eliminados | — |
| Flecha verde | Quién tomó la captura (distinta del ícono "+amigo") | Revisión si no es tuyo |
| Coherencia | "Derrota" con tu flecha en Ganadores (o al revés) = alterada | Rechazo |
| Partes | Mismas duración/turnos/resultado entre capturas con scroll | Rechazo |
| Duplicado exacto | SHA-256 del archivo y de los píxeles | Rechazo |
| Casi duplicado | Firma visual: re-guardadas, redimensionadas o editadas | Rechazo |
| Mismo combate | Duración + turnos + participantes (aunque la suba otro) | Rechazo |
| IA | C2PA, IPTC trainedAlgorithmicMedia, metadatos de SD/ComfyUI/DALL·E/Firefly/Midjourney/Gemini | Rechazo |
| Editores | Photoshop, GIMP, Picsart, Snapseed, Canva, Lightroom… | Revisión |
| ELA (JPG) | Zonas con compresión distinta (pegados o retoques) | Revisión |
| Fecha / equipos | Fecha fuera del evento; aliados de otro equipo | Revisión |

**Tipo de combate (automático):**
- "Prisma de alianza" en tu bando = defensa de prisma; en el enemigo = ataque a prisma.
- Un recaudador ("Nombre Do'Algo") en tu bando = defensa de recaudador; en el enemigo = ataque a recaudador.
- Lo demás = agresión.

Ningún sistema detecta el 100% de las ediciones. Por eso los filtros se cruzan y siempre queda la revisión manual (y la aprobación automática se puede apagar por evento). Recortar sí se permite.

Probar el lector en el servidor:
```bash
cd server && npm run analyze -- parte1.png parte2.png
```

## Puntaje por defecto (editable por evento)

| Acción | Puntos |
|---|---|
| Defensa de prisma ganada | **30 (máximo)** |
| Victoria atacando prisma | 12 × focus |
| Victoria en agresión | 10 × focus |
| Victoria atacando recaudador | 5 × focus |
| Derrota: por enemigo eliminado | 2 × focus (opcional) |
| Defensa de recaudador ganada | **1 (mínimo)** |

El focus multiplica ×2. Si cambias las reglas a mitad del evento, usa **Recalcular puntos**.

## Seguridad

- **Todo se decide en la API**: puntos, validación, permisos e historial. Modificar la página en el navegador no sirve de nada.
- La API solo acepta llamadas de navegador desde tu GitHub Pages (CORS con lista exacta de orígenes).
- La sesión es un token Bearer: no usa cookies, así que es inmune a CSRF. En la base solo se guarda su hash. Dura 72 h, se revoca al cerrar sesión y se invalida al cambiar contraseña o rol.
- Contraseñas con scrypt. Bloqueo progresivo tras 5 intentos. Límite de intentos por usuario e IP (app + nginx).
- **2FA obligatoria para admins**. Solo el superadmin nombra admins, restablece contraseñas o quita 2FA. Nadie cambia su propio rol.
- La página tiene CSP estricta (solo su propio código y tu API), anti-iframe, y todo el texto se pinta como texto: no hay XSS.
- SQL siempre parametrizado.
- Las capturas se guardan fuera de cualquier carpeta pública y solo las ven su autor, su equipo y los admins.
- Las imágenes que suben los admins se re-codifican.
- **Historial inmutable**: triggers bloquean UPDATE/DELETE y los registros van encadenados con SHA-256 (`npm run verify-audit` o el botón "Verificar integridad").
- El servicio corre sin privilegios. Node escucha solo en 127.0.0.1 y nginx da la cara. El servidor no queda expuesto directamente gracias al túnel.

## Operación (en `server/`)

```bash
sudo systemctl status lyt-eventos      # estado
sudo journalctl -u lyt-eventos -f      # logs
npm run backup                         # respaldo manual (data/backups, guarda 30)
npm run verify-audit                   # verifica el historial
```
Restaurar un respaldo:
```bash
sudo systemctl stop lyt-eventos
cp data/backups/lyt-FECHA.db data/lyt.db && rm -f data/lyt.db-wal data/lyt.db-shm
sudo systemctl start lyt-eventos
```
Respalda también `server/data/uploads/` (las capturas), por ejemplo en tu Cofre.

Aviso a Discord (opcional): pon el webhook en `DISCORD_WEBHOOK_URL` de `server/.env`.

**Probar todo en local:**
1. Pon `FRONTEND_ORIGINS=http://localhost:8080` en `server/.env` y arranca con `npm start` (dentro de `server/`).
2. En `frontend/config.js` pon `API_URL: 'http://127.0.0.1:3080'`.
3. En `frontend/index.html` cambia `__API_ORIGIN__` por `http://127.0.0.1:3080`.
4. Sirve el frontend con `python3 -m http.server 8080` dentro de `frontend/`.
5. No subas esos cambios locales.
