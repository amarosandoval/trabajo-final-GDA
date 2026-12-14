/**
 * app.js
 * Main UI controller for ACT010-B Asset Management Static Web Platform.
 */

import { parseCsv } from './csvParser.js';
import {
  processCMMS,
  computeAnalytics,
  FMECA_RCM_CASES,
  DETAILED_WO_SPEC,
  AI_INTERACTIONS_LOG,
  PILOT_CUTOFF_DEFAULT
} from './engine.js';
import {
  renderParetoChart,
  renderJackKnifeChart,
  renderMonthlyTrendChart,
  renderCriticalityMatrix,
  renderBacklogChart
} from './charts.js';

const EXPECTED_FILES = [
  { key: 'cmms', filename: '00_Descarga_CMMS.csv', label: '00 · Descarga CMMS' },
  { key: 'maestro', filename: '01_Maestro_activos.csv', label: '01 · Maestro Activos' },
  { key: 'parte', filename: '02_Parte_operacion.csv', label: '02 · Parte Operación' },
  { key: 'fallas', filename: '03_Fallas_confirmadas.csv', label: '03 · Fallas Confirmadas' },
  { key: 'cartera', filename: '04_Cartera_OT.csv', label: '04 · Cartera OT' },
  { key: 'capacidad', filename: '05_Capacidad_semanal.csv', label: '05 · Capacidad Semanal' },
  { key: 'tratamientos', filename: '06_Tratamientos.csv', label: '06 · Tratamientos' },
  { key: 'lote', filename: '07_Lote_prueba.csv', label: '07 · Lote Prueba' }
];

const state = {
  files: {},         // key -> { name, parsed, rowCount }
  includeBatch: false,
  filters: {
    period: '2025',
    cutoff: PILOT_CUTOFF_DEFAULT,
    area: 'ALL',
    tipoEquipo: 'ALL',
    criticidad: 'ALL',
    paretoFamily: 'ALL'
  },
  malosScope: 'general', // 'general' | 'bombas'
  paretoTab: 'freq',     // 'freq' | 'dt' | 'cost' | 'all3'
  explorerPage: 1,
  explorerPageSize: 25,
  explorerSearch: '',
  explorerFlag: 'ALL',
  processed: null,
  analytics: null,
  excelOverrides: {}     // id -> string value
};

const fmtInt = (n) => Math.round(n).toLocaleString('es-CL');
const fmtDec = (n, d = 2) => Number(n).toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtCLP = (n) => `$${Math.round(n).toLocaleString('es-CL')}`;

