/**
 * engine.js
 * Core CMMS analytics, quality control, Pareto, Jack Knife, Criticality Matrix,
 * Pilot KPIs, RCM II traceability, Weekly Scheduler, Treatment Economics, and
 * Excel Validation engine.
 */

import { cleanText, parseDateTime, parseNum, normalizeYesNo } from './csvParser.js';

export const PILOT_CUTOFF_DEFAULT = '2025-12-31';

/**
 * Processes raw CMMS rows (and optional test batch rows) into normalized records
 * with full data-quality & exclusion flags.
 */
export function processCMMS(baseParsed, batchParsed = null, includeBatch = false) {
  const combined = [];
  if (baseParsed && baseParsed.rows) {
    baseParsed.rows.forEach((r, idx) => {
      combined.push({ raw: r, source: '00_Descarga_CMMS.csv', sourceRow: idx + 2 });
    });
  }
  if (includeBatch && batchParsed && batchParsed.rows) {
    batchParsed.rows.forEach((r, idx) => {
      combined.push({ raw: r, source: '07_Lote_prueba.csv', sourceRow: idx + 2 });
    });
  }

  const seenFingerprints = new Set();
  const seenOTs = new Set();
  const seenAvisos = new Set();

  const records = [];
  const duplicates = [];

  for (const item of combined) {
    const r = item.raw;
    const ot = cleanText(r.OT);
    const aviso = cleanText(r.Aviso);
    const creStr = cleanText(r['Fecha_creación']);
    const iniStr = cleanText(r.Fecha_inicio);
    const finStr = cleanText(r.Fecha_fin);
    const equipo = cleanText(r.Equipo);
    const unidad = cleanText(r.Unidad);
    const area = cleanText(r['Área']);
    const tipoEquipo = cleanText(r.Tipo_equipo);
    const criticidad = cleanText(r.Criticidad);
    const puesto = cleanText(r.Puesto_trabajo);
    const tipoMant = cleanText(r.Tipo_mantenimiento);
    const planificado = cleanText(r.Planificado);
    const prioridad = cleanText(r.Prioridad);
    const modoFalla = cleanText(r.Modo_falla);
    const causa = cleanText(r.Causa);
    const sintoma = cleanText(r.Síntoma);
    const descripcion = cleanText(r['Descripción']);
    const estado = cleanText(r.Estado).toUpperCase();

    const downtime = parseNum(r.Downtime_h);
    const hh = parseNum(r.Horas_mano_obra);
    const costoRep = parseNum(r.Costo_repuestos_CLP);
    const costoExt = parseNum(r.Costo_externo_CLP);
    const costoTotal = parseNum(r.Costo_total_CLP);
    const duracionOT = parseNum(r['Duración_OT_h']);

    const cre = parseDateTime(creStr);
    const ini = parseDateTime(iniStr);
    const fin = parseDateTime(finStr);

    const fingerprint = [
      ot, aviso, creStr, iniStr, finStr, equipo, unidad, area, tipoEquipo,
      criticidad, puesto, tipoMant, planificado, prioridad, modoFalla, causa,
      sintoma, descripcion, estado,
      cleanText(r.Downtime_h), cleanText(r.Horas_mano_obra),
      cleanText(r.Costo_repuestos_CLP), cleanText(r.Costo_externo_CLP),
      cleanText(r.Costo_total_CLP), cleanText(r['Duración_OT_h'])
    ].join('|');

    const isExactDuplicate = seenFingerprints.has(fingerprint);
    if (!isExactDuplicate) {
      seenFingerprints.add(fingerprint);
    }

    const isChronoInvalid =
      (ini.date && fin.date && fin.date.getTime() < ini.date.getTime()) ||
      (duracionOT !== null && duracionOT < 0);

    const isDowntimeGtDuration =
      downtime !== null && duracionOT !== null && duracionOT >= 0 && downtime > duracionOT;

    const isCorrectiveMissingAvisoOrModo =
      tipoMant === 'Correctivo' && (!aviso || !modoFalla);

    const isDuplicateOT = !isExactDuplicate && ot !== '' && seenOTs.has(ot);
    if (!isExactDuplicate && ot !== '') seenOTs.add(ot);

    const isDuplicateAviso = !isExactDuplicate && aviso !== '' && seenAvisos.has(aviso);
    if (!isExactDuplicate && aviso !== '') seenAvisos.add(aviso);

    const flags = [];
    if (isExactDuplicate) flags.push('Duplicado exacto (excluido)');
    if (isChronoInvalid) flags.push('Fin < Inicio / Duración < 0');
    if (isDowntimeGtDuration) flags.push('Detención > Duración OT');
    if (estado !== 'CERRADA') flags.push(`Estado ${estado || 'SIN ESTADO'}`);
    if (isCorrectiveMissingAvisoOrModo) flags.push('Correctivo sin aviso o modo');

    const rec = {
      id: `${item.source}#${item.sourceRow}`,
      source: item.source,
      sourceRow: item.sourceRow,
      ot,
      aviso,
      creStr,
      iniStr,
      finStr,
      cre,
      ini,
      fin,
      equipo,
      unidad,
      area,
      tipoEquipo,
      criticidad,
      puesto,
      tipoMant,
      planificado,
      prioridad,
      modoFalla,
      causa,
      sintoma,
      descripcion,
      estado,
      downtime,
      hh,
      costoRep,
      costoExt,
      costoTotal,
      duracionOT,
      isExactDuplicate,
      isDuplicateOT,
      isDuplicateAviso,
      isChronoInvalid,
      isDowntimeGtDuration,
      isCorrectiveMissingAvisoOrModo,
      flags
    };

    records.push(rec);
    if (isExactDuplicate) duplicates.push(rec);
  }

  const deduped = records.filter(r => !r.isExactDuplicate);

  return {
    allRecords: records,
    deduped,
    duplicates,
    rawCount: records.length,
    acceptedCount: deduped.length,
    uniqueOTCount: seenOTs.size,
    uniqueAvisoCount: seenAvisos.size
  };
}

/**
 * Evaluates full analytics state given processed CMMS, auxiliary CSVs, and active UI filters.
 */
