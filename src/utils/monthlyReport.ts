import { jsPDF } from 'jspdf';
import { Customer } from '../data/seed';
import { isNativeApp, saveAndShareBase64File, saveAndShareTextFile } from '../lib/nativeFiles';

export interface MonthlyReportRow {
  c: Customer;
  due: number;
  carryForward: number;
  r: number;
  left: number;
  isBlue: boolean;
}

export interface MonthlyReportTotals {
  expected: number;
  received: number;
  remaining: number;
  profit: number;
}

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

export function downloadMonthlyReportCsv(
  monthStr: string,
  rows: MonthlyReportRow[],
  totals: MonthlyReportTotals
): string {
  const header = [
    'نام گاہک',
    'چیز',
    'فون نمبر',
    'مقررہ تاریخ',
    'ماہانہ قسط',
    'پچھلا بقایا',
    'کل واجب الادا',
    'وصول شدہ',
    'باقی',
    'حیثیت',
  ];

  const escapeCsv = (val: string | number) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const lines = [
    header.map(escapeCsv).join(','),
    ...rows.map((row) =>
      [
        row.c.name,
        row.c.product || '-',
        row.c.phone || '-',
        row.c.dueDay ? `ہر ماہ ${row.c.dueDay}` : '-',
        Math.round(row.c.monthly),
        Math.round(row.carryForward),
        Math.round(row.due),
        Math.round(row.r),
        Math.round(row.left),
        row.isBlue ? 'وصول' : 'باقی',
      ]
        .map(escapeCsv)
        .join(',')
    ),
    '',
    ['کل خلاصہ', '', '', '', '', '', Math.round(totals.expected), Math.round(totals.received), Math.round(totals.remaining), `منافع: ${Math.round(totals.profit)}`]
      .map(escapeCsv)
      .join(','),
  ];

  // UTF-8 BOM so Excel displays Urdu cleanly
  const csvContent = '\uFEFF' + lines.join('\r\n');
  const fileName = `Mahana-Report-${monthStr}.csv`;
  if (isNativeApp()) {
    void saveAndShareTextFile(
      fileName,
      csvContent,
      'text/csv;charset=utf-8;',
      'ماہانہ رپورٹ Excel / CSV',
      `QistNova ماہانہ رپورٹ (${monthStr})`
    );
    return fileName;
  }
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return fileName;
}

