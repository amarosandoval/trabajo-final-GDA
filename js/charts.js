/**
 * charts.js
 * Zero-dependency interactive SVG visualizations:
 *  - Pareto Chart (bars + cumulative % line + 80% threshold)
 *  - Jack Knife Log-Log Scatter Plot (N/Q and D/N cuts + 4 quadrants)
 *  - Monthly Trend Dual Chart (Avisos bars + Downtime line)
 *  - 5x5 Criticality Risk Matrix
 *  - Weekly Capacity & Backlog Bar Chart
 */

const NS = 'http://www.w3.org/2000/svg';

function el(tag, attrs = {}, textContent = null) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (textContent !== null) node.textContent = textContent;
  return node;
}

function attachTooltip(target, tooltipEl, htmlFn) {
  target.style.cursor = 'pointer';
  target.addEventListener('mouseenter', (e) => {
    tooltipEl.innerHTML = htmlFn();
    tooltipEl.classList.add('visible');
    moveTooltip(e, tooltipEl);
  });
  target.addEventListener('mousemove', (e) => moveTooltip(e, tooltipEl));
  target.addEventListener('mouseleave', () => {
    tooltipEl.classList.remove('visible');
  });
}

function moveTooltip(e, tooltipEl) {
  const pad = 14;
  const rect = tooltipEl.getBoundingClientRect();
  let x = e.clientX + pad;
  let y = e.clientY + pad;
  if (x + rect.width > window.innerWidth - 10) x = e.clientX - rect.width - pad;
  if (y + rect.height > window.innerHeight - 10) y = e.clientY - rect.height - pad;
  tooltipEl.style.left = `${Math.max(8, x)}px`;
  tooltipEl.style.top = `${Math.max(8, y)}px`;
}