export function computeAnalytics(processed, aux, filters) {
  const period = filters.period || '2025';
  const cutoffStr = filters.cutoff || PILOT_CUTOFF_DEFAULT;
  const cutoffDate = new Date(`${cutoffStr}T23:59:59`);
  const areaFilter = filters.area || 'ALL';
  const tipoFilter = filters.tipoEquipo || 'ALL';
  const critFilter = filters.criticidad || 'ALL';
  const paretoFamily = filters.paretoFamily || 'ALL';

  const matchesDim = (r) => {
    if (areaFilter !== 'ALL' && r.area !== areaFilter) return false;
    if (tipoFilter !== 'ALL' && r.tipoEquipo !== tipoFilter) return false;
    if (critFilter !== 'ALL' && r.criticidad !== critFilter) return false;
    return true;
  };

  const matchesPeriodCre = (r) => {
    if (!r.cre.date) return false;
    if (period === 'ALL') return true;
    return String(r.cre.year) === String(period);
  };

  // Deduplicated records matching dimensional filters
  const dimRecords = processed.deduped.filter(matchesDim);
  const rawDimCount = processed.allRecords.filter(matchesDim).length;

  // Cohort: Correctivo, Planificado = No, Estado = CERRADA, valid Aviso & Modo, created in period, closed <= cutoff
  const seenCohortAvisos = new Set();
  const cohort = [];
  const pendingCorrectives = [];
  const closedAfterCutoff = [];

  for (const r of dimRecords) {
    if (!matchesPeriodCre(r)) continue;
    if (r.tipoMant === 'Correctivo' && r.planificado === 'No') {
      if (r.estado !== 'CERRADA') {
        pendingCorrectives.push(r);
        continue;
      }
      if (period !== 'ALL' && r.fin.date && r.fin.date.getTime() > cutoffDate.getTime()) {
        closedAfterCutoff.push(r);
        continue;
      }
      if (!r.aviso || !r.modoFalla) continue;
      if (seenCohortAvisos.has(r.aviso)) continue;
      seenCohortAvisos.add(r.aviso);
      cohort.push(r);
    }
  }

  // Totals for cohort
  const cohortDT = cohort.reduce((acc, r) => acc + (r.downtime || 0), 0);
  const cohortHH = cohort.reduce((acc, r) => acc + (r.hh || 0), 0);
  const cohortCost = cohort.reduce((acc, r) => acc + (r.costoTotal || 0), 0);
  const cohortMeanDT = cohort.length > 0 ? cohortDT / cohort.length : 0;
  const cohortMeanCost = cohort.length > 0 ? cohortCost / cohort.length : 0;
  const cohortDtGtDurCount = cohort.filter(r => r.isDowntimeGtDuration).length;

  // All closed OTs in period & <= cutoff (for Mezcla y Costo by Tipo_mantenimiento)
  const closedPeriodAllTypes = dimRecords.filter(r => {
    if (!matchesPeriodCre(r)) return false;
    if (r.estado !== 'CERRADA') return false;
    if (period !== 'ALL' && r.fin.date && r.fin.date.getTime() > cutoffDate.getTime()) return false;
    return true;
  });

  const mixMap = new Map();
  for (const tipo of ['Correctivo', 'Preventivo', 'Predictivo']) {
    mixMap.set(tipo, {
      tipo,
      otCount: 0,
      chronoValidCount: 0,
      chronoInvalidCount: 0,
      dtGtDurCount: 0,
      downtime: 0,
      hh: 0,
      costo: 0,
      records: []
    });
  }
  for (const r of closedPeriodAllTypes) {
    const key = r.tipoMant || 'Otro';
    if (!mixMap.has(key)) {
      mixMap.set(key, {
        tipo: key, otCount: 0, chronoValidCount: 0, chronoInvalidCount: 0,
        dtGtDurCount: 0, downtime: 0, hh: 0, costo: 0, records: []
      });
    }
    const g = mixMap.get(key);
    g.otCount += 1;
    if (r.isChronoInvalid) g.chronoInvalidCount += 1;
    else g.chronoValidCount += 1;
    if (r.isDowntimeGtDuration) g.dtGtDurCount += 1;
    g.downtime += (r.downtime || 0);
    g.hh += (r.hh || 0);
    g.costo += (r.costoTotal || 0);
    g.records.push(r);
  }
  const mixList = Array.from(mixMap.values()).filter(m => m.otCount > 0);
  const totalMixOT = mixList.reduce((a, m) => a + m.otCount, 0);
  const totalMixHH = mixList.reduce((a, m) => a + m.hh, 0);
  const totalMixCost = mixList.reduce((a, m) => a + m.costo, 0);
  const totalMixDT = mixList.reduce((a, m) => a + m.downtime, 0);

  mixList.forEach(m => {
    m.pctOT = totalMixOT > 0 ? (m.otCount / totalMixOT) * 100 : 0;
    m.pctHH = totalMixHH > 0 ? (m.hh / totalMixHH) * 100 : 0;
    m.pctCost = totalMixCost > 0 ? (m.costo / totalMixCost) * 100 : 0;
  });

  // Control de datos table (global & cohort reconciliation)
  const scopedAll = processed.allRecords.filter(matchesDim);
  const scopedDedup = dimRecords;
  const scopedUniqueOTs = new Set(scopedDedup.map(r => r.ot).filter(Boolean));
  const scopedUniqueAvisos = new Set(scopedDedup.map(r => r.aviso).filter(Boolean));
  const origUniqueOTs = new Set(scopedAll.map(r => r.ot).filter(Boolean));
  const origUniqueAvisos = new Set(scopedAll.map(r => r.aviso).filter(Boolean));

  const controlRows = [
    {
      label: 'Filas importadas / aceptadas',
      original: scopedAll.length,
      tratado: scopedDedup.length,
      fuente: 'Descarga CMMS (+ Lote si activo)',
      regla: 'Se conservan identificadores como texto (sin apóstrofo inicial) y se excluyen duplicados exactos.',
      diff: scopedDedup.length - scopedAll.length
    },
    {
      label: 'OT únicas',
      original: origUniqueOTs.size,
      tratado: scopedUniqueOTs.size,
      fuente: 'Columna OT (texto)',
      regla: 'Conteo de identificadores únicos de orden de trabajo.',
      diff: scopedUniqueOTs.size - origUniqueOTs.size
    },
    {
      label: 'Avisos únicos',
      original: origUniqueAvisos.size,
      tratado: scopedUniqueAvisos.size,
      fuente: 'Columna Aviso (texto)',
      regla: 'Conteo de avisos de avería no vacíos.',
      diff: scopedUniqueAvisos.size - origUniqueAvisos.size
    },
    {
      label: 'Duplicados exactos',
      original: scopedAll.filter(r => r.isExactDuplicate).length,
      tratado: 0,
      fuente: 'Las 25 columnas normalizadas',
      regla: 'Se retiene la primera ocurrencia y se excluyen copias idénticas para evitar doble conteo.',
      diff: -scopedAll.filter(r => r.isExactDuplicate).length
    },
    {
      label: 'Estado ABIERTA (total base)',
      original: scopedAll.filter(r => r.estado === 'ABIERTA').length,
      tratado: scopedDedup.filter(r => r.estado === 'ABIERTA').length,
      fuente: 'Columna Estado',
      regla: 'Excluidas de cohorte cerrada; visibles en pendientes.',
      diff: 0
    },
    {
      label: 'Estado EN EJECUCIÓN (total base)',
      original: scopedAll.filter(r => r.estado === 'EN EJECUCIÓN').length,
      tratado: scopedDedup.filter(r => r.estado === 'EN EJECUCIÓN').length,
      fuente: 'Columna Estado',
      regla: 'Excluidas de cohorte cerrada; visibles en pendientes.',
      diff: 0
    },
    {
      label: 'Fin anterior al inicio (Duración < 0)',
      original: scopedAll.filter(r => r.isChronoInvalid).length,
      tratado: cohort.filter(r => r.isChronoInvalid).length,
      fuente: 'Fecha_fin < Fecha_inicio',
      regla: 'Presente solo en Preventivo/Predictivo; en cohorte correctiva cerrada es 0. Se declara exclusión al analizar duración OT.',
      diff: cohort.filter(r => r.isChronoInvalid).length - scopedAll.filter(r => r.isChronoInvalid).length
    },
    {
      label: 'Detención > Duración OT',
      original: scopedAll.filter(r => r.isDowntimeGtDuration).length,
      tratado: cohortDtGtDurCount,
      fuente: 'Downtime_h > Duración_OT_h',
      regla: 'Se marca la alerta de calidad y se mantiene la detención registrada en la cohorte principal (regla del enunciado).',
      diff: cohortDtGtDurCount - scopedAll.filter(r => r.isDowntimeGtDuration).length
    },
    {
      label: 'Correctivos sin aviso o modo',
      original: scopedAll.filter(r => r.isCorrectiveMissingAvisoOrModo).length,
      tratado: cohort.filter(r => r.isCorrectiveMissingAvisoOrModo).length,
      fuente: 'Tipo=Correctivo y Aviso/Modo vacío',
      regla: 'Requerido aviso y modo válidos para Pareto y Jack Knife.',
      diff: 0
    },
    {
      label: 'Correctivos sin cierre al corte (pendientes)',
      original: pendingCorrectives.length + closedAfterCutoff.length,
      tratado: pendingCorrectives.length + closedAfterCutoff.length,
      fuente: `Creados ${period} no cerrados al ${cutoffStr}`,
      regla: `${pendingCorrectives.length} ABIERTA/EN EJECUCIÓN + ${closedAfterCutoff.length} cerradas post-corte; reportadas por separado.`,
      diff: 0
    },
    {
      label: 'Avisos cerrados en cohorte principal',
      original: cohort.length,
      tratado: cohort.length,
      fuente: `Correctivo No-Planif CERRADA (${period}, <= ${cutoffStr})`,
      regla: 'Población validada para Pareto, Jack Knife y costo/detención por falla.',
      diff: 0
    },
    {
      label: 'Detención de cohorte (h)',
      original: Number(cohortDT.toFixed(2)),
      tratado: Number(cohortDT.toFixed(2)),
      fuente: 'Suma Downtime_h en cohorte',
      regla: `Promedio ${cohortMeanDT.toFixed(2)} h/aviso.`,
      diff: 0
    },
    {
      label: 'Costo de cohorte (CLP)',
      original: Math.round(cohortCost),
      tratado: Math.round(cohortCost),
      fuente: 'Suma Costo_total_CLP en cohorte',
      regla: `Promedio ${Math.round(cohortMeanCost).toLocaleString('es-CL')} CLP/aviso.`,
      diff: 0
    }
  ];

  // Monthly Trend (by Fecha_creacion)
  const monthlyMap = new Map();
  for (const r of cohort) {
    const mk = r.cre.monthKey;
    if (!monthlyMap.has(mk)) {
      monthlyMap.set(mk, { month: mk, avisos: 0, downtime: 0, hh: 0, costo: 0, records: [] });
    }
    const m = monthlyMap.get(mk);
    m.avisos += 1;
    m.downtime += (r.downtime || 0);
    m.hh += (r.hh || 0);
    m.costo += (r.costoTotal || 0);
    m.records.push(r);
  }
  const monthlyTrend = Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month));
  monthlyTrend.forEach(m => {
    m.meanDT = m.avisos > 0 ? m.downtime / m.avisos : 0;
  });

  // Pareto & Jack Knife computation helper
  const computeMalosActores = (subsetRecords) => {
    const modeMap = new Map();
    for (const r of subsetRecords) {
      const modo = r.modoFalla || 'Sin especificar';
      if (!modeMap.has(modo)) {
        modeMap.set(modo, {
          modo,
          n: 0,
          downtime: 0,
          costo: 0,
          hh: 0,
          equipos: new Map(),
          areas: new Set(),
          familias: new Set(),
          records: []
        });
      }
      const g = modeMap.get(modo);
      g.n += 1;
      g.downtime += (r.downtime || 0);
      g.costo += (r.costoTotal || 0);
      g.hh += (r.hh || 0);
      g.areas.add(r.area);
      g.familias.add(r.tipoEquipo);
      g.equipos.set(r.equipo, (g.equipos.get(r.equipo) || 0) + 1);
      g.records.push(r);
    }

    const modes = Array.from(modeMap.values()).map(m => ({
      ...m,
      meanDT: m.n > 0 ? m.downtime / m.n : 0,
      topEquipo: Array.from(m.equipos.entries()).sort((a, b) => b[1] - a[1])[0] || ['-', 0]
    }));

    const N = subsetRecords.length;
    const Q = modes.length;
    const D = modes.reduce((a, m) => a + m.downtime, 0);
    const C = modes.reduce((a, m) => a + m.costo, 0);
    const cutX = Q > 0 ? N / Q : 0;
    const cutY = N > 0 ? D / N : 0;

    // Classify Jack Knife quadrants (>= belongs to high group)
    modes.forEach(m => {
      if (m.downtime <= 0) {
        m.quadrant = 'Cero detención (fuera de escala log)';
      } else if (m.n >= cutX && m.meanDT >= cutY) {
        m.quadrant = 'Agudo y Crónico';
      } else if (m.n >= cutX && m.meanDT < cutY) {
        m.quadrant = 'Crónico';
      } else if (m.n < cutX && m.meanDT >= cutY) {
        m.quadrant = 'Agudo';
      } else {
        m.quadrant = 'Bajo ambos cortes';
      }
    });

    const buildPareto = (keyFn, totalVal) => {
      const sorted = [...modes].sort((a, b) => keyFn(b) - keyFn(a) || b.n - a.n || a.modo.localeCompare(b.modo));
      let cum = 0;
      return sorted.map((m, idx) => {
        const val = keyFn(m);
        cum += val;
        const pct = totalVal > 0 ? (val / totalVal) * 100 : 0;
        const cumPct = totalVal > 0 ? (cum / totalVal) * 100 : 0;
        return {
          rank: idx + 1,
          modo: m.modo,
          value: val,
          pct,
          cumPct,
          n: m.n,
          downtime: m.downtime,
          meanDT: m.meanDT,
          costo: m.costo,
          quadrant: m.quadrant,
          topEquipo: m.topEquipo,
          records: m.records
        };
      });
    };

    const paretoFreq = buildPareto(m => m.n, N);
    const paretoDT = buildPareto(m => m.downtime, D);
    const paretoCost = buildPareto(m => m.costo, C);

    // Map ranks for shift analysis
    const rankFreq = new Map(paretoFreq.map(p => [p.modo, p.rank]));
    const rankDT = new Map(paretoDT.map(p => [p.modo, p.rank]));
    const rankCost = new Map(paretoCost.map(p => [p.modo, p.rank]));

    const rankShifts = modes.map(m => ({
      modo: m.modo,
      rFreq: rankFreq.get(m.modo),
      rDT: rankDT.get(m.modo),
      rCost: rankCost.get(m.modo),
      maxJump: Math.max(
        Math.abs(rankFreq.get(m.modo) - rankDT.get(m.modo)),
        Math.abs(rankFreq.get(m.modo) - rankCost.get(m.modo))
      )
    })).sort((a, b) => b.maxJump - a.maxJump);

    // Equipment concentration
    const eqModeMap = new Map();
    for (const r of subsetRecords) {
      const k = `${r.equipo}||${r.modoFalla}`;
      if (!eqModeMap.has(k)) {
        eqModeMap.set(k, { equipo: r.equipo, modo: r.modoFalla, area: r.area, tipoEquipo: r.tipoEquipo, n: 0, dt: 0, cost: 0 });
      }
      const x = eqModeMap.get(k);
      x.n += 1;
      x.dt += (r.downtime || 0);
      x.cost += (r.costoTotal || 0);
    }
    const topEquipModes = Array.from(eqModeMap.values()).sort((a, b) => b.n - a.n || b.dt - a.dt);

    return {
      N, Q, D, C, cutX, cutY,
      modes,
      zeroDtModes: modes.filter(m => m.downtime <= 0),
      paretoFreq,
      paretoDT,
      paretoCost,
      rankShifts,
      topEquipModes
    };
  };

  const malosGeneral = computeMalosActores(cohort);
  const cohortForMalos = paretoFamily === 'ALL'
    ? cohort
    : cohort.filter(r => r.tipoEquipo === paretoFamily);
  const malosView = paretoFamily === 'ALL' ? malosGeneral : computeMalosActores(cohortForMalos);
  const malosBombas = computeMalosActores(cohort.filter(r => r.tipoEquipo === 'Bomba centrífuga'));

  // Pilot Assets & Criticality Matrix (01, 02, 03)
  const maestroRows = (aux.maestro?.rows || []);
  const parteRows = (aux.parte?.rows || []);
  const fallasRows = (aux.fallas?.rows || []);

  const pilotMetrics = maestroRows.map(m => {
    const eq = m.Equipo;
    const parteEq = parteRows.filter(p => {
      if (p.Equipo !== eq) return false;
      if (period !== 'ALL' && !p.Mes.startsWith(String(period))) return false;
      return true;
    });
    const tReq = parteEq.reduce((a, p) => a + (parseNum(p.Horas_requeridas) || 0), 0);
    const tMar = parteEq.reduce((a, p) => a + (parseNum(p.Horas_marcha) || 0), 0);
    const tInd = parteEq.reduce((a, p) => a + (parseNum(p.Horas_indisponibles_en_ventana) || 0), 0);

    const fallasEq = fallasRows.filter(f => {
      if (f.Equipo !== eq) return false;
      const dt = parseDateTime(f.Fecha_hora_ocurrencia);
      if (period !== 'ALL' && dt.year !== Number(period)) return false;
      return true;
    });

    const nConf = fallasEq.length;
    const nCerradas = fallasEq.filter(f => f.Estado_al_corte === 'Cerrado').length;
    const nSinCierre = fallasEq.filter(f => f.Estado_al_corte !== 'Cerrado').length;
    const ratePer1000 = tMar > 0 ? (1000 * nConf) / tMar : 0;
    const mtbf = nConf > 0 ? tMar / nConf : null;
    const disp = tReq > 0 ? ((tReq - tInd) / tReq) * 100 : 0;

    // Criticality matrix for Modo_escenario
    const modoEsc = m.Modo_escenario;
    const nModoConf = fallasEq.filter(f => f.Modo_falla === modoEsc).length;
    const freqScore = nModoConf === 0 ? 1 : nModoConf === 1 ? 2 : nModoConf === 2 ? 3 : nModoConf <= 4 ? 4 : 5;
    const seg = parseNum(m.Seguridad_1_a_5) || 1;
    const amb = parseNum(m.Ambiente_1_a_5) || 1;
    const prod = parseNum(m['Producción_1_a_5']) || 1;
    const sevMax = Math.max(seg, amb, prod);
    const riskScore = freqScore * sevMax;
    const riskClass = riskScore <= 4 ? 'Bajo' : riskScore <= 9 ? 'Medio' : riskScore <= 15 ? 'Alto' : 'Crítico';
    const escalated = seg >= 5 || amb >= 5;

    // Also count closed CMMS occurrences for contrast
    const cmmsClosedCount = cohort.filter(r => r.equipo === eq).length;

    return {
      equipo: eq,
      unidad: m.Unidad,
      area: m['Área'],
      tipoEquipo: m.Tipo_equipo,
      criticidadABC: m.Criticidad,
      funcion: m['Función'],
      estandar: m['Estándar'],
      redundancia: m.Redundancia,
      modoEscenario: modoEsc,
      consecuenciaSimulada: m.Consecuencia_simulada,
      tReq,
      tMar,
      tInd,
      nConf,
      nCerradas,
      nSinCierre,
      cmmsClosedCount,
      ratePer1000,
      mtbf,
      disp,
      nModoConf,
      freqScore,
      seg,
      amb,
      prod,
      sevMax,
      riskScore,
      riskClass,
      escalated,
      fallasRecords: fallasEq
    };
  });

  // Filtered view of pilots (respects area/tipoEquipo/criticidad if selected)
  const pilotMetricsFiltered = pilotMetrics.filter(p => {
    if (areaFilter !== 'ALL' && p.area !== areaFilter) return false;
    if (tipoFilter !== 'ALL' && p.tipoEquipo !== tipoFilter) return false;
    if (critFilter !== 'ALL' && p.criticidadABC !== critFilter) return false;
    return true;
  });

  // Aggregate pilot KPIs (over filtered pilots, or all 6 if none match? use filtered)
  const pilotSumReq = pilotMetricsFiltered.reduce((a, p) => a + p.tReq, 0);
  const pilotSumMar = pilotMetricsFiltered.reduce((a, p) => a + p.tMar, 0);
  const pilotSumInd = pilotMetricsFiltered.reduce((a, p) => a + p.tInd, 0);
  const pilotSumConf = pilotMetricsFiltered.reduce((a, p) => a + p.nConf, 0);
  const pilotGlobalRate = pilotSumMar > 0 ? (1000 * pilotSumConf) / pilotSumMar : 0;
  const pilotGlobalDisp = pilotSumReq > 0 ? ((pilotSumReq - pilotSumInd) / pilotSumReq) * 100 : 0;

  // Weekly Program & Backlog (04, 05)
  const carteraRows = aux.cartera?.rows || [];
  const capRows = aux.capacidad?.rows || [];
  const backlogResult = computeBacklogAndSchedule(carteraRows, capRows);

  // Treatment Economics (06_Tratamientos) using annual closed cohort (C0, H0)
  // Uses full 2025 (or active period) closed cohort regardless of area filter, or matches processed.deduped
  const annualCohort = processed.deduped.filter(r =>
    r.tipoMant === 'Correctivo' &&
    r.planificado === 'No' &&
    r.estado === 'CERRADA' &&
    r.aviso !== '' &&
    r.cre.year === (period === 'ALL' ? 2025 : Number(period)) &&
    (!r.fin.date || r.fin.date.getTime() <= cutoffDate.getTime())
  );

  const tratRows = aux.tratamientos?.rows || [];
  const tratamientos = tratRows.map(t => {
    const eq = t.Equipo;
    const modo = t.Modo_escenario;
    const matching = annualCohort.filter(r => r.equipo === eq && r.modoFalla === modo);
    const C0 = matching.reduce((a, r) => a + (r.costoTotal || 0), 0);
    const H0 = matching.reduce((a, r) => a + (r.downtime || 0), 0);
    const rf = parseNum(t.Reduccion_frecuencia_fraccion) || 0;
    const rd = parseNum(t.Reduccion_detencion_media_fraccion) || 0;
    const s = parseNum(t.Fraccion_detencion_con_perdida_productiva) || 0;
    const m = parseNum(t.Margen_perdido_CLP_por_h) || 0;
    const cTrat = parseNum(t.Costo_anual_tratamiento_CLP) || 0;

    const H1 = H0 * (1 - rf) * (1 - rd);
    const L0 = C0 + s * H0 * m;
    const L1 = C0 * (1 - rf) + s * H1 * m;
    const bNeto = L0 - L1 - cTrat;

    const pilotInfo = pilotMetrics.find(p => p.equipo === eq);

    return {
      equipo: eq,
      modo,
      accion: t.Accion_evaluable,
      nCohorte: matching.length,
      C0,
      H0,
      rf,
      rd,
      s,
      m,
      cTrat,
      H1,
      L0,
      L1,
      bNeto,
      riskScore: pilotInfo ? pilotInfo.riskScore : null,
      riskClass: pilotInfo ? pilotInfo.riskClass : '-',
      escalated: pilotInfo ? pilotInfo.escalated : false
    };
  });

  return {
    period,
    cutoffStr,
    filters,
    rawDimCount,
    dimRecords,
    cohort,
    pendingCorrectives,
    closedAfterCutoff,
    cohortDT,
    cohortHH,
    cohortCost,
    cohortMeanDT,
    cohortMeanCost,
    cohortDtGtDurCount,
    mixList,
    totalMixOT,
    totalMixHH,
    totalMixCost,
    totalMixDT,
    controlRows,
    monthlyTrend,
    malosGeneral,
    malosView,
    malosBombas,
    pilotMetrics,
    pilotMetricsFiltered,
    pilotGlobalRate,
    pilotGlobalDisp,
    pilotSumConf,
    pilotSumMar,
    pilotSumReq,
    pilotSumInd,
    backlog: backlogResult,
    tratamientos
  };
}

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}
function fromMinutes(mins) {
  const h = String(Math.floor(mins / 60)).padStart(2, '0');
  const m = String(mins % 60).padStart(2, '0');
  return `${h}:${m}`;
}

