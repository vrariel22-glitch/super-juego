# Neon Brawl: Epoch MMORPG Online

Proyecto web multijugador 2D estilo fantasía/MMORPG con lobby, cuentas, amigos, ranking, pase, misiones, clases, razas, personalización visual y combate en mapas grandes.

## Probar local

```bash
npm install
npm start
```

Abrí en Chrome: `http://localhost:3000`

## Subir a GitHub + Render

1. Creá un repositorio nuevo en GitHub.
2. Subí todo el contenido de esta carpeta.
3. En Render: New > Web Service > conectá tu repo.
4. Build Command: `npm install`
5. Start Command: `npm start`
6. El servidor usa `process.env.PORT`, así que Render lo detecta bien.

## Persistencia

Las cuentas, amigos, ranking e inventario se guardan en JSON dentro de `DATA_DIR`. En Render gratis los archivos del servicio pueden reiniciarse, así que para ranking real y cuentas permanentes usá un Persistent Disk montado en `/var/data` o migrá a PostgreSQL.

## Optimización para 512 MB de RAM

El servidor NO carga imágenes pesadas en memoria. Sirve assets estáticos y procesa solo estado liviano de salas. La fluidez se mejora del lado cliente con interpolación, suavizado de cámara, renderScale, límite de partículas y calidad ajustable.

## Controles

- WASD / flechas: mover
- Click izquierdo: ataque básico
- 1, 2, 3: habilidades
- Shift: dash
- Enter: chat

## Nota honesta

Este ZIP incluye assets generados y código editable. No reemplaza un equipo completo de artistas/animadores como un juego comercial grande, pero deja una base bastante completa para subir online, probar con amigos y seguir expandiendo.