export function renderParetoChart(container, items, {
  title = '',
  valueLabel = 'Valor',
  formatValue = (v) => String(v),
  barColor = '#2563eb',
  maxBars = 15,
  tooltipEl,
  onSelectMode
}) {
  container.innerHTML = '';
  if (!items || items.length === 0) {
    container.innerHTML = '<div class="empty-chart">Sin datos para el filtro actual.</div>';
    return;
  }

  const slice = items.slice(0, maxBars);
  const W = 760;
  const H = 360;
  const m = { top: 28, right: 56, bottom: 112, left: 68 };
  const plotW = W - m.left - m.right;
  const plotH = H - m.top - m.bottom;

  const maxVal = Math.max(...slice.map(d => d.value), 1);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg' });

  // Horizontal grid lines (5 ticks)
  for (let i = 0; i <= 4; i++) {
    const frac = i / 4;
    const y = m.top + plotH * (1 - frac);
    svg.appendChild(el('line', {
      x1: m.left, y1: y, x2: m.left + plotW, y2: y,
      stroke: '#e2e8f0', 'stroke-width': 1
    }));
    svg.appendChild(el('text', {
      x: m.left - 8, y: y + 4, 'text-anchor': 'end', class: 'axis-text'
    }, formatValue(maxVal * frac)));

    // Right axis % ticks
    svg.appendChild(el('text', {
      x: m.left + plotW + 8, y: y + 4, 'text-anchor': 'start', class: 'axis-text axis-pct'
    }, `${Math.round(frac * 100)}%`));
  }

  // 80% threshold line
  const y80 = m.top + plotH * 0.2;
  svg.appendChild(el('line', {
    x1: m.left, y1: y80, x2: m.left + plotW, y2: y80,
    stroke: '#f59e0b', 'stroke-width': 1.5, 'stroke-dasharray': '5 4'
  }));
  svg.appendChild(el('text', {
    x: m.left + plotW - 4, y: y80 - 5, 'text-anchor': 'end',
    fill: '#b45309', 'font-size': '10.5', 'font-weight': '600'
  }, 'Umbral 80% acumulado'));

  const step = plotW / slice.length;
  const barW = Math.max(12, Math.min(36, step * 0.64));
  const points = [];

  slice.forEach((d, i) => {
    const cx = m.left + step * i + step / 2;
    const barH = (d.value / maxVal) * plotH;
    const bx = cx - barW / 2;
    const by = m.top + plotH - barH;

    const rect = el('rect', {
      x: bx, y: by, width: barW, height: Math.max(2, barH),
      rx: 3, fill: barColor, opacity: d.cumPct <= 80 || i === 0 ? '0.92' : '0.52',
      class: 'pareto-bar'
    });
    if (tooltipEl) {
      attachTooltip(rect, tooltipEl, () => `
        <div class="tt-title">#${d.rank} · ${d.modo}</div>
        <div>${valueLabel}: <strong>${formatValue(d.value)}</strong> (${d.pct.toFixed(1)}%)</div>
        <div>Acumulado: <strong>${d.cumPct.toFixed(1)}%</strong></div>
        <div>Avisos: ${d.n} · Media: ${d.meanDT.toFixed(2)} h</div>
        <div class="tt-hint">Clic para ver registros</div>
      `);
    }
    if (onSelectMode) rect.addEventListener('click', () => onSelectMode(d));
    svg.appendChild(rect);

    // X label rotated
    const labelText = d.modo.length > 20 ? d.modo.slice(0, 19) + '…' : d.modo;
    const txt = el('text', {
      x: cx, y: m.top + plotH + 10,
      transform: `rotate(-38 ${cx} ${m.top + plotH + 10})`,
      'text-anchor': 'end', class: 'axis-text-sm'
    }, labelText);
    svg.appendChild(txt);

    const py = m.top + plotH * (1 - d.cumPct / 100);
    points.push({ cx, py, d });
  });

  // Cumulative line
  if (points.length > 0) {
    const polyPts = points.map(p => `${p.cx.toFixed(1)},${p.py.toFixed(1)}`).join(' ');
    svg.appendChild(el('polyline', {
      points: polyPts, fill: 'none', stroke: '#dc2626', 'stroke-width': 2.2
    }));
    points.forEach(({ cx, py, d }) => {
      const dot = el('circle', {
        cx, cy: py, r: 3.6, fill: '#fff', stroke: '#dc2626', 'stroke-width': 2
      });
      if (tooltipEl) {
        attachTooltip(dot, tooltipEl, () => `
          <div class="tt-title">#${d.rank} · ${d.modo}</div>
          <div>Acumulado: <strong>${d.cumPct.toFixed(1)}%</strong></div>
          <div>${valueLabel}: ${formatValue(d.value)}</div>
        `);
      }
      if (onSelectMode) dot.addEventListener('click', () => onSelectMode(d));
      svg.appendChild(dot);
    });
  }

  // Axes borders
  svg.appendChild(el('line', {
    x1: m.left, y1: m.top, x2: m.left, y2: m.top + plotH, stroke: '#94a3b8', 'stroke-width': 1.2
  }));
  svg.appendChild(el('line', {
    x1: m.left, y1: m.top + plotH, x2: m.left + plotW, y2: m.top + plotH, stroke: '#94a3b8', 'stroke-width': 1.2
  }));

  if (items.length > maxBars) {
    svg.appendChild(el('text', {
      x: m.left, y: 16, class: 'axis-note'
    }, `${title} · Mostrando top ${maxBars} de ${items.length} modos (ver tabla completa abajo)`));
  }

  container.appendChild(svg);
}