export function computeBacklogAndSchedule(carteraRows, capRows) {
  const specialties = ['Mecánica', 'Eléctrica', 'Instrumentación'];

  const capByDateSpec = new Map();
  const weeklyCapBySpec = new Map();
  for (const s of specialties) weeklyCapBySpec.set(s, 0);

  for (const c of capRows) {
    const fecha = c.Fecha;
    const esp = c.Especialidad;
    const maxTech = parseNum(c.Max_tecnicos_simultaneos) || 1;
    const capHH = parseNum(c.Capacidad_neta_HH) || 0;
    const desde = toMinutes(c.Turno_desde || '08:00');
    const hasta = toMinutes(c.Turno_hasta || '16:00');
    capByDateSpec.set(`${fecha}||${esp}`, { fecha, esp, maxTech, capHH, desde, hasta });
    weeklyCapBySpec.set(esp, (weeklyCapBySpec.get(esp) || 0) + capHH);
  }

  const orders = carteraRows.map(o => {
    const matReady = normalizeYesNo(o.Materiales_listos) === true;
    const perReady = normalizeYesNo(o.Permisos_listos) === true;
    const alcReady = normalizeYesNo(o.Alcance_listo) === true;
    const isReady = matReady && perReady && alcReady;
    const blockers = [];
    if (!matReady) blockers.push('Materiales pendientes');
    if (!perReady) blockers.push('Permisos pendientes');
    if (!alcReady) blockers.push('Alcance pendiente');

    return {
      ot: o.OT_simulada,
      equipo: o.Equipo,
      alcance: o.Alcance_preliminar,
      especialidad: o.Especialidad,
      tecnicos: parseNum(o.Tecnicos_simultaneos) || 1,
      duracionH: parseNum(o.Duracion_h) || 0,
      hh: parseNum(o.HH_pendientes) || 0,
      fechaVentana: o.Fecha_ventana,
      desde: o.Desde,
      hasta: o.Hasta,
      fechaLimite: o.Fecha_limite,
      prioridad: o.Prioridad_registrada,
      matReady,
      perReady,
      alcReady,
      isReady,
      blockers,
      fmecaId: o.Equipo === 'U-600-P-009' ? 'FMECA-01' : (o.Equipo === 'U-100-K-008' ? 'FMECA-02' : '—')
    };
  });

  // Backlog table by specialty
  const backlogSummary = specialties.map(esp => {
    const sub = orders.filter(o => o.especialidad === esp);
    const hhTotal = sub.reduce((a, o) => a + o.hh, 0);
    const hhListo = sub.filter(o => o.isReady).reduce((a, o) => a + o.hh, 0);
    const capSem = weeklyCapBySpec.get(esp) || 0;
    return {
      especialidad: esp,
      hhTotal,
      hhListo,
      capSem,
      backlogTotalSem: capSem > 0 ? hhTotal / capSem : 0,
      backlogListoSem: capSem > 0 ? hhListo / capSem : 0
    };
  });

  const totalHH = backlogSummary.reduce((a, b) => a + b.hhTotal, 0);
  const totalHHListo = backlogSummary.reduce((a, b) => a + b.hhListo, 0);
  const totalCapSem = backlogSummary.reduce((a, b) => a + b.capSem, 0);

  // Detect original window conflicts among ready orders
  const dates = Array.from(new Set(capRows.map(c => c.Fecha))).sort();
  const dayUsage = new Map(); // `${fecha}||${esp}` -> { hhUsed, slots: [] }
  for (const d of dates) {
    for (const esp of specialties) {
      dayUsage.set(`${d}||${esp}`, { hhUsed: 0, assigned: [] });
    }
  }

  // Sort ready orders by earliest deadline, then Alta priority, then original date
  const prioWeight = p => (p === 'Alta' ? 0 : p === 'Media' ? 1 : 2);
  const readyOrders = orders.filter(o => o.isReady).sort((a, b) =>
    a.fechaLimite.localeCompare(b.fechaLimite) ||
    prioWeight(a.prioridad) - prioWeight(b.prioridad) ||
    a.fechaVentana.localeCompare(b.fechaVentana) ||
    a.ot.localeCompare(b.ot)
  );

  const scheduled = [];
  const blocked = orders.filter(o => !o.isReady).map(o => ({
    ...o,
    fechaProg: 'No programada',
    inicioProg: '—',
    finProg: '—',
    estadoProg: 'Fuera de programa (No lista)',
    motivo: `${o.blockers.join(', ')}. ${o.prioridad === 'Alta' ? 'ESCALAR: prioridad Alta requiere desbloqueo inmediato.' : 'Reprogramar tras liberación.'}`
  }));

  for (const o of readyOrders) {
    // Try original date first, then dates >= fechaVentana and <= fechaLimite
    const candidateDates = dates.filter(d => d >= o.fechaVentana && d <= o.fechaLimite);
    let placed = false;
    let conflictNote = '';

    for (const d of candidateDates) {
      const cap = capByDateSpec.get(`${d}||${o.especialidad}`);
      const usage = dayUsage.get(`${d}||${o.especialidad}`);
      if (!cap || !usage) continue;
      if (o.tecnicos > cap.maxTech) continue;
      if (usage.hhUsed + o.hh > cap.capHH) {
        if (d === o.fechaVentana) {
          conflictNote = `Capacidad diaria excedida en ${d} (${usage.hhUsed + o.hh} > ${cap.capHH} HH) o traslape de técnicos`;
        }
        continue;
      }

      // Find free time block within shift (preferring o.desde..o.hasta on original date)
      const durMin = Math.round(o.duracionH * 60);
      const winStart = d === o.fechaVentana ? Math.max(cap.desde, toMinutes(o.desde)) : cap.desde;
      const winEnd = cap.hasta;

      // Check existing intervals on same specialty & date to respect maxTech
      let startMin = winStart;
      let fits = false;
      for (let t = winStart; t + durMin <= winEnd; t += 30) {
        const endT = t + durMin;
        // Calculate max simultaneous techs during [t, endT)
        let maxSim = o.tecnicos;
        for (const a of usage.assigned) {
          if (Math.max(t, a.startMin) < Math.min(endT, a.endMin)) {
            maxSim += a.tecnicos;
          }
        }
        if (maxSim <= cap.maxTech) {
          startMin = t;
          fits = true;
          break;
        }
      }

      if (!fits && d === o.fechaVentana) {
        conflictNote = `Traslape de ventana/simultaneidad en ${d} (máx. ${cap.maxTech} téc.)`;
        continue;
      }
      if (!fits) continue;

      const endMin = startMin + durMin;
      usage.hhUsed += o.hh;
      usage.assigned.push({ startMin, endMin, tecnicos: o.tecnicos, ot: o.ot });

      const rescheduled = d !== o.fechaVentana;
      scheduled.push({
        ...o,
        fechaProg: d,
        inicioProg: fromMinutes(startMin),
        finProg: fromMinutes(endMin),
        estadoProg: rescheduled ? 'Programada (Reasignada)' : 'Programada',
        motivo: rescheduled
          ? `Movida desde ${o.fechaVentana} (${conflictNote || 'ajuste de capacidad/simultaneidad'}); cumple límite ${o.fechaLimite}.`
          : `En ventana solicitada; dentro de capacidad (${usage.hhUsed}/${cap.capHH} HH).`
      });
      placed = true;
      break;
    }

    if (!placed) {
      scheduled.push({
        ...o,
        fechaProg: 'Sin cupo',
        inicioProg: '—',
        finProg: '—',
        estadoProg: 'Fuera por capacidad/plazo',
        motivo: conflictNote || `Sin disponibilidad antes de ${o.fechaLimite}.`
      });
    }
  }

  const allProgramRows = [...scheduled, ...blocked].sort((a, b) => a.ot.localeCompare(b.ot));

  return {
    backlogSummary,
    totalHH,
    totalHHListo,
    totalCapSem,
    backlogTotalGlobal: totalCapSem > 0 ? totalHH / totalCapSem : 0,
    backlogListoGlobal: totalCapSem > 0 ? totalHHListo / totalCapSem : 0,
    dates,
    capByDateSpec,
    dayUsage,
    programRows: allProgramRows
  };
}