export function downloadMonthlyReportPdf(
  monthStr: string,
  monthLabelUrdu: string,
  rows: MonthlyReportRow[],
  totals: MonthlyReportTotals
): string {
  const width = 920;
  const headerH = 260;
  const thH = 54;
  const rowH = 66;
  const footerH = 60;
  const visibleRows = rows.slice(0, 45);
  const height = headerH + thH + visibleRows.length * rowH + footerH;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const fileName = `Mahana-Report-${monthStr}.pdf`;

  if (!ctx) {
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    doc.text(`Monthly Report - ${monthStr}`, 40, 50);
    doc.text(`Expected: ${fmt(totals.expected)}`, 40, 80);
    doc.text(`Received: ${fmt(totals.received)}`, 40, 105);
    doc.text(`Remaining: ${fmt(totals.remaining)}`, 40, 130);
    doc.save(fileName);
    return fileName;
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#f6f5f1';
  ctx.fillRect(0, 0, width, 118);
  ctx.fillStyle = '#0f6e56';
  ctx.fillRect(0, 0, width, 10);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#1c1b18';
  ctx.font = '700 32px system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif';
  ctx.fillText(`ماہانہ قسط رپورٹ — ${monthLabelUrdu}`, width - 36, 62);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#6f6c64';
  ctx.font = '500 20px system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif';
  ctx.fillText(`تاریخ: ${new Date().toLocaleDateString('en-PK')}`, 36, 62);
  ctx.fillText(`کل گاہک: ${rows.length}`, 36, 94);

  // 4 Summary Cards
  const gap = 12;
  const cardW = (width - 72 - gap * 3) / 4;
  const cardY = 136;
  const cardH = 96;
  const cards = [
    { label: 'منافع', val: fmt(totals.profit), bg: '#edf8f4', bd: '#bce6d5', color: '#0f6e56' },
    { label: 'باقی', val: fmt(totals.remaining), bg: '#fdf2f2', bd: '#f2c6c4', color: '#b3261e' },
    { label: 'وصول شدہ', val: fmt(totals.received), bg: '#e3edfd', bd: '#adc8fa', color: '#1558d6' },
    { label: 'اس ماہ کی قسط', val: fmt(totals.expected), bg: '#f6f5f1', bd: '#dedad0', color: '#1c1b18' },
  ];

  cards.forEach((c, idx) => {
    const x = 36 + idx * (cardW + gap);
    ctx.fillStyle = c.bg;
    ctx.fillRect(x, cardY, cardW, cardH);
    ctx.strokeStyle = c.bd;
    ctx.lineWidth = 2;
    ctx.strokeRect(x, cardY, cardW, cardH);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#55524a';
    ctx.font = '600 20px system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif';
    ctx.fillText(c.label, x + cardW / 2, cardY + 34);

    ctx.fillStyle = c.color;
    ctx.font = '700 25px system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif';
    ctx.fillText(c.val, x + cardW / 2, cardY + 74);
  });

  // Table (RTL: باقی | وصول | واجب الادا | نام گاہک)
  const thY = headerH;
  ctx.fillStyle = '#efede6';
  ctx.fillRect(36, thY, width - 72, thH);

  const cBaqiX = 36;
  const cBaqiW = 150;
  const cWasoolX = cBaqiX + cBaqiW;
  const cWasoolW = 150;
  const cDueX = cWasoolX + cWasoolW;
  const cDueW = 160;
  const cNameX = cDueX + cDueW;
  const cNameW = width - 72 - cBaqiW - cWasoolW - cDueW;

  ctx.font = '700 21px system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#b3261e';
  ctx.fillText('باقی', cBaqiX + cBaqiW / 2, thY + 34);
  ctx.fillStyle = '#1558d6';
  ctx.fillText('وصول', cWasoolX + cWasoolW / 2, thY + 34);
  ctx.fillStyle = '#4f4c45';
  ctx.fillText('قسط', cDueX + cDueW / 2, thY + 34);
  ctx.textAlign = 'right';
  ctx.fillText('نام گاہک', cNameX + cNameW - 14, thY + 34);

  visibleRows.forEach((row, idx) => {
    const ry = thY + thH + idx * rowH;
    ctx.fillStyle = idx % 2 === 0 ? '#ffffff' : '#faf9f6';
    ctx.fillRect(36, ry, width - 72, rowH);

    ctx.strokeStyle = '#e4e1d8';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(36, ry + rowH);
    ctx.lineTo(width - 36, ry + rowH);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.font = '700 21px system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif';
    ctx.fillStyle = row.left > 0 ? '#b3261e' : '#0f6e56';
    ctx.fillText(fmt(row.left), cBaqiX + cBaqiW / 2, ry + 40);

    ctx.fillStyle = '#1558d6';
    ctx.fillText(fmt(row.r), cWasoolX + cWasoolW / 2, ry + 40);

    ctx.fillStyle = '#1c1b18';
    ctx.fillText(fmt(row.due), cDueX + cDueW / 2, ry + 40);

    ctx.textAlign = 'right';
    ctx.font = '600 21px system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif';
    const label = row.c.product ? `${row.c.name} (${row.c.product})` : row.c.name;
    ctx.fillText(label.slice(0, 34), cNameX + cNameW - 14, ry + 40);
  });

  ctx.strokeStyle = '#d6d3c9';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, thY, width - 72, thH + visibleRows.length * rowH);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#7c786e';
  ctx.font = '500 18px system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif';
  ctx.fillText('QistNova · ماہانہ قسط رپورٹ', width / 2, height - 22);

  const imgData = canvas.toDataURL('image/png');
  const pageW = 595;
  const margin = 18;
  const drawW = pageW - margin * 2;
  const drawH = (height / width) * drawW;
  const doc = new jsPDF({
    unit: 'pt',
    format: [pageW, Math.max(842, drawH + margin * 2)],
  });
  doc.addImage(imgData, 'PNG', margin, margin, drawW, drawH);
  if (isNativeApp()) {
    const dataUri = doc.output('datauristring');
    void saveAndShareBase64File(
      fileName,
      dataUri,
      'ماہانہ قسط رپورٹ PDF',
      `QistNova ماہانہ رپورٹ — ${monthLabelUrdu}`
    );
    return fileName;
  }
  doc.save(fileName);
  return fileName;
}