export function renderJackKnifeChart(container, malosData, {
  tooltipEl,
  onSelectMode,
  labelMode = 'key'
}) {
  container.innerHTML = '';
  if (!malosData || !malosData.modes || malosData.modes.length === 0) {
    container.innerHTML = '<div class="empty-chart">Sin datos suficientes para Jack Knife.</div>';
    return;
  }

  const valid = malosData.modes.filter(m => m.n > 0 && m.meanDT > 0);
  if (valid.length === 0) {
    container.innerHTML = '<div class="empty-chart">Todos los puntos tienen detención = 0 h (no graficable en escala logarítmica).</div>';
    return;
  }

  const W = 760;
  const H = 430;
  const m = { top: 34, right: 32, bottom: 54, left: 66 };
  const plotW = W - m.left - m.right;
  const plotH = H - m.top - m.bottom;

  const xs = valid.map(d => d.n).concat([malosData.cutX || 1]);
  const ys = valid.map(d => d.meanDT).concat([malosData.cutY || 1]);

  const minLogX = Math.floor(Math.log10(Math.min(...xs) * 0.75) * 10) / 10;
  const maxLogX = Math.ceil(Math.log10(Math.max(...xs) * 1.45) * 10) / 10;
  const minLogY = Math.floor(Math.log10(Math.min(...ys) * 0.75) * 10) / 10;
  const maxLogY = Math.ceil(Math.log10(Math.max(...ys) * 1.45) * 10) / 10;

  const mapX = v => m.left + ((Math.log10(v) - minLogX) / (maxLogX - minLogX || 1)) * plotW;
  const mapY = v => m.top + plotH - ((Math.log10(v) - minLogY) / (maxLogY - minLogY || 1)) * plotH;

  const cutXpx = mapX(Math.max(malosData.cutX, 0.1));
  const cutYpx = mapY(Math.max(malosData.cutY, 0.1));

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg' });

  // Quadrant background shading
  const quadDefs = [
    { x: m.left, y: m.top, w: Math.max(0, cutXpx - m.left), h: Math.max(0, cutYpx - m.top), fill: 'rgba(245, 158, 11, 0.08)', label: 'AGUDOS (Alta media, menor frec.)', lx: m.left + 8, ly: m.top + 16, align: 'start', color: '#b45309' },
    { x: cutXpx, y: m.top, w: Math.max(0, m.left + plotW - cutXpx), h: Math.max(0, cutYpx - m.top), fill: 'rgba(220, 38, 38, 0.09)', label: 'AGUDOS Y CRÓNICOS (Prioridad máx.)', lx: m.left + plotW - 8, ly: m.top + 16, align: 'end', color: '#b91c1c' },
    { x: m.left, y: cutYpx, w: Math.max(0, cutXpx - m.left), h: Math.max(0, m.top + plotH - cutYpx), fill: 'rgba(100, 116, 139, 0.05)', label: 'BAJO AMBOS CORTES', lx: m.left + 8, ly: m.top + plotH - 10, align: 'start', color: '#475569' },
    { x: cutXpx, y: cutYpx, w: Math.max(0, m.left + plotW - cutXpx), h: Math.max(0, m.top + plotH - cutYpx), fill: 'rgba(37, 99, 235, 0.07)', label: 'CRÓNICOS (Alta frecuencia)', lx: m.left + plotW - 8, ly: m.top + plotH - 10, align: 'end', color: '#1d4ed8' }
  ];

  quadDefs.forEach(q => {
    svg.appendChild(el('rect', { x: q.x, y: q.y, width: q.w, height: q.h, fill: q.fill }));
    svg.appendChild(el('text', {
      x: q.lx, y: q.ly, 'text-anchor': q.align,
      fill: q.color, 'font-size': '10.5', 'font-weight': '700'
    }, q.label));
  });

  // Logarithmic ticks
  const logTicks = [0.5, 1, 2, 3, 5, 10, 20, 30, 50, 100];
  logTicks.forEach(t => {
    const lx = Math.log10(t);
    if (lx >= minLogX && lx <= maxLogX) {
      const px = mapX(t);
      svg.appendChild(el('line', { x1: px, y1: m.top, x2: px, y2: m.top + plotH, stroke: '#e2e8f0', 'stroke-width': 1 }));
      svg.appendChild(el('text', { x: px, y: m.top + plotH + 16, 'text-anchor': 'middle', class: 'axis-text' }, String(t)));
    }
    const ly = Math.log10(t);
    if (ly >= minLogY && ly <= maxLogY) {
      const py = mapY(t);
      svg.appendChild(el('line', { x1: m.left, y1: py, x2: m.left + plotW, y2: py, stroke: '#e2e8f0', 'stroke-width': 1 }));
      svg.appendChild(el('text', { x: m.left - 8, y: py + 4, 'text-anchor': 'end', class: 'axis-text' }, String(t)));
    }
  });

  // Cut lines N/Q and D/N
  svg.appendChild(el('line', {
    x1: cutXpx, y1: m.top, x2: cutXpx, y2: m.top + plotH,
    stroke: '#0f172a', 'stroke-width': 1.6, 'stroke-dasharray': '6 4'
  }));
  svg.appendChild(el('text', {
    x: cutXpx + 5, y: m.top + 32, fill: '#0f172a', 'font-size': '10.5', 'font-weight': '700'
  }, `Corte N/Q = ${malosData.cutX.toFixed(2)}`));

  svg.appendChild(el('line', {
    x1: m.left, y1: cutYpx, x2: m.left + plotW, y2: cutYpx,
    stroke: '#0f172a', 'stroke-width': 1.6, 'stroke-dasharray': '6 4'
  }));
  svg.appendChild(el('text', {
    x: m.left + 8, y: cutYpx - 6, fill: '#0f172a', 'font-size': '10.5', 'font-weight': '700'
  }, `Corte D/N = ${malosData.cutY.toFixed(2)} h/falla`));

  // Plot frame & axis titles
  svg.appendChild(el('rect', {
    x: m.left, y: m.top, width: plotW, height: plotH, fill: 'none', stroke: '#94a3b8', 'stroke-width': 1.2
  }));
  svg.appendChild(el('text', {
    x: m.left + plotW / 2, y: H - 12, 'text-anchor': 'middle', class: 'axis-title'
  }, 'Número de fallas por modo nᵢ (escala log₁₀)'));
  svg.appendChild(el('text', {
    x: 18, y: m.top + plotH / 2, 'text-anchor': 'middle',
    transform: `rotate(-90 18 ${m.top + plotH / 2})`, class: 'axis-title'
  }, 'Detención media Dᵢ / nᵢ [h/falla] (escala log₁₀)'));

  const colorMap = {
    'Agudo y Crónico': '#dc2626',
    'Agudo': '#d97706',
    'Crónico': '#2563eb',
    'Bajo ambos cortes': '#64748b'
  };

  // Sort so smaller/lower points render first and key points sit on top
  const sortedPts = [...valid].sort((a, b) => a.downtime - b.downtime);
  sortedPts.forEach((d, idx) => {
    const px = mapX(d.n);
    const py = mapY(d.meanDT);
    const col = colorMap[d.quadrant] || '#475569';
    const radius = d.quadrant === 'Agudo y Crónico' ? 7 : (d.n >= malosData.cutX || d.meanDT >= malosData.cutY ? 5.8 : 4.5);

    const c = el('circle', {
      cx: px, cy: py, r: radius,
      fill: col, stroke: '#ffffff', 'stroke-width': 1.6, opacity: 0.9
    });
    if (tooltipEl) {
      attachTooltip(c, tooltipEl, () => `
        <div class="tt-title">${d.modo}</div>
        <div>Cuadrante: <strong>${d.quadrant}</strong></div>
        <div>Fallas (nᵢ): <strong>${d.n}</strong> · Detención media: <strong>${d.meanDT.toFixed(2)} h/falla</strong></div>
        <div>Detención total: ${d.downtime.toFixed(1)} h · Costo: $${Math.round(d.costo).toLocaleString('es-CL')}</div>
        <div>Equipo líder: ${d.topEquipo[0]} (${d.topEquipo[1]} fallas)</div>
        <div class="tt-hint">Clic para ver registros</div>
      `);
    }
    if (onSelectMode) c.addEventListener('click', () => onSelectMode(d));
    svg.appendChild(c);

    // Smart labeling for priority / high-impact modes or when Q <= 10
    const shouldLabel = valid.length <= 10 ||
      d.quadrant === 'Agudo y Crónico' ||
      d.n >= 20 ||
      d.meanDT >= 20;
    if (shouldLabel) {
      const offsetY = idx % 2 === 0 ? -9 : 14;
      const anchor = px > m.left + plotW - 95 ? 'end' : 'start';
      const dx = anchor === 'end' ? -7 : 7;
      svg.appendChild(el('text', {
        x: px + dx, y: py + offsetY, 'text-anchor': anchor,
        class: 'scatter-label', fill: '#0f172a'
      }, d.modo.length > 22 ? d.modo.slice(0, 21) + '…' : d.modo));
    }
  });

  container.appendChild(svg);
}