/**
 * Structured FMECA, RCM II Decision, Detailed WO, Tracking KPIs, and AI Log
 * traceable directly to the dataset.
 */
export const FMECA_RCM_CASES = [
  {
    id: 'FMECA-01',
    equipo: 'U-600-P-009',
    nombreEquipo: 'Bomba centrífuga de lavado (U-600 · Recuperación de Azufre)',
    criticidadMaestro: 'B (Parcial)',
    riesgoMatriz: '20 · Crítico (F=5 [6 confirmadas], S=4 Producción)',
    funcion: 'Impulsar solución de lavado al circuito de recirculación.',
    estandar: '85 m³/h a 4,0–4,5 bar continuos dentro de ventana requerida.',
    fallaFuncional: 'Incapacidad de sostener caudal ≥ 85 m³/h o presión ≥ 4,0 bar (pérdida de lavado en punta).',
    modoFalla: 'Cavitación',
    efecto: 'Colapso de burbujas de vapor, vibración elevada, erosión del impulsor y daño al sello; 5 eventos cerrados en 2025 (43,1 h detención; $5.629.807 CLP directos) más 1 falla confirmada sin cierre al corte.',
    consecuenciaFMECA: 'Pérdida de capacidad de lavado en punta (operacional) y desgaste acelerado.',
    controlesActuales: 'Mantenimiento correctivo reactivo tras caída de desempeño o alarma de proceso.',
    evidencia: '03_Fallas_confirmadas: 6 ocurrencias 2025 (máx. en bombas). Jack Knife bombas: modo Crónico (media 8,85 h/falla > corte 7,07 h). Tratamiento 06: B_neto = +$2.221.466 CLP/año.',
    rcm: {
      H: 'Sí (evidente al operador: caída de presión/caudal, ruido de cavitación y vibración).',
      S: 'No (Seguridad = 2, sin potencial de lesión grave).',
      E: 'No (Ambiente = 2, solución contenida en circuito).',
      O: 'Sí (afecta directamente capacidad operacional de lavado en punta).',
      rama: 'O · Consecuencia operacional',
      rutaPreguntas: 'H:Sí → S:No → E:No → O:Sí → O1:Sí',
      decision: 'Tarea a condición',
      factibilidad: 'Factible y eficaz: ΔP en filtro/succión, presión de succión (NPSHa) y vibración en banda de cavitación entregan señal detectable y margen P–F superior al intervalo quincenal.',
      datoPendiente: 'Curva P–F exacta de NPSHa vs ΔP de filtro en campo; validar tras 4 ciclos (8 semanas) de inspección.'
    },
    plan: {
      politica: 'Mantenimiento basado en condición (CBM)',
      tarea: 'Inspección de succión, verificación de NPSHa, limpieza de filtro si ΔP > 0,3 bar y monitoreo de vibración/cavitación.',
      intervalo: 'Cada 14 días (quincenal) o disparador por ΔP succión > 0,3 bar / vibración > 4,5 mm/s.',
      responsable: 'Supervisor Rotativos / Mecánica',
      recursos: '2 técnicos Mecánica, manovacuómetro calibrado, analizador de vibraciones, permiso de intervención.',
      hh: '8 HH (4 h × 2 técnicos)',
      criterioAceptacion: 'NPSHa ≥ NPSHr + 1,0 m, vibración global ≤ 2,8 mm/s RMS, caudal estable ≥ 85 m³/h a 4,0–4,5 bar.',
      otVinculada: 'TF-01 (Programada 2026-01-05, 08:00–12:00)'
    }
  },
  {
    id: 'FMECA-02',
    equipo: 'U-100-K-008',
    nombreEquipo: 'Compresor de gas de proceso (U-100 · Destilación Atmosférica)',
    criticidadMaestro: 'A (Sin respaldo total)',
    riesgoMatriz: '15 · Alto + ESCALAMIENTO OBLIGATORIO (F=3 [2 confirmadas], Seguridad=5)',
    funcion: 'Comprimir gas de proceso y mantener su contención hermética.',
    estandar: '950 Nm³/h a 7 bar y sin fuga detectable en operación.',
    fallaFuncional: 'Pérdida de contención de gas de proceso en el conjunto de sellado o incapacidad de compresión segura.',
    modoFalla: 'Falla sello',
    efecto: 'Liberación de gas de proceso inflamable/tóxico con potencial de lesión fatal, parada de emergencia de U-100 sin respaldo total; 2 fallas confirmadas en 2025 (1 cerrada 9,7 h / $1.229.981 CLP y 1 sin cierre al corte).',
    consecuenciaFMECA: 'Seguridad extrema (Seguridad=5), riesgo ambiental alto (Ambiente=4) y parada mayor.',
    controlesActuales: 'Alarma/aislamiento de gas y reparación correctiva; OT TF-06 (permisos pendientes) y TF-09 (alcance pendiente) bloqueadas.',
    evidencia: '01_Maestro: Seguridad=5 exige escalamiento técnico obligatorio. 06_Tratamientos: B_neto = -$2.825.439 CLP/año (sobre 1 evento cerrado), pero riesgo intolerable impide descartar intervención.',
    rcm: {
      H: 'Sí (pérdida de contención evidente por detectores de gas / caída de ΔP de gas de barrera).',
      S: 'Sí (Seguridad = 5: liberación de gas con potencial de lesión fatal).',
      E: 'N/A (clasificado en S/E desde S=Sí; Ambiente=4 confirma criticidad).',
      O: 'N/A (consecuencia dominante de seguridad/ambiente).',
      rama: 'S/E · Seguridad o ambiente',
      rutaPreguntas: 'H:Sí → S:Sí → S1:No → S2:No → S3:No → S4:No',
      decision: 'Rediseño obligatorio / Acción de ingeniería y escalamiento',
      factibilidad: 'Por criterio RCM II en rama S/E, ninguna tarea proactiva aislada con los datos actuales reduce el riesgo fatal a nivel tolerable sin validar la integridad del sistema de sellado dual y del lazo de alarma/aislamiento (además TF-06/TF-09 están bloqueadas).',
      datoPendiente: 'Integridad del lazo de alarma/aislamiento (TF-06), tasa real de desgaste del sello y diseño de gas de barrera.'
    },
    plan: {
      politica: 'Acción por defecto: Rediseño obligatorio + Escalamiento a Ingeniería de Confiabilidad y HSE',
      tarea: '1) Escalar revisión técnica de estrategia de sellado (sello doble presurizado + monitoreo continuo ΔP). 2) Desbloquear permisos de TF-06 (prueba de alarma/aislamiento) y definir alcance de TF-09.',
      intervalo: 'Inmediato (antes de retorno a régimen) / Escalamiento crítico semana 2026-01-05.',
      responsable: 'Jefatura de Ingeniería de Mantenimiento + HSE + Instrumentación',
      recursos: 'Ingeniero de confiabilidad, Instrumentación (TF-06: 4 HH), Mecánica (TF-09: 10 HH), permisos de trabajo de alto riesgo y bloqueo LOTO.',
      hh: '14 HH operativas (TF-06 + TF-09) + evaluación ingeniería',
      criterioAceptacion: 'Cero fugas detectables (LEL < 5%), prueba funcional certificada de alarma/aislamiento y validación documental de riesgo residual tolerable.',
      otVinculada: 'TF-06 y TF-09 (Bloqueadas en cartera · Escalamiento prioritario)'
    }
  }
];

