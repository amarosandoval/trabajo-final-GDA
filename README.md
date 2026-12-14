# Plataforma de Gestión de Activos · ACT010-B

Aplicación web estática (HTML5 + CSS3 + JavaScript ES6 sin dependencias externas) diseñada para ser publicada directamente en **GitHub Pages** o ejecutada de forma local. Procesa los archivos CSV del CMMS simulado (`data/00_Descarga_CMMS.csv` a `data/07_Lote_prueba.csv`) aplicando las reglas de calidad, indicadores de confiabilidad, análisis de malos actores, matriz de criticidad, trazabilidad FMECA–RCM II, programa semanal y validación contra Excel.

## Estructura del proyecto

- `index.html`: Interfaz principal con los 5 módulos requeridos por la rúbrica.
- `styles.css`: Estilos responsivos y de alto contraste.
- `js/csvParser.js`: Parser CSV RFC-4180 que preserva identificadores como texto (retira apóstrofo inicial `'`), normaliza fechas `DD-MM-YYYY HH:mm` / `YYYY-MM-DD HH:mm` y distingue celdas vacías (`null`) de cero.
- `js/engine.js`: Motor de cálculo determinístico (control de calidad, cohorte, indicadores piloto, mezcla por tipo, Pareto, Jack Knife, matriz 5×5, programador semanal con capacidad y evaluación económica).
- `js/charts.js`: Gráficos SVG interactivos (Pareto con curva acumulada, Jack Knife log-log con cortes `N/Q` y `D/N`, tendencia mensual, matriz 5×5 y backlog).
- `js/app.js`: Controlador de vistas, filtros dinámicos, simulador de lote de prueba (`07_Lote_prueba.csv`) y tabla de validación editable.
- `data/`: Copia limpia de los 8 archivos CSV de `Adjuntos_CMMS`.
- `.nojekyll`: Evita procesamiento Jekyll al publicar en GitHub Pages.

## Publicación en GitHub Pages

1. Suba el repositorio a GitHub manteniendo `index.html`, `styles.css`, `js/` y `data/` en la raíz (o en la rama `main`).
2. En el repositorio de GitHub, vaya a **Settings → Pages**.
3. En **Source**, seleccione **Deploy from a branch**, elija la rama `main` y carpeta `/ (root)`, y guarde.
4. En unos segundos la plataforma quedará disponible en `https://<usuario>.github.io/<repositorio>/`.

## Ejecución local

Debido a que los navegadores bloquean `fetch()` sobre rutas `file://`, levante un servidor HTTP local estático en la carpeta del proyecto:

- Con Python: `python -m http.server 8080` y abrir `http://localhost:8080`
- Con Node.js: `npx serve .`
- Con VS Code: extensión **Live Server** sobre `index.html`.
- Alternativamente, si abre `index.html` directamente como archivo local, puede cargar los CSV con el botón **"Subir archivos CSV"** o arrastrándolos a la zona de carga en la pestaña **1. Carga y Control**.