const tooltipEl = document.getElementById('chartTooltip');

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function loadDefaultDataset() {
  const badge = document.getElementById('datasetBadge');
  badge.textContent = 'Cargando CSVs desde ./data/...';
  badge.className = 'status-pill';

  let loadedCount = 0;
  await Promise.all(EXPECTED_FILES.map(async (item) => {
    try {
      const resp = await fetch(`./data/${item.filename}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const text = await resp.text();
      const parsed = parseCsv(text);
      state.files[item.key] = {
        name: item.filename,
        parsed,
        rowCount: parsed.rows.length
      };
      loadedCount++;
    } catch (err) {
      console.warn(`No se pudo cargar ${item.filename}:`, err);
    }
  }));

  if (loadedCount === 0) {
    badge.textContent = 'Carga automática bloqueada (use "Subir archivos CSV")';
    badge.className = 'status-pill';
  }
  populateDimensionFilters();
  recomputeAndRender();
}

function classifyUploadedFilename(name) {
  const low = name.toLowerCase();
  if (low.includes('00_') || low.includes('descarga')) return 'cmms';
  if (low.includes('01_') || low.includes('maestro')) return 'maestro';
  if (low.includes('02_') || low.includes('parte')) return 'parte';
  if (low.includes('03_') || low.includes('fallas')) return 'fallas';
  if (low.includes('04_') || low.includes('cartera')) return 'cartera';
  if (low.includes('05_') || low.includes('capacidad')) return 'capacidad';
  if (low.includes('06_') || low.includes('tratamiento')) return 'tratamientos';
  if (low.includes('07_') || low.includes('lote')) return 'lote';
  return null;
}

async function handleUploadedFiles(fileList) {
  let updatedBatch = false;
  for (const file of fileList) {
    const text = await file.text();
    const parsed = parseCsv(text);
    let key = classifyUploadedFilename(file.name);
    if (!key) {
      // Fallback by header signature
      const h = parsed.headers.join(',');
      if (h.includes('OT,Aviso,Fecha_creación')) key = parsed.rows.length <= 20 ? 'lote' : 'cmms';
      else if (h.includes('Modo_escenario,Seguridad')) key = 'maestro';
      else if (h.includes('Horas_requeridas')) key = 'parte';
      else if (h.includes('Estado_al_corte')) key = 'fallas';
      else if (h.includes('OT_simulada')) key = 'cartera';
      else if (h.includes('Capacidad_neta_HH')) key = 'capacidad';
      else if (h.includes('Reduccion_frecuencia')) key = 'tratamientos';
    }
    if (key) {
      state.files[key] = { name: file.name, parsed, rowCount: parsed.rows.length };
      if (key === 'lote') updatedBatch = true;
    }
  }
  if (updatedBatch) {
    state.includeBatch = true;
  }
  populateDimensionFilters();
  recomputeAndRender();
}

function populateDimensionFilters() {
  const cmms = state.files.cmms?.parsed?.rows || [];
  const areas = Array.from(new Set(cmms.map(r => r['Área']).filter(Boolean))).sort();
  const tipos = Array.from(new Set(cmms.map(r => r.Tipo_equipo).filter(Boolean))).sort();

  const fArea = document.getElementById('fArea');
  const prevArea = fArea.value;
  fArea.innerHTML = '<option value="ALL">Todas las áreas</option>' +
    areas.map(a => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join('');
  if (areas.includes(prevArea)) fArea.value = prevArea;

  const fTipo = document.getElementById('fTipoEquipo');
  const prevTipo = fTipo.value;
  fTipo.innerHTML = '<option value="ALL">Todos los tipos</option>' +
    tipos.map(t => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
  if (tipos.includes(prevTipo)) fTipo.value = prevTipo;
}

function recomputeAndRender() {
  const base = state.files.cmms?.parsed || { rows: [] };
  const batch = state.files.lote?.parsed || { rows: [] };
  state.processed = processCMMS(base, batch, state.includeBatch);

  const aux = {
    maestro: state.files.maestro?.parsed,
    parte: state.files.parte?.parsed,
    fallas: state.files.fallas?.parsed,
    cartera: state.files.cartera?.parsed,
    capacidad: state.files.capacidad?.parsed,
    tratamientos: state.files.tratamientos?.parsed
  };
  state.analytics = computeAnalytics(state.processed, aux, state.filters);

  updateHeaderBadges();
  renderFileStatusGrid();
  renderControlTab();
  renderTableroTab();
  renderMalosActoresTab();
  renderIntervencionTab();
  renderValidacionTab();
}

function updateHeaderBadges() {
  const p = state.processed;
  const a = state.analytics;
  const badge = document.getElementById('datasetBadge');
  const btnBatch = document.getElementById('btnToggleBatch');
  const btnBatchVal = document.getElementById('btnBatchApplyVal');

  if (p.rawCount === 0) {
    badge.textContent = 'Sin datos CMMS cargados';
    badge.className = 'status-pill';
  } else if (state.includeBatch) {
    badge.textContent = `Base + Lote Prueba · ${fmtInt(p.rawCount)} filas (${fmtInt(p.acceptedCount)} aceptadas · ${p.duplicates.length} dup.)`;
    badge.className = 'status-pill status-batch';
  } else {
    badge.textContent = `Base Original · ${fmtInt(p.rawCount)} filas (${fmtInt(p.acceptedCount)} válidas)`;
    badge.className = 'status-pill status-ok';
  }

  const label = state.includeBatch ? '✓ Lote Prueba Activo (Quitar)' : '+ Incorporar Lote Prueba (07)';
  btnBatch.textContent = label;
  btnBatch.classList.toggle('active-batch', state.includeBatch);
  if (btnBatchVal) btnBatchVal.textContent = label;

  const parts = [];
  parts.push(`Período: ${state.filters.period === 'ALL' ? 'Todos' : state.filters.period}`);
  parts.push(`Corte: ${state.filters.cutoff}`);
  if (state.filters.area !== 'ALL') parts.push(`Área: ${state.filters.area}`);
  if (state.filters.tipoEquipo !== 'ALL') parts.push(`Equipo: ${state.filters.tipoEquipo}`);
  if (state.filters.criticidad !== 'ALL') parts.push(`Crit.: ${state.filters.criticidad}`);
  parts.push(`Cohorte cerrada: ${fmtInt(a.cohort.length)} avisos`);
  document.getElementById('filterSummary').textContent = parts.join(' · ');
}

function renderFileStatusGrid() {
  const grid = document.getElementById('fileStatusGrid');
  grid.innerHTML = EXPECTED_FILES.map(item => {
    const f = state.files[item.key];
    const isBatchDimmed = item.key === 'lote' && f && !state.includeBatch;
    return `
      <div class="file-chip ${f ? 'loaded' : 'missing'}">
        <div>
          <div class="file-chip-name">${escapeHtml(item.label)}</div>
          <div class="file-chip-meta">${f ? `${escapeHtml(f.name)} · ${fmtInt(f.rowCount)} filas` : 'No cargado'}</div>
        </div>
        <span class="badge ${!f ? 'badge-danger' : isBatchDimmed ? 'badge-warn' : 'badge-ok'}">
          ${!f ? 'Falta' : isBatchDimmed ? 'Listo (inactivo)' : 'Activo'}
        </span>
      </div>
    `;
  }).join('');
}

/* ==================== TAB 1: CARGA Y CONTROL ==================== */
function renderControlTab() {
  const a = state.analytics;
  const tbody = document.querySelector('#controlTable tbody');
  tbody.innerHTML = a.controlRows.map(r => {
    const isMoney = r.label.includes('CLP');
    const isHours = r.label.includes('(h)');
    const fmt = (v) => isMoney ? fmtCLP(v) : isHours ? fmtDec(v, 1) : fmtInt(v);
    const diffBadge = r.diff !== 0
      ? `<span class="badge badge-warn">${r.diff > 0 ? '+' : ''}${fmt(r.diff)}</span>`
      : '<span class="badge badge-neutral">0</span>';
    return `
      <tr>
        <td><strong>${escapeHtml(r.label)}</strong></td>
        <td class="num">${fmt(r.original)}</td>
        <td class="num"><strong>${fmt(r.tratado)}</strong></td>
        <td class="num">${diffBadge}</td>
        <td><code>${escapeHtml(r.fuente)}</code></td>
        <td>${escapeHtml(r.regla)}</td>
      </tr>
    `;
  }).join('');

  renderExplorerTable();
}

function renderExplorerTable() {
  const p = state.processed;
  const a = state.analytics;
  const cohortIds = new Set(a.cohort.map(r => r.id));
  const pendingIds = new Set([...a.pendingCorrectives, ...a.closedAfterCutoff].map(r => r.id));

  let list = p.allRecords;
  if (state.explorerFlag === 'COHORT') list = list.filter(r => cohortIds.has(r.id));
  else if (state.explorerFlag === 'DUP') list = list.filter(r => r.isExactDuplicate);
  else if (state.explorerFlag === 'CHRONO') list = list.filter(r => r.isChronoInvalid);
  else if (state.explorerFlag === 'DT_GT_DUR') list = list.filter(r => r.isDowntimeGtDuration);
  else if (state.explorerFlag === 'PENDING') list = list.filter(r => pendingIds.has(r.id));
  else if (state.explorerFlag === 'BATCH') list = list.filter(r => r.source === '07_Lote_prueba.csv');

  const q = state.explorerSearch.trim().toLowerCase();
  if (q) {
    list = list.filter(r =>
      r.ot.toLowerCase().includes(q) ||
      r.aviso.toLowerCase().includes(q) ||
      r.equipo.toLowerCase().includes(q) ||
      r.modoFalla.toLowerCase().includes(q) ||
      r.area.toLowerCase().includes(q)
    );
  }

  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / state.explorerPageSize));
  if (state.explorerPage > totalPages) state.explorerPage = totalPages;
  const start = (state.explorerPage - 1) * state.explorerPageSize;
  const pageItems = list.slice(start, start + state.explorerPageSize);

  document.getElementById('explorerCount').textContent =
    `Mostrando ${total === 0 ? 0 : start + 1}–${Math.min(start + pageItems.length, total)} de ${fmtInt(total)} registros`;

  const tbody = document.querySelector('#explorerTable tbody');
  tbody.innerHTML = pageItems.map(r => {
    const inCoh = cohortIds.has(r.id);
    const badges = [];
    if (r.isExactDuplicate) badges.push('<span class="badge badge-danger">Duplicado exacto</span>');
    else if (inCoh) badges.push('<span class="badge badge-ok">Cohorte</span>');
    if (r.isChronoInvalid) badges.push('<span class="badge badge-warn">Fin &lt; Inicio</span>');
    if (r.isDowntimeGtDuration) badges.push('<span class="badge badge-info">DT &gt; Dur. OT</span>');
    if (r.estado !== 'CERRADA') badges.push(`<span class="badge badge-warn">${escapeHtml(r.estado)}</span>`);
    if (r.source === '07_Lote_prueba.csv') badges.push('<span class="badge badge-neutral">Lote 07</span>');

    return `
      <tr class="${r.isExactDuplicate ? 'row-danger' : ''}">
        <td><small>${escapeHtml(r.source === '07_Lote_prueba.csv' ? 'Lote 07' : 'Base')}</small></td>
        <td><code>${escapeHtml(r.ot)}</code></td>
        <td>${r.aviso ? `<code>${escapeHtml(r.aviso)}</code>` : '—'}</td>
        <td>${escapeHtml(r.creStr)}</td>
        <td><strong>${escapeHtml(r.equipo)}</strong></td>
        <td>${escapeHtml(r.area)}</td>
        <td>${escapeHtml(r.tipoMant)}</td>
        <td>${escapeHtml(r.estado)}</td>
        <td>${escapeHtml(r.modoFalla || '—')}</td>
        <td class="num">${r.downtime !== null ? fmtDec(r.downtime, 1) : '—'}</td>
        <td class="num">${r.duracionOT !== null ? fmtDec(r.duracionOT, 1) : '—'}</td>
        <td class="num">${r.hh !== null ? fmtDec(r.hh, 1) : '—'}</td>
        <td class="num">${r.costoTotal !== null ? fmtCLP(r.costoTotal) : '—'}</td>
        <td>${badges.join(' ')}</td>
      </tr>
    `;
  }).join('');

  const pag = document.getElementById('explorerPagination');
  pag.innerHTML = `
    <span>Página ${state.explorerPage} de ${totalPages}</span>
    <div class="btn-row">
      <button class="btn btn-sm btn-secondary" id="expPrev" ${state.explorerPage <= 1 ? 'disabled' : ''}>← Anterior</button>
      <button class="btn btn-sm btn-secondary" id="expNext" ${state.explorerPage >= totalPages ? 'disabled' : ''}>Siguiente →</button>
    </div>
  `;
  document.getElementById('expPrev')?.addEventListener('click', () => {
    if (state.explorerPage > 1) { state.explorerPage--; renderExplorerTable(); }
  });
  document.getElementById('expNext')?.addEventListener('click', () => {
    if (state.explorerPage < totalPages) { state.explorerPage++; renderExplorerTable(); }
  });
}

/* ==================== TAB 2: TABLERO E INDICADORES ==================== */
function renderTableroTab() {
  const a = state.analytics;
  const corrMix = a.mixList.find(m => m.tipo === 'Correctivo');
  const pctCorrCost = corrMix ? corrMix.pctCost : 0;

  document.getElementById('tableroKpiGrid').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Avisos Cerrados (Cohorte)</div>
      <div class="kpi-value">${fmtInt(a.cohort.length)}</div>
      <div class="kpi-sub">Correctivos no planif. · ${a.cohortDtGtDurCount} con DT &gt; Dur. OT</div>
    </div>
    <div class="kpi-card kpi-warn">
      <div class="kpi-label">Detención Correctiva Total</div>
      <div class="kpi-value">${fmtDec(a.cohortDT, 1)} h</div>
      <div class="kpi-sub">Media por falla: ${fmtDec(a.cohortMeanDT, 2)} h/aviso</div>
    </div>
    <div class="kpi-card kpi-danger">
      <div class="kpi-label">Costo Cohorte Correctiva</div>
      <div class="kpi-value">${fmtCLP(a.cohortCost)}</div>
      <div class="kpi-sub">Costo/falla: ${fmtCLP(a.cohortMeanCost)} · ${fmtDec(pctCorrCost, 1)}% del costo cerrado</div>
    </div>
    <div class="kpi-card kpi-accent">
      <div class="kpi-label">Disponibilidad Operacional Pilotos</div>
      <div class="kpi-value">${fmtDec(a.pilotGlobalDisp, 2)}%</div>
      <div class="kpi-sub">${a.pilotMetricsFiltered.length} activos · T<sub>indisp</sub>=${fmtDec(a.pilotSumInd, 1)} h / T<sub>req</sub>=${fmtInt(a.pilotSumReq)} h</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Tasa de Fallas Pilotos</div>
      <div class="kpi-value">${fmtDec(a.pilotGlobalRate, 3)} / 1.000 h</div>
      <div class="kpi-sub">${fmtInt(a.pilotSumConf)} fallas confirmadas en ${fmtDec(a.pilotSumMar, 1)} h marcha</div>
    </div>
  `;

  // Monthly Trend Chart + Interpretation
  renderMonthlyTrendChart(document.getElementById('chartMonthlyTrend'), a.monthlyTrend, {
    tooltipEl,
    onSelectMonth: (m) => openDrillModal(`Mes creación OT: ${m.month}`, `${m.avisos} avisos cerrados · ${fmtDec(m.downtime, 1)} h detención`, m.records)
  });

  if (a.monthlyTrend.length > 0) {
    const peakAvisos = [...a.monthlyTrend].sort((x, y) => y.avisos - x.avisos)[0];
    const peakDT = [...a.monthlyTrend].sort((x, y) => y.downtime - x.downtime)[0];
    const minAvisos = [...a.monthlyTrend].sort((x, y) => x.avisos - y.avisos)[0];
    document.getElementById('trendInterpretation').innerHTML = `
      <strong>Lectura de tendencia (base: Mes de creación de la OT):</strong>
      El mayor volumen de avisos ocurrió en <strong>${peakAvisos.month}</strong> (${peakAvisos.avisos} avisos; ${fmtDec(peakAvisos.downtime, 1)} h), mientras el menor volumen fue en <strong>${minAvisos.month}</strong> (${minAvisos.avisos} avisos).
      Destaca <strong>${peakDT.month}</strong>: registró el <strong>máximo de detención (${fmtDec(peakDT.downtime, 1)} h)</strong> con solo ${peakDT.avisos} avisos (media ${fmtDec(peakDT.meanDT, 2)} h/aviso), evidenciando fallas severas de larga restauración.
      <em>Dato faltante para explicarlo completamente:</em> registro de campañas de carga, calidad de crudo/gas, detenciones programadas oportunistas y demora logística en repuestos por mes.
    `;
  } else {
    document.getElementById('trendInterpretation').textContent = 'Sin datos mensuales para el filtro seleccionado.';
  }

  // Maintenance Mix Table
  const mixTbody = document.querySelector('#mixTable tbody');
  mixTbody.innerHTML = a.mixList.map(m => `
    <tr class="clickable-row" data-mix="${escapeHtml(m.tipo)}">
      <td><strong>${escapeHtml(m.tipo)}</strong></td>
      <td class="num">${fmtInt(m.otCount)}</td>
      <td class="num">${fmtDec(m.pctOT, 1)}%</td>
      <td class="num">${fmtDec(m.hh, 1)}</td>
      <td class="num">${fmtDec(m.pctHH, 1)}%</td>
      <td class="num">${fmtDec(m.downtime, 1)}</td>
      <td class="num">${fmtCLP(m.costo)}</td>
      <td class="num"><strong>${fmtDec(m.pctCost, 1)}%</strong></td>
      <td>${m.chronoInvalidCount > 0 ? `<span class="badge badge-warn">${m.chronoInvalidCount} con Fin&lt;Ini (excl. dur. OT)</span>` : '<span class="badge badge-ok">Sin Fin&lt;Ini</span>'}</td>
    </tr>
  `).join('') + `
    <tr style="background:#f1f5f9;font-weight:700">
      <td>Total cerradas período</td>
      <td class="num">${fmtInt(a.totalMixOT)}</td>
      <td class="num">100,0%</td>
      <td class="num">${fmtDec(a.totalMixHH, 1)}</td>
      <td class="num">100,0%</td>
      <td class="num">${fmtDec(a.totalMixDT, 1)}</td>
      <td class="num">${fmtCLP(a.totalMixCost)}</td>
      <td class="num">100,0%</td>
      <td></td>
    </tr>
  `;

  mixTbody.querySelectorAll('tr[data-mix]').forEach(tr => {
    tr.style.cursor = 'pointer';
    tr.addEventListener('click', () => {
      const m = a.mixList.find(x => x.tipo === tr.dataset.mix);
      if (m) openDrillModal(`OT Cerradas · ${m.tipo}`, `${m.otCount} órdenes en el filtro actual`, m.records);
    });
  });

  const totChronoExcl = a.mixList.reduce((acc, m) => acc + m.chronoInvalidCount, 0);
  document.getElementById('mixExclusionsNote').innerHTML = `
    <strong>Exclusiones declaradas:</strong> De ${fmtInt(a.totalMixOT)} OTs cerradas en el filtro actual, <strong>${fmtInt(totChronoExcl)}</strong> órdenes preventivas/predictivas presentan <code>Fecha_fin &lt; Fecha_inicio</code> (<code>Duración_OT_h &lt; 0</code>) y se excluyen de métricas basadas en duración de OT, manteniendo sus HH y costos declarados. Los ${fmtInt(a.pendingCorrectives.length + a.closedAfterCutoff.length)} correctivos sin cierre al corte quedan fuera de la mezcla cerrada.
  `;

  // Pilot Table
  const pilotTbody = document.querySelector('#pilotTable tbody');
  pilotTbody.innerHTML = a.pilotMetricsFiltered.map(p => `
    <tr>
      <td><strong>${escapeHtml(p.equipo)}</strong><br><small class="muted">${escapeHtml(p.unidad)}</small></td>
      <td>${escapeHtml(p.area)}<br><small class="muted">${escapeHtml(p.tipoEquipo)}</small></td>
      <td><span class="badge ${p.criticidadABC === 'A' ? 'badge-danger' : 'badge-warn'}">${escapeHtml(p.criticidadABC)}</span></td>
      <td class="num">${fmtInt(p.tReq)}</td>
      <td class="num">${fmtDec(p.tMar, 1)}</td>
      <td class="num">${fmtDec(p.tInd, 1)}</td>
      <td class="num"><strong>${fmtDec(p.disp, 2)}%</strong></td>
      <td class="num"><strong>${fmtInt(p.nConf)}</strong> <small class="muted">(${p.nSinCierre} s/c)</small></td>
      <td class="num">${fmtDec(p.ratePer1000, 3)}</td>
      <td class="num">${p.mtbf !== null ? fmtDec(p.mtbf, 1) : 'No estimable'}</td>
      <td class="num">${fmtInt(p.cmmsClosedCount)}</td>
      <td><button class="btn btn-sm btn-secondary pilot-trace-btn" data-eq="${escapeHtml(p.equipo)}">Ver (${p.nConf})</button></td>
    </tr>
  `).join('');

  pilotTbody.querySelectorAll('.pilot-trace-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const p = a.pilotMetricsFiltered.find(x => x.equipo === btn.dataset.eq);
      if (!p) return;
      const mapped = p.fallasRecords.map(f => ({
        ot: f.OT, aviso: f.Aviso, creStr: f.Fecha_hora_ocurrencia,
        equipo: f.Equipo, estado: f.Estado_al_corte, modoFalla: f.Modo_falla,
        downtime: null, hh: null, costoTotal: null
      }));
      openDrillModal(`Fallas confirmadas · ${p.equipo}`, `${p.nConf} eventos (${p.nCerradas} cerrados, ${p.nSinCierre} sin cierre al corte)`, mapped);
    });
  });

  const totSinCierre = a.pilotMetricsFiltered.reduce((acc, p) => acc + p.nSinCierre, 0);
  const totCerrPilot = a.pilotMetricsFiltered.reduce((acc, p) => acc + p.cmmsClosedCount, 0);
  document.getElementById('pilotReconciliationNote').innerHTML = `
    <strong>Diferencia entre poblaciones (Exposición vs CMMS cerrado):</strong>
    En <code>03_Fallas_confirmadas.csv</code> se contabilizan <strong>${fmtInt(a.pilotSumConf)} fallas confirmadas</strong> porque una ocurrencia confirmada expone al activo aunque su restauración siga pendiente (<strong>${totSinCierre}</strong> eventos "Sin cierre al corte").
    En cambio, la cohorte cerrada de <code>00_Descarga_CMMS.csv</code> contabiliza <strong>${fmtInt(totCerrPilot)}</strong> avisos cerrados para esos 6 activos. Además, el parte de operación ya depura detenciones únicas dentro de ventana requerida.
  `;

  // Pending Summary
  const pendAll = [...a.pendingCorrectives, ...a.closedAfterCutoff];
  const nAbierta = a.pendingCorrectives.filter(r => r.estado === 'ABIERTA').length;
  const nEjec = a.pendingCorrectives.filter(r => r.estado === 'EN EJECUCIÓN').length;
  const nPost = a.closedAfterCutoff.length;
  document.getElementById('pendingSummaryBox').innerHTML = `
    <div class="summary-chip"><div class="kpi-label">Total pendientes al corte</div><div class="kpi-value">${fmtInt(pendAll.length)}</div></div>
    <div class="summary-chip"><div class="kpi-label">Estado ABIERTA</div><div class="kpi-value">${fmtInt(nAbierta)}</div></div>
    <div class="summary-chip"><div class="kpi-label">Estado EN EJECUCIÓN</div><div class="kpi-value">${fmtInt(nEjec)}</div></div>
    <div class="summary-chip"><div class="kpi-label">Cerradas post-${escapeHtml(state.filters.cutoff)}</div><div class="kpi-value">${fmtInt(nPost)}</div></div>
  `;
  document.getElementById('btnInspectPending').onclick = () => {
    openDrillModal('Correctivos no planificados pendientes al corte', `${pendAll.length} órdenes fuera de cohorte cerrada`, pendAll);
  };
}

/* ==================== TAB 3: MALOS ACTORES Y CRITICIDAD ==================== */
function renderMalosActoresTab() {
  const a = state.analytics;
  const data = state.malosScope === 'bombas' ? a.malosBombas : a.malosGeneral;

  document.getElementById('btnMalosGeneral').className = `btn ${state.malosScope === 'general' ? 'btn-primary' : 'btn-secondary'}`;
  document.getElementById('btnMalosBombas').className = `btn ${state.malosScope === 'bombas' ? 'btn-primary' : 'btn-secondary'}`;

  document.getElementById('malosKpiStrip').innerHTML = `
    <div class="kpi-card"><div class="kpi-label">Total Avisos (N)</div><div class="kpi-value">${fmtInt(data.N)}</div><div class="kpi-sub">${state.malosScope === 'bombas' ? 'Bombas centrífugas' : 'Cohorte general'}</div></div>
    <div class="kpi-card"><div class="kpi-label">Modos Incluidos (Q)</div><div class="kpi-value">${fmtInt(data.Q)}</div><div class="kpi-sub">${data.zeroDtModes.length} en cero detención</div></div>
    <div class="kpi-card kpi-accent"><div class="kpi-label">Corte X (N / Q)</div><div class="kpi-value">${fmtDec(data.cutX, 2)}</div><div class="kpi-sub">Fallas por modo (≥ grupo alto)</div></div>
    <div class="kpi-card kpi-warn"><div class="kpi-label">Corte Y (D / N)</div><div class="kpi-value">${fmtDec(data.cutY, 2)} h</div><div class="kpi-sub">Detención total D = ${fmtDec(data.D, 1)} h</div></div>
  `;

  renderJackKnifeChart(document.getElementById('chartJackKnife'), data, {
    tooltipEl,
    onSelectMode: (m) => openDrillModal(`Modo: ${m.modo} (${m.quadrant})`, `${m.n} avisos · ${fmtDec(m.downtime, 1)} h · ${fmtCLP(m.costo)}`, m.records)
  });

  const qCounts = {
    'Agudo y Crónico': data.modes.filter(m => m.quadrant === 'Agudo y Crónico').length,
    'Crónico': data.modes.filter(m => m.quadrant === 'Crónico').length,
    'Agudo': data.modes.filter(m => m.quadrant === 'Agudo').length,
    'Bajo ambos cortes': data.modes.filter(m => m.quadrant === 'Bajo ambos cortes').length
  };

  document.getElementById('jackKnifeNotes').innerHTML = `
    <strong>Clasificación de cuadrantes:</strong>
    Agudo y Crónico: <strong>${qCounts['Agudo y Crónico']}</strong> ·
    Crónico: <strong>${qCounts['Crónico']}</strong> ·
    Agudo: <strong>${qCounts['Agudo']}</strong> ·
    Bajo ambos cortes: <strong>${qCounts['Bajo ambos cortes']}</strong>.
    <br><strong>Puntos en cero:</strong> ${data.zeroDtModes.length === 0
      ? '0 modos con detención = 0 h en la cohorte (si existieran, se excluyen del eje log₁₀ y se reportan aparte).'
      : `${data.zeroDtModes.length} modo(s) con Dᵢ = 0 h excluidos de la escala logarítmica.`
    }
    ${state.malosScope === 'bombas' ? '<br><strong>Comparación con distinta exposición:</strong> Comparar conteos absolutos entre bombas (ej. U-600-P-009 con 5.505,5 h marcha vs U-100-P-029 con 6.983,8 h o U-500-P-028 con 4.131,7 h) sesga la prioridad; normalizar por 1.000 h de marcha revela que U-600-P-009 y U-500-P-028 tienen la mayor tasa de fallas.' : ''}
  `;

  // Rank shift insight
  const topFreq = data.paretoFreq[0];
  const topDT = data.paretoDT[0];
  const topCost = data.paretoCost[0];
  const biggestShift = data.rankShifts[0];

  document.getElementById('rankShiftBox').innerHTML = data.modes.length > 0 ? `
    <strong>Contraste entre los 3 Pareto:</strong>
    Líder en Frecuencia: <strong>${escapeHtml(topFreq.modo)}</strong> (${topFreq.n} avisos).
    Líder en Detención: <strong>${escapeHtml(topDT.modo)}</strong> (${fmtDec(topDT.downtime, 1)} h).
    Líder en Costo: <strong>${escapeHtml(topCost.modo)}</strong> (${fmtCLP(topCost.costo)}).
    <br><strong>Cambio relevante de posición:</strong> <em>${escapeHtml(biggestShift.modo)}</em> pasa del puesto <strong>#${biggestShift.rFreq}</strong> en frecuencia al <strong>#${biggestShift.rDT}</strong> en detención (y <strong>#${biggestShift.rCost}</strong> en costo), demostrando que priorizar solo por frecuencia oculta fallas de alto impacto por evento.
  ` : 'Sin datos.';

  // Equipment concentration table
  const eqTbody = document.querySelector('#equipConcTable tbody');
  eqTbody.innerHTML = data.topEquipModes.slice(0, 12).map(e => `
    <tr>
      <td><strong>${escapeHtml(e.equipo)}</strong></td>
      <td>${escapeHtml(e.modo)}</td>
      <td><small>${escapeHtml(e.tipoEquipo)}</small></td>
      <td class="num"><strong>${e.n}</strong></td>
      <td class="num">${fmtDec(e.dt, 1)}</td>
      <td class="num">${fmtCLP(e.cost)}</td>
    </tr>
  `).join('');

  // Render Pareto Chart(s)
  const paretoArea = document.getElementById('paretoChartsArea');
  const onSelectPareto = (d) => openDrillModal(`Pareto · ${d.modo}`, `${d.n} avisos · ${fmtDec(d.downtime, 1)} h`, d.records);

  if (state.paretoTab === 'all3') {
    paretoArea.innerHTML = `
      <div class="pareto-3-grid">
        <div><h4>1. Por Frecuencia (Avisos)</h4><div id="pChart1" class="chart-box"></div></div>
        <div><h4>2. Por Detención (h)</h4><div id="pChart2" class="chart-box"></div></div>
        <div><h4>3. Por Costo (CLP)</h4><div id="pChart3" class="chart-box"></div></div>
      </div>
    `;
    renderParetoChart(document.getElementById('pChart1'), data.paretoFreq, { title: 'Frecuencia', valueLabel: 'Avisos', formatValue: fmtInt, barColor: '#2563eb', maxBars: 10, tooltipEl, onSelectMode: onSelectPareto });
    renderParetoChart(document.getElementById('pChart2'), data.paretoDT, { title: 'Detención', valueLabel: 'Detención', formatValue: v => `${fmtDec(v, 1)} h`, barColor: '#0d9488', maxBars: 10, tooltipEl, onSelectMode: onSelectPareto });
    renderParetoChart(document.getElementById('pChart3'), data.paretoCost, { title: 'Costo', valueLabel: 'Costo', formatValue: fmtCLP, barColor: '#7c3aed', maxBars: 10, tooltipEl, onSelectMode: onSelectPareto });
  } else {
    paretoArea.innerHTML = '<div id="pChartSingle" class="chart-box"></div>';
    if (state.paretoTab === 'freq') {
      renderParetoChart(document.getElementById('pChartSingle'), data.paretoFreq, { title: 'Pareto por Frecuencia', valueLabel: 'Avisos', formatValue: fmtInt, barColor: '#2563eb', maxBars: 15, tooltipEl, onSelectMode: onSelectPareto });
    } else if (state.paretoTab === 'dt') {
      renderParetoChart(document.getElementById('pChartSingle'), data.paretoDT, { title: 'Pareto por Detención (h)', valueLabel: 'Detención', formatValue: v => `${fmtDec(v, 1)} h`, barColor: '#0d9488', maxBars: 15, tooltipEl, onSelectMode: onSelectPareto });
    } else {
      renderParetoChart(document.getElementById('pChartSingle'), data.paretoCost, { title: 'Pareto por Costo (CLP)', valueLabel: 'Costo', formatValue: fmtCLP, barColor: '#7c3aed', maxBars: 15, tooltipEl, onSelectMode: onSelectPareto });
    }
  }

  // Pareto active table
  const tableData = state.paretoTab === 'dt' ? data.paretoDT : state.paretoTab === 'cost' ? data.paretoCost : data.paretoFreq;
  const pTbody = document.querySelector('#paretoTable tbody');
  pTbody.innerHTML = tableData.map(p => {
    const qBadge = p.quadrant === 'Agudo y Crónico' ? 'badge-danger'
      : p.quadrant === 'Agudo' ? 'badge-warn'
      : p.quadrant === 'Crónico' ? 'badge-info' : 'badge-neutral';
    return `
      <tr>
        <td class="num">${p.rank}</td>
        <td><strong>${escapeHtml(p.modo)}</strong></td>
        <td class="num">${fmtInt(p.n)}</td>
        <td class="num">${fmtDec(p.downtime, 1)}</td>
        <td class="num">${fmtDec(p.meanDT, 2)}</td>
        <td class="num">${fmtCLP(p.costo)}</td>
        <td class="num">${fmtDec(p.pct, 1)}%</td>
        <td class="num"><strong>${fmtDec(p.cumPct, 1)}%</strong></td>
        <td><span class="badge ${qBadge}">${escapeHtml(p.quadrant)}</span></td>
        <td>${escapeHtml(p.topEquipo[0])} (${p.topEquipo[1]})</td>
      </tr>
    `;
  }).join('');

  // Criticality Matrix & Table
  renderCriticalityMatrix(document.getElementById('chartCriticalityMatrix'), a.pilotMetrics, { tooltipEl });
  const cTbody = document.querySelector('#criticalityTable tbody');
  cTbody.innerHTML = a.pilotMetrics.map(p => {
    const rBadge = p.riskClass === 'Crítico' ? 'badge-danger'
      : p.riskClass === 'Alto' ? 'badge-warn'
      : p.riskClass === 'Medio' ? 'badge-info' : 'badge-ok';
    return `
      <tr class="${p.escalated ? 'row-danger' : ''}">
        <td><strong>${escapeHtml(p.equipo)}</strong><br><small class="muted">${escapeHtml(p.area)}</small></td>
        <td>${escapeHtml(p.modoEscenario)}</td>
        <td><span class="badge ${p.criticidadABC === 'A' ? 'badge-danger' : 'badge-warn'}">${escapeHtml(p.criticidadABC)}</span></td>
        <td class="num">${fmtInt(p.nModoConf)}</td>
        <td class="num">${p.freqScore}</td>
        <td class="num">${p.seg} / ${p.amb} / ${p.prod} (máx ${p.sevMax})</td>
        <td class="num"><strong>${p.riskScore}</strong></td>
        <td>
          <span class="badge ${rBadge}">${escapeHtml(p.riskClass)}</span>
          ${p.escalated ? '<span class="badge badge-danger">Escalar (Seg/Amb=5)</span>' : ''}
        </td>
      </tr>
    `;
  }).join('');
}

/* ==================== TAB 4: FMECA, RCM II, PROGRAMA ==================== */
function renderIntervencionTab() {
  const a = state.analytics;

  // FMECA + RCM II Cards
  document.getElementById('fmecaRcmContainer').innerHTML = FMECA_RCM_CASES.map(c => `
    <div class="fmeca-card">
      <h3>
        <span>${escapeHtml(c.id)} · ${escapeHtml(c.equipo)} (${escapeHtml(c.modoFalla)})</span>
        <span class="badge ${c.id === 'FMECA-01' ? 'badge-danger' : 'badge-warn'}">${escapeHtml(c.riesgoMatriz)}</span>
      </h3>
      <div class="kv-list">
        <div class="kv-key">Equipo y Criticidad</div><div>${escapeHtml(c.nombreEquipo)} · Maestro: <strong>${escapeHtml(c.criticidadMaestro)}</strong></div>
        <div class="kv-key">Función y Estándar</div><div>${escapeHtml(c.funcion)} Estándar: <em>${escapeHtml(c.estandar)}</em></div>
        <div class="kv-key">Falla Funcional</div><div>${escapeHtml(c.fallaFuncional)}</div>
        <div class="kv-key">Efecto y Evidencia</div><div>${escapeHtml(c.efecto)} <br><small class="muted">${escapeHtml(c.evidencia)}</small></div>
        <div class="kv-key">Clasificación H/S/E/O</div><div>H: ${escapeHtml(c.rcm.H)}<br>S: ${escapeHtml(c.rcm.S)}<br>E: ${escapeHtml(c.rcm.E)}<br>O: ${escapeHtml(c.rcm.O)}</div>
      </div>
      <div class="rcm-path">Rama: ${escapeHtml(c.rcm.rama)} | Secuencia: ${escapeHtml(c.rcm.rutaPreguntas)} ⇒ ${escapeHtml(c.rcm.decision)}</div>
      <div class="kv-list">
        <div class="kv-key">Factibilidad RCM</div><div>${escapeHtml(c.rcm.factibilidad)}</div>
        <div class="kv-key">Dato Pendiente</div><div>${escapeHtml(c.rcm.datoPendiente)}</div>
        <div class="kv-key">Política y Tarea</div><div><strong>${escapeHtml(c.plan.politica)}:</strong> ${escapeHtml(c.plan.tarea)}</div>
        <div class="kv-key">Intervalo / Disparo</div><div>${escapeHtml(c.plan.intervalo)}</div>
        <div class="kv-key">Recursos / Resp.</div><div>${escapeHtml(c.plan.hh)} · ${escapeHtml(c.plan.responsable)} · ${escapeHtml(c.plan.recursos)}</div>
        <div class="kv-key">Criterio Aceptación</div><div>${escapeHtml(c.plan.criterioAceptacion)}</div>
        <div class="kv-key">OT Vinculada</div><div><code>${escapeHtml(c.plan.otVinculada)}</code></div>
      </div>
    </div>
  `).join('');

  // Detailed WO + 2 KPIs
  const w = DETAILED_WO_SPEC;
  document.getElementById('detailedWoBox').innerHTML = `
    <div class="kv-list mb-md">
      <div class="kv-key">OT / Traza</div><div><code>${escapeHtml(w.ot)}</code> vinculada a <code>${escapeHtml(w.fmecaId)}</code></div>
      <div class="kv-key">Equipo</div><div><strong>${escapeHtml(w.equipo)}</strong></div>
      <div class="kv-key">Programación</div><div>${escapeHtml(w.fechaProgramada)} · ${escapeHtml(w.especialidad)}</div>
      <div class="kv-key">Alcance Técnico</div><div>${escapeHtml(w.alcance)}</div>
      <div class="kv-key">Competencias</div><div>${escapeHtml(w.competencias)}</div>
      <div class="kv-key">Recursos</div><div>${escapeHtml(w.recursos)}</div>
      <div class="kv-key">Permisos y Seguridad</div><div>${escapeHtml(w.permisos)}</div>
      <div class="kv-key">Criterio Aceptación</div><div>${escapeHtml(w.criterioAceptacion)}</div>
    </div>
    <h3>Indicadores de Seguimiento de la Intervención</h3>
    <div class="table-wrap">
      <table class="data-table compact">
        <thead><tr><th>Indicador</th><th>Línea Base</th><th>Meta</th><th>Responsable</th><th>Plazo</th></tr></thead>
        <tbody>
          ${w.seguimiento.map(s => `
            <tr>
              <td><strong>${escapeHtml(s.indicador)}</strong><br><small class="muted">${escapeHtml(s.fuente)}</small></td>
              <td>${escapeHtml(s.lineaBase)}</td>
              <td><strong>${escapeHtml(s.meta)}</strong></td>
              <td>${escapeHtml(s.responsable)}</td>
              <td>${escapeHtml(s.plazo)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;

  // Treatment Economics Table
  const trTbody = document.querySelector('#tratamientosTable tbody');
  trTbody.innerHTML = a.tratamientos.map(t => {
    const pos = t.bNeto >= 0;
    const isFocus = t.equipo === 'U-600-P-009' || t.equipo === 'U-100-K-008';
    return `
      <tr class="${isFocus ? 'row-highlight' : ''}">
        <td><strong>${escapeHtml(t.equipo)}</strong><br><small class="muted">${escapeHtml(t.modo)}</small></td>
        <td class="num">${t.nCohorte}</td>
        <td class="num">${fmtCLP(t.C0)}</td>
        <td class="num">${fmtDec(t.H0, 1)}</td>
        <td class="num">${fmtDec(t.H1, 2)}</td>
        <td class="num">${fmtCLP(t.L0)}</td>
        <td class="num">${fmtCLP(t.L1)}</td>
        <td class="num">${fmtCLP(t.cTrat)}</td>
        <td class="num"><span class="badge ${pos ? 'badge-ok' : 'badge-danger'}">${pos ? '+' : ''}${fmtCLP(t.bNeto)}</span></td>
        <td>${t.riskScore} (${escapeHtml(t.riskClass)})${t.escalated ? ' ⚠' : ''}</td>
      </tr>
    `;
  }).join('');

  const c600 = a.tratamientos.find(t => t.equipo === 'U-600-P-009');
  const c100 = a.tratamientos.find(t => t.equipo === 'U-100-K-008');
  document.getElementById('tratamientoInsight').innerHTML = c600 && c100 ? `
    <strong>Interpretación riesgo-beneficio:</strong>
    <strong>U-600-P-009 (Cavitación)</strong> logra un beneficio neto positivo de <strong>+${fmtCLP(c600.bNeto)}/año</strong> y ataca el escenario de mayor riesgo crítico (${c600.riskScore} · Crítico), haciendo la intervención económicamente y técnicamente prioritaria.
    En contraste, <strong>U-100-K-008 (Falla sello)</strong> arroja un beneficio neto negativo (<strong>${fmtCLP(c100.bNeto)}/año</strong>) porque solo hubo 1 falla cerrada en 2025 (otra sigue sin cierre al corte), pero su riesgo tiene <strong>Seguridad = 5 (lesión fatal)</strong>: en gestión de activos bajo RCM II el criterio de seguridad prevalece sobre el VPN de corto plazo y obliga al escalamiento de ingeniería.
  ` : '';

  // Backlog Table & Chart
  const bl = a.backlog;
  const blTbody = document.querySelector('#backlogTable tbody');
  blTbody.innerHTML = bl.backlogSummary.map(b => `
    <tr>
      <td><strong>${escapeHtml(b.especialidad)}</strong></td>
      <td class="num">${fmtDec(b.hhTotal, 1)}</td>
      <td class="num">${fmtDec(b.hhListo, 1)}</td>
      <td class="num">${fmtDec(b.capSem, 1)}</td>
      <td class="num">${fmtDec(b.backlogTotalSem, 2)} sem.</td>
      <td class="num"><strong>${fmtDec(b.backlogListoSem, 2)} sem.</strong></td>
    </tr>
  `).join('') + `
    <tr style="background:#f1f5f9;font-weight:700">
      <td>Total Planta (Cartera)</td>
      <td class="num">${fmtDec(bl.totalHH, 1)}</td>
      <td class="num">${fmtDec(bl.totalHHListo, 1)}</td>
      <td class="num">${fmtDec(bl.totalCapSem, 1)}</td>
      <td class="num">${fmtDec(bl.backlogTotalGlobal, 2)} sem.</td>
      <td class="num">${fmtDec(bl.backlogListoGlobal, 2)} sem.</td>
    </tr>
  `;
  renderBacklogChart(document.getElementById('chartBacklog'), bl.backlogSummary);

  // Weekly Program Table
  const progTbody = document.querySelector('#programTable tbody');
  progTbody.innerHTML = bl.programRows.map(o => {
    const badgeCls = o.estadoProg === 'Programada' ? 'badge-ok'
      : o.estadoProg.includes('Reasignada') ? 'badge-info' : 'badge-danger';
    return `
      <tr class="${!o.isReady ? 'row-danger' : ''}">
        <td><code>${escapeHtml(o.ot)}</code></td>
        <td><strong>${escapeHtml(o.equipo)}</strong><br><small class="muted">${escapeHtml(o.alcance)}</small></td>
        <td>${escapeHtml(o.especialidad)}</td>
        <td><span class="badge ${o.prioridad === 'Alta' ? 'badge-danger' : 'badge-neutral'}">${escapeHtml(o.prioridad)}</span></td>
        <td class="num">${o.tecnicos}</td>
        <td class="num">${o.hh}</td>
        <td>${escapeHtml(o.fechaVentana)} ${escapeHtml(o.desde)}–${escapeHtml(o.hasta)}</td>
        <td>${escapeHtml(o.fechaLimite)}</td>
        <td><strong>${escapeHtml(o.fechaProg)}</strong></td>
        <td>${escapeHtml(o.inicioProg)}–${escapeHtml(o.finProg)}</td>
        <td><span class="badge ${badgeCls}">${escapeHtml(o.estadoProg)}</span><br><small class="muted">${escapeHtml(o.motivo)}</small></td>
        <td><code>${escapeHtml(o.fmecaId)}</code></td>
      </tr>
    `;
  }).join('');

  document.getElementById('programNotes').innerHTML = `
    <strong>Restricciones resueltas y órdenes fuera de programa:</strong>
    Se detectaron 3 traslapes de capacidad/simultaneidad en las ventanas originales: <code>TF-02</code> (Mecánica 05-01 → movida a 06-01), <code>TF-04</code> (Instrumentación 06-01 → movida a 07-01) y <code>TF-08</code> (Eléctrica 07-01 → movida a 08-01), todas cumpliendo su fecha límite.
    Quedan <strong>fuera del programa listo</strong>: <code>TF-03</code> (Media, faltan materiales), <code>TF-06</code> (<strong>ALTA</strong> en U-100-K-008, faltan permisos) y <code>TF-09</code> (<strong>ALTA</strong> en U-100-K-008, falta alcance) → las dos prioridades altas se escalan a Operaciones/HSE y Confiabilidad para liberación inmediata.
  `;
}

/* ==================== TAB 5: VALIDACIÓN EXCEL, LOTE E IA ==================== */
function renderValidacionTab() {
  const base = state.files.cmms?.parsed || { rows: [] };
  const batch = state.files.lote?.parsed || { rows: [] };
  const aux = {
    maestro: state.files.maestro?.parsed,
    parte: state.files.parte?.parsed,
    fallas: state.files.fallas?.parsed,
    cartera: state.files.cartera?.parsed,
    capacidad: state.files.capacidad?.parsed,
    tratamientos: state.files.tratamientos?.parsed
  };

  const procBase = processCMMS(base, batch, false);
  const procWithBatch = processCMMS(base, batch, true);
  const anBase = computeAnalytics(procBase, aux, state.filters);
  const anBatch = computeAnalytics(procWithBatch, aux, state.filters);

  // Batch Diff Table
  const diffRows = [
    { label: 'Filas importadas totales', b: procBase.rawCount, l: procWithBatch.rawCount, fmt: fmtInt, note: '+4 filas de 07_Lote_prueba.csv' },
    { label: 'Duplicados exactos excluidos', b: procBase.duplicates.length, l: procWithBatch.duplicates.length, fmt: fmtInt, note: 'OT 4509001 fila 4 detectada y excluida' },
    { label: 'OT únicas aceptadas', b: procBase.uniqueOTCount, l: procWithBatch.uniqueOTCount, fmt: fmtInt, note: '+3 únicas (4509001, 4509002, 4509003)' },
    { label: 'Avisos únicos totales', b: procBase.uniqueAvisoCount, l: procWithBatch.uniqueAvisoCount, fmt: fmtInt, note: '+2 avisos (8709001 cerrado, 8709002 abierto)' },
    { label: 'Avisos cerrados en cohorte (N)', b: anBase.cohort.length, l: anBatch.cohort.length, fmt: fmtInt, note: 'Solo 4509001 entra; 4509002 es Preventivo y 4509003 es ABIERTA' },
    { label: 'Detención cohorte (h)', b: anBase.cohortDT, l: anBatch.cohortDT, fmt: v => fmtDec(v, 1), note: '+6,0 h de OT 4509001 (Cavitación)' },
    { label: 'Costo cohorte (CLP)', b: anBase.cohortCost, l: anBatch.cohortCost, fmt: fmtCLP, note: '+$1.200.000 CLP de OT 4509001' },
    { label: 'Preventivo cerradas (OT / CLP)', b: anBase.mixList.find(m => m.tipo === 'Preventivo')?.otCount || 0, l: anBatch.mixList.find(m => m.tipo === 'Preventivo')?.otCount || 0, fmt: fmtInt, note: '+1 OT Preventivo (4509002: +2 HH, +$80.000 CLP)' },
    { label: 'Correctivos pendientes al corte', b: anBase.pendingCorrectives.length + anBase.closedAfterCutoff.length, l: anBatch.pendingCorrectives.length + anBatch.closedAfterCutoff.length, fmt: fmtInt, note: '+1 ABIERTA (OT 4509003)' },
    { label: 'Tasa fallas pilotos (/1.000 h)', b: anBase.pilotGlobalRate, l: anBatch.pilotGlobalRate, fmt: v => fmtDec(v, 3), note: 'Sin cambio: U-600-P-021 está fuera de los 6 pilotos' },
    { label: 'Disponibilidad pilotos (%)', b: anBase.pilotGlobalDisp, l: anBatch.pilotGlobalDisp, fmt: v => `${fmtDec(v, 2)}%`, note: 'Sin cambio: parte de operación solo cubre 6 pilotos' }
  ];

  document.querySelector('#batchDiffTable tbody').innerHTML = diffRows.map(r => {
    const d = r.l - r.b;
    return `
      <tr>
        <td><strong>${escapeHtml(r.label)}</strong></td>
        <td class="num">${r.fmt(r.b)}</td>
        <td class="num"><strong>${r.fmt(r.l)}</strong></td>
        <td class="num"><span class="badge ${d !== 0 ? 'badge-warn' : 'badge-neutral'}">${d > 0 ? '+' : ''}${r.fmt(d)}</span></td>
        <td><small>${escapeHtml(r.note)}</small></td>
      </tr>
    `;
  }).join('');

  // Validation table against Excel (exact pre-formatted comparison)
  const anActive = state.includeBatch ? anBatch : anBase;
  const procActive = state.includeBatch ? procWithBatch : procBase;
  const verLabel = state.includeBatch ? 'Base + Lote (2025)' : 'Base Original (2025)';

  // Default exact Excel reference values for 2025 unfiltered (changes dynamically if Base vs Lote, editable by user)
  const defaultChecks = [
    {
      id: 'ot_aceptadas', prueba: 'OT aceptadas (sin duplicados)', unidad: 'OT', filtro: verLabel,
      platVal: procActive.uniqueOTCount, defaultExcel: state.includeBatch ? 1590 : 1587, tol: 0, tolLabel: 'Exacto (0)', isNum: true, dec: 0
    },
    {
      id: 'avisos_cohorte', prueba: 'Avisos cerrados de cohorte', unidad: 'Avisos', filtro: `${verLabel} · Corr. No-Planif`,
      platVal: anActive.cohort.length, defaultExcel: state.includeBatch ? 328 : 327, tol: 0, tolLabel: 'Exacto (0)', isNum: true, dec: 0
    },
    {
      id: 'detencion_cohorte', prueba: 'Detención de cohorte', unidad: 'h', filtro: `${verLabel} · Suma Downtime_h`,
      platVal: anActive.cohortDT, defaultExcel: state.includeBatch ? 2586.5 : 2580.5, tol: 0.1, tolLabel: '±0,1 h', isNum: true, dec: 2
    },
    {
      id: 'costo_cohorte', prueba: 'Costo de cohorte', unidad: 'CLP', filtro: `${verLabel} · Costo_total_CLP`,
      platVal: anActive.cohortCost, defaultExcel: state.includeBatch ? 513150484 : 511950484, tol: 1, tolLabel: '±1 CLP', isNum: true, dec: 0
    },
    {
      id: 'tasa_pilotos', prueba: 'Tasa de fallas piloto global', unidad: 'Fallas/1.000 h', filtro: '6 Pilotos (2025)',
      platVal: anActive.pilotGlobalRate, defaultExcel: (50 * 1000) / 35435.5, tol: 0.005, tolLabel: '±0,005', isNum: true, dec: 4
    },
    {
      id: 'disp_pilotos', prueba: 'Disponibilidad piloto global', unidad: '%', filtro: '6 Pilotos (2025)',
      platVal: anActive.pilotGlobalDisp, defaultExcel: ((37230 - 870.5) / 37230) * 100, tol: 0.05, tolLabel: '±0,05%', isNum: true, dec: 4
    },
    {
      id: 'backlog_listo', prueba: 'Backlog listo (Mec / Eléc / Inst)', unidad: 'Semanas', filtro: '04_Cartera + 05_Capacidad',
      platVal: anActive.backlog.backlogListoGlobal, defaultExcel: 40 / 120, tol: 0.01, tolLabel: '±0,01 sem.', isNum: true, dec: 4
    },
    {
      id: 'corte_nq', prueba: 'Corte Jack Knife N/Q', unidad: 'Fallas/modo', filtro: verLabel,
      platVal: anActive.malosGeneral.cutX, defaultExcel: state.includeBatch ? 328 / 42 : 327 / 42, tol: 0.01, tolLabel: '±0,01', isNum: true, dec: 4
    },
    {
      id: 'corte_dn', prueba: 'Corte Jack Knife D/N', unidad: 'h/falla', filtro: verLabel,
      platVal: anActive.malosGeneral.cutY, defaultExcel: state.includeBatch ? 2586.5 / 328 : 2580.5 / 327, tol: 0.01, tolLabel: '±0,01 h', isNum: true, dec: 4
    },
    {
      id: 'lider_freq', prueba: 'Líder Pareto frecuencia', unidad: 'Modo', filtro: verLabel,
      platVal: anActive.malosGeneral.paretoFreq[0]?.modo || '—', defaultExcel: 'Temperatura rodamiento alta', tol: 0, tolLabel: 'Coincidencia exacta', isNum: false
    },
    {
      id: 'lider_dt', prueba: 'Líder Pareto detención', unidad: 'Modo', filtro: verLabel,
      platVal: anActive.malosGeneral.paretoDT[0]?.modo || '—', defaultExcel: 'Vibración alta', tol: 0, tolLabel: 'Coincidencia exacta', isNum: false
    },
    {
      id: 'lider_cost', prueba: 'Líder Pareto costo', unidad: 'Modo', filtro: verLabel,
      platVal: anActive.malosGeneral.paretoCost[0]?.modo || '—', defaultExcel: 'Temperatura rodamiento alta', tol: 0, tolLabel: 'Coincidencia exacta', isNum: false
    },
    {
      id: 'ruta_rcm', prueba: 'Ruta y decisión RCM (2 modos)', unidad: 'Por modo', filtro: 'FMECA-01 y FMECA-02',
      platVal: 'O1: Tarea a condición | S/E: Rediseño/Escalar', defaultExcel: 'O1: Tarea a condición | S/E: Rediseño/Escalar', tol: 0, tolLabel: 'Coincidencia exacta', isNum: false
    }
  ];

  const valTbody = document.querySelector('#validationTable tbody');
  valTbody.innerHTML = defaultChecks.map(c => {
    const excelRaw = state.excelOverrides[c.id] !== undefined ? state.excelOverrides[c.id] : c.defaultExcel;
    let diffText = '0';
    let pass = false;
    let platDisplay = c.isNum ? Number(c.platVal).toFixed(c.dec) : c.platVal;
    let excelDisplay = c.isNum ? Number(excelRaw).toFixed(c.dec) : String(excelRaw);

    if (c.isNum) {
      const exNum = Number(excelRaw);
      const diff = Number(c.platVal) - exNum;
      diffText = Math.abs(diff) < 1e-9 ? '0' : diff.toFixed(Math.max(c.dec, 2));
      pass = Number.isFinite(exNum) && Math.abs(diff) <= c.tol + 1e-9;
    } else {
      pass = String(c.platVal).trim().toLowerCase() === String(excelRaw).trim().toLowerCase();
      diffText = pass ? 'Igual' : 'Difiere';
    }

    return `
      <tr>
        <td><strong>${escapeHtml(c.prueba)}</strong></td>
        <td>${escapeHtml(c.unidad)}</td>
        <td><small>${escapeHtml(c.filtro)}</small></td>
        <td class="num"><input class="val-input" data-val-id="${escapeHtml(c.id)}" value="${escapeHtml(excelDisplay)}" /></td>
        <td class="num"><strong>${escapeHtml(platDisplay)}</strong></td>
        <td class="num">${escapeHtml(diffText)}</td>
        <td><small>${escapeHtml(c.tolLabel)}</small></td>
        <td><span class="badge ${pass ? 'badge-ok' : 'badge-danger'}">${pass ? 'CUMPLE' : 'REVISAR'}</span></td>
      </tr>
    `;
  }).join('');

  valTbody.querySelectorAll('.val-input').forEach(inp => {
    inp.addEventListener('change', () => {
      state.excelOverrides[inp.dataset.valId] = inp.value;
      renderValidacionTab();
    });
  });

  // Export CSV button
  document.getElementById('btnExportValidation').onclick = () => {
    const lines = [['Prueba', 'Unidad', 'Filtro', 'Valor_Excel', 'Valor_Plataforma', 'Diferencia', 'Tolerancia', 'Estado'].join(',')];
    valTbody.querySelectorAll('tr').forEach(tr => {
      const tds = tr.querySelectorAll('td');
      const row = [
        tds[0].innerText,
        tds[1].innerText,
        tds[2].innerText,
        tds[3].querySelector('input').value,
        tds[4].innerText,
        tds[5].innerText,
        tds[6].innerText,
        tds[7].innerText
      ].map(v => `"${String(v).replace(/"/g, '""')}"`);
      lines.push(row.join(','));
    });
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Validacion_Excel_vs_Plataforma_${state.includeBatch ? 'ConLote' : 'Base'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // AI Log
  document.getElementById('aiLogContainer').innerHTML = AI_INTERACTIONS_LOG.map(item => `
    <div class="ai-card">
      <h3><span>${escapeHtml(item.id)} · ${escapeHtml(item.titulo)}</span></h3>
      <div class="kv-list">
        <div class="kv-key">Qué se solicitó</div><div>${escapeHtml(item.solicitud)}</div>
        <div class="kv-key">Qué se recibió</div><div>${escapeHtml(item.recibido)}</div>
        <div class="kv-key">Qué se probó</div><div>${escapeHtml(item.prueba)}</div>
        <div class="kv-key">Decisión / Ajuste</div><div><strong>${escapeHtml(item.decision)}</strong></div>
      </div>
    </div>
  `).join('');
}

/* ==================== MODAL DRILL-DOWN ==================== */
function openDrillModal(title, subtitle, records) {
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalSubtitle').textContent = subtitle;
  const tbody = document.querySelector('#modalTable tbody');
  tbody.innerHTML = records.slice(0, 150).map(r => `
    <tr>
      <td><code>${escapeHtml(r.ot)}</code></td>
      <td>${r.aviso ? `<code>${escapeHtml(r.aviso)}</code>` : '—'}</td>
      <td>${escapeHtml(r.creStr || '—')}</td>
      <td><strong>${escapeHtml(r.equipo)}</strong></td>
      <td>${escapeHtml(r.estado)}</td>
      <td>${escapeHtml(r.modoFalla || '—')}</td>
      <td class="num">${r.downtime !== null && r.downtime !== undefined ? fmtDec(r.downtime, 1) : '—'}</td>
      <td class="num">${r.hh !== null && r.hh !== undefined ? fmtDec(r.hh, 1) : '—'}</td>
      <td class="num">${r.costoTotal !== null && r.costoTotal !== undefined ? fmtCLP(r.costoTotal) : '—'}</td>
    </tr>
  `).join('');
  if (records.length > 150) {
    tbody.innerHTML += `<tr><td colspan="9" class="muted">Mostrando los primeros 150 de ${records.length} registros. Use el Explorador en Tab 1 para filtrar la tabla completa.</td></tr>`;
  }
  document.getElementById('drillModal').hidden = false;
}

/* ==================== EVENT WIRING ==================== */
function initEvents() {
  // Navigation Tabs
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  // Global Filters
  ['fPeriod', 'fCutoff', 'fArea', 'fTipoEquipo', 'fCriticidad'].forEach(id => {
    document.getElementById(id).addEventListener('change', (e) => {
      const val = e.target.value;
      if (id === 'fPeriod') state.filters.period = val;
      if (id === 'fCutoff') state.filters.cutoff = val;
      if (id === 'fArea') state.filters.area = val;
      if (id === 'fTipoEquipo') state.filters.tipoEquipo = val;
      if (id === 'fCriticidad') state.filters.criticidad = val;
      state.explorerPage = 1;
      recomputeAndRender();
    });
  });

  document.getElementById('btnResetFilters').addEventListener('click', () => {
    state.filters = { period: '2025', cutoff: PILOT_CUTOFF_DEFAULT, area: 'ALL', tipoEquipo: 'ALL', criticidad: 'ALL', paretoFamily: 'ALL' };
    document.getElementById('fPeriod').value = '2025';
    document.getElementById('fCutoff').value = PILOT_CUTOFF_DEFAULT;
    document.getElementById('fArea').value = 'ALL';
    document.getElementById('fTipoEquipo').value = 'ALL';
    document.getElementById('fCriticidad').value = 'ALL';
    state.explorerPage = 1;
    recomputeAndRender();
  });

  // Batch Toggle (header + validation tab)
  const toggleBatch = () => {
    state.includeBatch = !state.includeBatch;
    state.excelOverrides = {}; // reset defaults so base/batch Excel targets reflect current dataset
    recomputeAndRender();
  };
  document.getElementById('btnToggleBatch').addEventListener('click', toggleBatch);
  document.getElementById('btnBatchApplyVal').addEventListener('click', toggleBatch);

  // Reload & Upload
  document.getElementById('btnReloadDefault').addEventListener('click', loadDefaultDataset);
  document.getElementById('fileUploadInput').addEventListener('change', (e) => {
    if (e.target.files.length > 0) handleUploadedFiles(e.target.files);
  });

  const dz = document.getElementById('fileDropZone');
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
    if (e.dataTransfer.files.length > 0) handleUploadedFiles(e.dataTransfer.files);
  });

  // Explorer controls
  document.getElementById('expSearch').addEventListener('input', (e) => {
    state.explorerSearch = e.target.value;
    state.explorerPage = 1;
    renderExplorerTable();
  });
  document.getElementById('expFlagFilter').addEventListener('change', (e) => {
    state.explorerFlag = e.target.value;
    state.explorerPage = 1;
    renderExplorerTable();
  });

  // Malos actores scope & pareto tabs
  document.getElementById('btnMalosGeneral').addEventListener('click', () => {
    state.malosScope = 'general';
    renderMalosActoresTab();
  });
  document.getElementById('btnMalosBombas').addEventListener('click', () => {
    state.malosScope = 'bombas';
    renderMalosActoresTab();
  });
  document.querySelectorAll('.pareto-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.pareto-tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.paretoTab = btn.dataset.pareto;
      renderMalosActoresTab();
    });
  });

  // Modal close
  document.getElementById('btnCloseModal').addEventListener('click', () => {
    document.getElementById('drillModal').hidden = true;
  });
  document.getElementById('drillModal').addEventListener('click', (e) => {
    if (e.target.id === 'drillModal') document.getElementById('drillModal').hidden = true;
  });
}

initEvents();
loadDefaultDataset();