export function renderMonthlyTrendChart(container, monthlyTrend, { tooltipEl, onSelectMonth }) {
  container.innerHTML = '';
  if (!monthlyTrend || monthlyTrend.length === 0) {
    container.innerHTML = '<div class="empty-chart">Sin datos mensuales para el filtro actual.</div>';
    return;
  }

  const W = 760;
  const H = 310;
  const m = { top: 28, right: 60, bottom: 48, left: 52 };
  const plotW = W - m.left - m.right;
  const plotH = H - m.top - m.bottom;

  const maxAv = Math.max(...monthlyTrend.map(d => d.avisos), 5);
  const maxDT = Math.max(...monthlyTrend.map(d => d.downtime), 10);

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg' });

  for (let i = 0; i <= 4; i++) {
    const frac = i / 4;
    const y = m.top + plotH * (1 - frac);
    svg.appendChild(el('line', {
      x1: m.left, y1: y, x2: m.left + plotW, y2: y, stroke: '#e2e8f0', 'stroke-width': 1
    }));
    svg.appendChild(el('text', {
      x: m.left - 8, y: y + 4, 'text-anchor': 'end', class: 'axis-text'
    }, String(Math.round(maxAv * frac))));
    svg.appendChild(el('text', {
      x: m.left + plotW + 8, y: y + 4, 'text-anchor': 'start', class: 'axis-text', fill: '#dc2626'
    }, `${Math.round(maxDT * frac)} h`));
  }

  const step = plotW / monthlyTrend.length;
  const barW = Math.max(14, Math.min(34, step * 0.56));
  const pts = [];

  monthlyTrend.forEach((d, i) => {
    const cx = m.left + step * i + step / 2;
    const bh = (d.avisos / maxAv) * plotH;
    const rect = el('rect', {
      x: cx - barW / 2, y: m.top + plotH - bh, width: barW, height: Math.max(2, bh),
      rx: 3, fill: '#3b82f6', opacity: '0.82'
    });
    if (tooltipEl) {
      attachTooltip(rect, tooltipEl, () => `
        <div class="tt-title">Mes creación OT: ${d.month}</div>
        <div>Avisos cerrados: <strong>${d.avisos}</strong></div>
        <div>Detención total: <strong>${d.downtime.toFixed(1)} h</strong> (${d.meanDT.toFixed(2)} h/aviso)</div>
        <div>Costo: $${Math.round(d.costo).toLocaleString('es-CL')} CLP</div>
        <div class="tt-hint">Clic para ver registros del mes</div>
      `);
    }
    if (onSelectMonth) rect.addEventListener('click', () => onSelectMonth(d));
    svg.appendChild(rect);

    svg.appendChild(el('text', {
      x: cx, y: m.top + plotH + 16, 'text-anchor': 'middle', class: 'axis-text-sm'
    }, d.month.slice(2)));

    const py = m.top + plotH - (d.downtime / maxDT) * plotH;
    pts.push({ cx, py, d });
  });

  if (pts.length > 0) {
    svg.appendChild(el('polyline', {
      points: pts.map(p => `${p.cx.toFixed(1)},${p.py.toFixed(1)}`).join(' '),
      fill: 'none', stroke: '#dc2626', 'stroke-width': 2.4
    }));
    pts.forEach(({ cx, py, d }) => {
      const dot = el('circle', {
        cx, cy: py, r: 4, fill: '#fff', stroke: '#dc2626', 'stroke-width': 2.2
      });
      if (tooltipEl) {
        attachTooltip(dot, tooltipEl, () => `
          <div class="tt-title">${d.month}</div>
          <div>Detención: <strong>${d.downtime.toFixed(1)} h</strong></div>
          <div>Avisos: ${d.avisos} · Media: ${d.meanDT.toFixed(2)} h</div>
        `);
      }
      if (onSelectMonth) dot.addEventListener('click', () => onSelectMonth(d));
      svg.appendChild(dot);
    });
  }

  svg.appendChild(el('line', { x1: m.left, y1: m.top, x2: m.left, y2: m.top + plotH, stroke: '#94a3b8' }));
  svg.appendChild(el('line', { x1: m.left, y1: m.top + plotH, x2: m.left + plotW, y2: m.top + plotH, stroke: '#94a3b8' }));

  // Legend
  svg.appendChild(el('rect', { x: m.left, y: 8, width: 12, height: 10, rx: 2, fill: '#3b82f6', opacity: 0.85 }));
  svg.appendChild(el('text', { x: m.left + 16, y: 17, class: 'axis-note' }, 'Avisos cerrados (izq.)'));
  svg.appendChild(el('line', { x1: m.left + 145, y1: 13, x2: m.left + 163, y2: 13, stroke: '#dc2626', 'stroke-width': 2.4 }));
  svg.appendChild(el('text', { x: m.left + 168, y: 17, class: 'axis-note' }, 'Detención total h (der.)'));

  container.appendChild(svg);
}