export const DETAILED_WO_SPEC = {
  ot: 'TF-01',
  fmecaId: 'FMECA-01',
  equipo: 'U-600-P-009 (Bomba centrífuga · Recuperación de Azufre)',
  fechaProgramada: 'Lunes 2026-01-05 · 08:00 a 12:00 (4 h · 8 HH)',
  especialidad: 'Mecánica (2 técnicos simultáneos)',
  alcance: 'Aislamiento seguro, inspección de línea y filtro de succión, verificación de niveles y presión de succión (cálculo NPSHa), revisión de sello/impulsor por signos de cavitación, limpieza de obstrucciones y prueba funcional de retorno a servicio a 85 m³/h y 4,0–4,5 bar.',
  competencias: '2 Técnicos Mecánicos especialistas en equipos rotativos (certificación LOTO y vibraciones nivel I).',
  recursos: 'Kit de empaquetaduras/juntas de filtro, manovacuómetro calibrado, analizador portátil de vibraciones, termómetro IR, herramientas antichispa.',
  permisos: 'Permiso de trabajo en frío/proceso U-600, certificado de aislamiento LOTO (bloqueo eléctrico motor + válvulas de succión/descarga), despresurización y drenaje verificado.',
  criterioAceptacion: 'Ausencia de ruido/pulsación de cavitación, ΔP en filtro ≤ 0,2 bar, caudal ≥ 85 m³/h, presión descarga 4,0–4,5 bar y vibración global ≤ 2,8 mm/s RMS durante 30 min continuos.',
  seguimiento: [
    {
      indicador: 'Frecuencia de fallas por Cavitación en U-600-P-009',
      lineaBase: '6 fallas confirmadas/año (2025) · 5 cerradas CMMS (43,1 h)',
      meta: '≤ 4 fallas/año (-30% en frecuencia) y ≤ 25,6 h/año de detención en 2026',
      responsable: 'Ingeniero de Confiabilidad / Jefe Rotativos',
      plazo: 'Revisión trimestral (T1–T4 2026) · corte Q2 2026-06-30',
      fuente: '03_Fallas_confirmadas + CMMS cohorte cerrada'
    },
    {
      indicador: 'Disponibilidad operacional y tasa global de fallas U-600-P-009',
      lineaBase: '96,91% disponibilidad · 2,361 fallas/1.000 h (MTBF 423,5 h)',
      meta: '≥ 97,8% disponibilidad operacional · ≤ 1,70 fallas/1.000 h (MTBF ≥ 588 h)',
      responsable: 'Planificador de Mantenimiento U-600',
      plazo: 'Seguimiento mensual · validación semestral 2026-06-30',
      fuente: '02_Parte_operacion + 03_Fallas_confirmadas'
    }
  ]
};

