/**
 * csvParser.js
 * RFC-4180 CSV parser and data normalization helpers for CMMS & auxiliary files.
 * Preserves identifiers as strings (removing leading Excel apostrophe ') and parses
 * DD-MM-YYYY HH:mm, YYYY-MM-DD HH:mm, and YYYY-MM-DD dates deterministically.
 */

export function cleanText(val) {
  if (val === null || val === undefined) return '';
  let s = String(val).trim();
  if (s.startsWith("'")) {
    s = s.slice(1);
  }
  return s.trim();
}

export function parseCsv(text) {
  if (!text) return { headers: [], rows: [], rawRows: [] };
  const clean = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;

  const matrix = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < clean.length && clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\r') {
        if (i + 1 < clean.length && clean[i + 1] === '\n') i++;
        row.push(field);
        if (row.some(cell => cell.trim() !== '')) {
          matrix.push(row);
        }
        row = [];
        field = '';
      } else if (ch === '\n') {
        row.push(field);
        if (row.some(cell => cell.trim() !== '')) {
          matrix.push(row);
        }
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some(cell => cell.trim() !== '')) {
      matrix.push(row);
    }
  }

  if (matrix.length === 0) return { headers: [], rows: [], rawRows: [] };

  const headers = matrix[0].map(h => h.trim());
  const rows = [];
  const rawRows = [];

  for (let r = 1; r < matrix.length; r++) {
    const cells = matrix[r];
    const obj = {};
    const rawObj = {};
    for (let c = 0; c < headers.length; c++) {
      const h = headers[c];
      const rawVal = cells[c] !== undefined ? cells[c] : '';
      rawObj[h] = rawVal;
      obj[h] = cleanText(rawVal);
    }
    rawRows.push(rawObj);
    rows.push(obj);
  }

  return { headers, rows, rawRows };
}

export function parseDateTime(str) {
  const s = cleanText(str);
  if (!s) return { date: null, valid: true, empty: true, year: null, monthKey: '', iso: '' };

  // Match DD-MM-YYYY HH:mm or DD/MM/YYYY HH:mm
  let m = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})(?:\s+(\d{2}):(\d{2}))?$/);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    const year = Number(m[3]);
    const hour = m[4] ? Number(m[4]) : 0;
    const min = m[5] ? Number(m[5]) : 0;
    const d = new Date(year, month - 1, day, hour, min, 0, 0);
    if (d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day) {
      const mm = String(month).padStart(2, '0');
      const dd = String(day).padStart(2, '0');
      const hh = String(hour).padStart(2, '0');
      const mi = String(min).padStart(2, '0');
      return {
        date: d,
        valid: true,
        empty: false,
        year,
        monthKey: `${year}-${mm}`,
        iso: `${year}-${mm}-${dd} ${hh}:${mi}`
      };
    }
    return { date: null, valid: false, empty: false, year: null, monthKey: '', iso: s };
  }

  // Match YYYY-MM-DD HH:mm or YYYY-MM-DD
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}):(\d{2}))?$/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    const hour = m[4] ? Number(m[4]) : 0;
    const min = m[5] ? Number(m[5]) : 0;
    const d = new Date(year, month - 1, day, hour, min, 0, 0);
    if (d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day) {
      const mm = String(month).padStart(2, '0');
      const dd = String(day).padStart(2, '0');
      const hh = String(hour).padStart(2, '0');
      const mi = String(min).padStart(2, '0');
      return {
        date: d,
        valid: true,
        empty: false,
        year,
        monthKey: `${year}-${mm}`,
        iso: `${year}-${mm}-${dd} ${hh}:${mi}`
      };
    }
    return { date: null, valid: false, empty: false, year: null, monthKey: '', iso: s };
  }

  return { date: null, valid: false, empty: false, year: null, monthKey: '', iso: s };
}

export function parseNum(str) {
  const s = cleanText(str);
  if (s === '') return null;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

export function normalizeYesNo(str) {
  const s = cleanText(str).toLowerCase();
  if (s === 'sí' || s === 'si' || s === 'yes' || s === 'true' || s === '1') return true;
  if (s === 'no' || s === 'false' || s === '0') return false;
  return null;
}