export function renderCriticalityMatrix(container, pilotMetrics, { tooltipEl }) {
  container.innerHTML = '';
  const W = 500;
  const H = 370;
  const m = { top: 24, right: 20, bottom: 52, left: 60 };
  const cellW = (W - m.left - m.right) / 5;
  const cellH = (H - m.top - m.bottom) / 5;

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg' });

  const cellColor = (score) => {
    if (score >= 16) return '#fecaca'; // Critico
    if (score >= 10) return '#fed7aa'; // Alto
    if (score >= 5) return '#fef08a';  // Medio
    return '#dcfce7';                  // Bajo
  };

  for (let f = 1; f <= 5; f++) {
    const rowIdx = 5 - f; // f=5 at top
    for (let s = 1; s <= 5; s++) {
      const colIdx = s - 1;
      const x = m.left + colIdx * cellW;
      const y = m.top + rowIdx * cellH;
      const score = f * s;
      svg.appendChild(el('rect', {
        x, y, width: cellW, height: cellH,
        fill: cellColor(score), stroke: '#cbd5e1', 'stroke-width': 1
      }));
      svg.appendChild(el('text', {
        x: x + cellW - 5, y: y + 14, 'text-anchor': 'end',
        fill: '#64748b', 'font-size': '10', 'font-weight': '600'
      }, String(score)));
    }
    // Y tick
    svg.appendChild(el('text', {
      x: m.left - 8, y: m.top + rowIdx * cellH + cellH / 2 + 4, 'text-anchor': 'end', class: 'axis-text'
    }, `F${f}`));
  }

  for (let s = 1; s <= 5; s++) {
    svg.appendChild(el('text', {
      x: m.left + (s - 0.5) * cellW, y: m.top + 5 * cellH + 16, 'text-anchor': 'middle', class: 'axis-text'
    }, `S${s}`));
  }

  svg.appendChild(el('text', {
    x: m.left + (5 * cellW) / 2, y: H - 12, 'text-anchor': 'middle', class: 'axis-title'
  }, 'Severidad máxima (Seguridad, Ambiente, Producción)'));
  svg.appendChild(el('text', {
    x: 16, y: m.top + (5 * cellH) / 2, 'text-anchor': 'middle',
    transform: `rotate(-90 16 ${m.top + (5 * cellH) / 2})`, class: 'axis-title'
  }, 'Frecuencia confirmada 2025 (1–5)'));

  // Group pilots sharing the same (sevMax, freqScore) cell
  const byCell = new Map();
  pilotMetrics.forEach(p => {
    const k = `${p.sevMax},${p.freqScore}`;
    if (!byCell.has(k)) byCell.set(k, []);
    byCell.get(k).push(p);
  });

  byCell.forEach((list) => {
    list.forEach((p, idx) => {
      const colIdx = p.sevMax - 1;
      const rowIdx = 5 - p.freqScore;
      const cx = m.left + (colIdx + 0.5) * cellW;
      const baseY = m.top + rowIdx * cellH + cellH / 2;
      const dy = list.length === 1 ? 4 : (idx - (list.length - 1) / 2) * 18 + 3;

      const g = el('g', {});
      const pill = el('rect', {
        x: cx - 36, y: baseY + dy - 10, width: 72, height: 16, rx: 4,
        fill: p.escalated ? '#991b1b' : '#0f172a', stroke: '#fff', 'stroke-width': 1
      });
      const lbl = el('text', {
        x: cx, y: baseY + dy + 1, 'text-anchor': 'middle',
        fill: '#ffffff', 'font-size': '9.5', 'font-weight': '700'
      }, `${p.equipo}${p.escalated ? ' ⚠' : ''}`);
      g.appendChild(pill);
      g.appendChild(lbl);

      if (tooltipEl) {
        attachTooltip(g, tooltipEl, () => `
          <div class="tt-title">${p.equipo} · ${p.modoEscenario}</div>
          <div>Riesgo Matriz: <strong>${p.riskScore} (${p.riskClass})</strong></div>
          <div>F=${p.freqScore} (${p.nModoConf} fallas modo) × S=${p.sevMax} (Seg:${p.seg}, Amb:${p.amb}, Prod:${p.prod})</div>
          <div>Criticidad Maestro A/B/C: <strong>${p.criticidadABC}</strong></div>
          ${p.escalated ? '<div style="color:#fca5a5;font-weight:700">Escalamiento obligatorio (Seg/Amb = 5)</div>' : ''}
        `);
      }
      svg.appendChild(g);
    });
  });

  container.appendChild(svg);
}