export const AI_INTERACTIONS_LOG = [
  {
    id: 'IA-01',
    titulo: 'Normalización de CSV CMMS y preservación de identificadores',
    solicitud: 'Generar un parser CSV estático (sin dependencias externas) capaz de limpiar apóstrofos iniciales de Excel, preservar OT y Aviso como texto, y detectar duplicados exactos e incoherencias cronológicas.',
    recibido: 'Función parseCsv RFC-4180 y parseDateTime para DD-MM-YYYY HH:mm y YYYY-MM-DD HH:mm con huella de 25 columnas.',
    prueba: 'Se probó con 00_Descarga_CMMS.csv (1.587 filas) y 07_Lote_prueba.csv (4 filas). Se verificó que la fila 4 de 07_Lote_prueba (4509001 duplicada) fuera excluida y que las 106 OTs preventivas/predictivas con Fecha_fin < Fecha_inicio quedaran marcadas.',
    decision: 'Aprobado con corrección: inicialmente el parser usaba parseFloat sobre "Downtime_h" convirtiendo celdas vacías de OTs abiertas (4509003) en 0; se corrigió a null para distinguir dato faltante de detención cero.'
  },
  {
    id: 'IA-02',
    titulo: 'Clasificación de cuadrantes Jack Knife y manejo de empates',
    solicitud: 'Implementar gráficos SVG Pareto (3 criterios) y Jack Knife log-log con cortes N/Q y D/N para la cohorte general y para bombas centrífugas.',
    recibido: 'Cálculo de cortes N/Q = 7,79 y D/N = 7,89 (general) y 26,8 / 7,07 (bombas), con visualización logarítmica.',
    prueba: 'Se contrastaron los conteos y posiciones con Excel/PowerShell: se comprobó el cambio de líder entre frecuencia (Temperatura rodamiento alta: 34) y detención (Vibración alta: 249,9 h; Alta temp. descarga salta al #2 con 230,1 h).',
    decision: 'Aprobado con ajuste de regla: la igualdad (n_i = N/Q o media = D/N) se forzó estrictamente al grupo alto (>=) y se agregó exclusión documentada para puntos con detención = 0 en escala logarítmica.'
  },
  {
    id: 'IA-03',
    titulo: 'Programador semanal con restricciones de capacidad, simultaneidad y permisos',
    solicitud: 'Construir un asignador para la semana del 5 al 9 de enero de 2026 a partir de 04_Cartera_OT.csv y 05_Capacidad_semanal.csv.',
    recibido: 'Algoritmo de asignación que filtra órdenes no listas (TF-03, TF-06, TF-09) y detecta topes diarios de HH.',
    prueba: 'Al probar TF-01 y TF-02 el 2026-01-05, la primera versión solo verificaba HH diarias (16 > 12) pero no el traslape horario de técnicos simultáneos (TF-04 y TF-05 en Instrumentación el 2026-01-06).',
    decision: 'Corregido y validado: se añadió verificación de intervalos horarios [desde, hasta) contra Max_tecnicos_simultaneos, priorizando por Fecha_limite y prioridad Alta, desplazando TF-02 al 06-01, TF-04 al 07-01 y TF-08 al 08-01.'
  }
];