export function renderBacklogChart(container, backlogSummary) {
  container.innerHTML = '';
  if (!backlogSummary || backlogSummary.length === 0) return;

  const W = 540;
  const H = 250;
  const m = { top: 28, right: 20, bottom: 44, left: 52 };
  const plotW = W - m.left - m.right;
  const plotH = H - m.top - m.bottom;

  const maxHH = Math.max(...backlogSummary.map(b => Math.max(b.hhTotal, b.capSem)), 10);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg' });

  for (let i = 0; i <= 4; i++) {
    const frac = i / 4;
    const y = m.top + plotH * (1 - frac);
    svg.appendChild(el('line', { x1: m.left, y1: y, x2: m.left + plotW, y2: y, stroke: '#e2e8f0' }));
    svg.appendChild(el('text', { x: m.left - 8, y: y + 4, 'text-anchor': 'end', class: 'axis-text' }, `${Math.round(maxHH * frac)}h`));
  }

  const step = plotW / backlogSummary.length;
  const bw = 24;
  backlogSummary.forEach((b, i) => {
    const gx = m.left + step * i + step / 2;
    const bars = [
      { val: b.capSem, fill: '#cbd5e1', dx: -bw * 1.15, lbl: 'Cap.' },
      { val: b.hhTotal, fill: '#3b82f6', dx: -bw * 0.1, lbl: 'Total' },
      { val: b.hhListo, fill: '#10b981', dx: bw * 0.95, lbl: 'Listo' }
    ];
    bars.forEach(item => {
      const h = (item.val / maxHH) * plotH;
      svg.appendChild(el('rect', {
        x: gx + item.dx - bw / 2, y: m.top + plotH - h, width: bw - 2, height: Math.max(2, h),
        rx: 3, fill: item.fill
      }));
      svg.appendChild(el('text', {
        x: gx + item.dx - 1, y: m.top + plotH - h - 4, 'text-anchor': 'middle', class: 'axis-text-sm'
      }, `${item.val}`));
    });
    svg.appendChild(el('text', {
      x: gx, y: m.top + plotH + 18, 'text-anchor': 'middle', class: 'axis-text'
    }, b.especialidad));
  });

  // Legend
  const leg = [
    { label: 'Capacidad sem.', color: '#cbd5e1', x: m.left },
    { label: 'Backlog total (HH)', color: '#3b82f6', x: m.left + 115 },
    { label: 'Backlog listo (HH)', color: '#10b981', x: m.left + 250 }
  ];
  leg.forEach(l => {
    svg.appendChild(el('rect', { x: l.x, y: 6, width: 10, height: 10, rx: 2, fill: l.color }));
    svg.appendChild(el('text', { x: l.x + 14, y: 15, class: 'axis-note' }, l.label));
  });

  container.appendChild(svg);
}
