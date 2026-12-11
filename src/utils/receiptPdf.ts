import { jsPDF } from 'jspdf';
import { Customer } from '../data/seed';

export interface LedgerEntryRow {
  label: string;
  sublabel?: string;
  gave: number;
  got: number;
  balance: number;
}

const fmt = (n: number) => `Rs. ${Math.round(n).toLocaleString('en-US')}`;

export function buildCustomerLedger(c: Customer): {
  totalGave: number;
  totalGot: number;
  remaining: number;
  rows: LedgerEntryRow[];
} {
  const chronological: LedgerEntryRow[] = [];
  let running = c.total;

  chronological.push({
    label: 'دیا گیا حساب',
    sublabel: c.product || 'کل رقم',
    gave: c.total,
    got: 0,
    balance: running,
  });

  if (c.down > 0) {
    running = Math.max(0, running - c.down);
    chronological.push({
      label: 'ایڈوانس',
      gave: 0,
      got: c.down,
      balance: running,
    });
  }

  if (c.paid > 0) {
    running = Math.max(0, running - c.paid);
    chronological.push({
      label: 'پہلے کی وصولی',
      gave: 0,
      got: c.paid,
      balance: running,
    });
  }

  const paidEntries = c.pay.filter((p) => p.a > 0);
  paidEntries.forEach((p) => {
    running = Math.max(0, running - p.a);
    chronological.push({
      label: p.d,
      sublabel: 'ماہانہ قسط',
      gave: 0,
      got: p.a,
      balance: running,
    });
  });

  const totalGot = (c.down || 0) + (c.paid || 0) + paidEntries.reduce((a, p) => a + p.a, 0);
  const remaining = Math.max(0, c.total - totalGot);

  return {
    totalGave: c.total,
    totalGot,
    remaining,
    rows: [...chronological].reverse(),
  };
}

export function renderReceiptImage(c: Customer): {
  dataUrl: string;
  width: number;
  height: number;
} {
  const { totalGave, totalGot, remaining, rows } = buildCustomerLedger(c);
  const width = 840;
  const headerH = 310;
  const tableHeaderH = 60;
  const rowH = 104;
  const footerH = 72;
  const visibleRows = rows.slice(0, 20);
  const height = headerH + tableHeaderH + visibleRows.length * rowH + footerH;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { dataUrl: '', width, height };
  }

  // Page background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Top header block
  ctx.fillStyle = '#f6f5f1';
  ctx.fillRect(0, 0, width, 160);

  ctx.fillStyle = '#0f6e56';
  ctx.fillRect(0, 0, width, 10);

  ctx.fillStyle = '#1c1b18';
  ctx.font = '700 34px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('رسید کھاتہ', width - 36, 62);

  ctx.textAlign = 'left';
  ctx.fillText(c.name, 36, 62);

  ctx.fillStyle = '#6f6c64';
  ctx.font = '500 22px system-ui, -apple-system, "Segoe UI", sans-serif';
  const dateStr = new Date().toLocaleDateString('en-PK');
  ctx.fillText(`تاریخ: ${dateStr}`, 36, 102);

  ctx.textAlign = 'right';
  ctx.fillStyle = remaining > 0 ? '#b3261e' : '#0f6e56';
  ctx.font = '700 32px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.fillText(`بقایا: ${fmt(remaining)}`, width - 36, 110);

  // 3 Summary boxes (RTL order: right = کل دیا, middle = کل ملا, left = بقایا رقم)
  const boxY = 178;
  const boxH = 104;
  const gap = 14;
  const boxW = (width - 72 - gap * 2) / 3;

  const summaryBoxes = [
    {
      label: 'بقایا رقم',
      val: fmt(remaining),
      bg: remaining > 0 ? '#fdf2f2' : '#edf8f4',
      bd: remaining > 0 ? '#f2c6c4' : '#bce6d5',
      color: remaining > 0 ? '#b3261e' : '#0f6e56',
    },
    { label: 'کل ملا', val: fmt(totalGot), bg: '#edf8f4', bd: '#bce6d5', color: '#0f6e56' },
    { label: 'کل دیا', val: fmt(totalGave), bg: '#fdf2f2', bd: '#f2c6c4', color: '#b3261e' },
  ];

  summaryBoxes.forEach((b, i) => {
    const bx = 36 + i * (boxW + gap);
    ctx.fillStyle = b.bg;
    ctx.fillRect(bx, boxY, boxW, boxH);
    ctx.strokeStyle = b.bd;
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, boxY, boxW, boxH);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#55524a';
    ctx.font = '600 23px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.fillText(b.label, bx + boxW / 2, boxY + 38);

    ctx.fillStyle = b.color;
    ctx.font = '700 28px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.fillText(b.val, bx + boxW / 2, boxY + 80);
  });

  // Ledger table columns (Urdu RTL: ملا | دیا | تفصیل / تاریخ)
  const colMilaX = 36;
  const colMilaW = 180;
  const colDiyaX = colMilaX + colMilaW;
  const colDiyaW = 180;
  const colDetailX = colDiyaX + colDiyaW;
  const colDetailW = 408;

  // Table header
  const thY = headerH;
  ctx.fillStyle = '#efede6';
  ctx.fillRect(36, thY, width - 72, tableHeaderH);

  ctx.font = '700 24px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#0f6e56';
  ctx.fillText('ملا', colMilaX + colMilaW / 2, thY + 38);

  ctx.fillStyle = '#b3261e';
  ctx.fillText('دیا', colDiyaX + colDiyaW / 2, thY + 38);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#4f4c45';
  ctx.fillText('تفصیل / تاریخ', colDetailX + colDetailW - 14, thY + 38);

  // Table rows
  visibleRows.forEach((row, idx) => {
    const ry = thY + tableHeaderH + idx * rowH;

    // Row base
    ctx.fillStyle = idx % 2 === 0 ? '#ffffff' : '#faf9f6';
    ctx.fillRect(36, ry, width - 72, rowH);

    // Subtle red tint column for دیا
    ctx.fillStyle = '#fdf4f4';
    ctx.fillRect(colDiyaX, ry, colDiyaW, rowH);

    // Row border
    ctx.strokeStyle = '#e4e1d8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(36, ry + rowH);
    ctx.lineTo(width - 36, ry + rowH);
    ctx.stroke();

    // Left: ملا (You Got)
    if (row.got > 0) {
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0f6e56';
      ctx.font = '700 25px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.fillText(Math.round(row.got).toLocaleString('en-US'), colMilaX + colMilaW / 2, ry + 60);
    }

    // Middle: دیا (You Gave)
    if (row.gave > 0) {
      ctx.textAlign = 'center';
      ctx.fillStyle = '#b3261e';
      ctx.font = '700 25px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.fillText(Math.round(row.gave).toLocaleString('en-US'), colDiyaX + colDiyaW / 2, ry + 60);
    }

    // Right: تفصیل / تاریخ + بقایا badge
    const rightEdge = colDetailX + colDetailW - 14;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#1c1b18';
    ctx.font = '600 22px system-ui, -apple-system, "Segoe UI", sans-serif';
    const titleText = row.sublabel ? `${row.label} · ${row.sublabel}` : row.label;
    ctx.fillText(titleText.slice(0, 34), rightEdge, ry + 36);

    const badgeW = 220;
    ctx.fillStyle = '#f3eceb';
    ctx.fillRect(rightEdge - badgeW, ry + 52, badgeW, 34);
    ctx.fillStyle = '#8d2a23';
    ctx.font = '600 20px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.fillText(`بقایا: ${fmt(row.balance)}`, rightEdge - 10, ry + 76);
  });

  // Outer table border
  ctx.strokeStyle = '#d6d3c9';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, thY, width - 72, tableHeaderH + visibleRows.length * rowH);

  // Footer
  ctx.textAlign = 'center';
  ctx.fillStyle = '#7c786e';
  ctx.font = '500 20px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.fillText('QistNova · اردو کھاتہ رسید', width / 2, height - 26);

  return { dataUrl: canvas.toDataURL('image/png'), width, height };
}

function buildReceiptPdfDoc(c: Customer): { doc: jsPDF; fileName: string } {
  const { dataUrl, width, height } = renderReceiptImage(c);
  const safeName = c.name.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'Customer';
  const fileName = `Khata-${safeName}.pdf`;

  if (!dataUrl) {
    const { totalGave, totalGot, remaining } = buildCustomerLedger(c);
    const doc = new jsPDF({ unit: 'pt', format: 'a5' });
    doc.setFontSize(16);
    doc.text(`Qist Receipt - ${c.name}`, 36, 48);
    doc.setFontSize(12);
    doc.text(`Diya: ${fmt(totalGave)}`, 36, 90);
    doc.text(`Mila: ${fmt(totalGot)}`, 36, 115);
    doc.text(`Baqaya: ${fmt(remaining)}`, 36, 140);
    return { doc, fileName };
  }

  const pageWidth = 420;
  const margin = 14;
  const drawW = pageWidth - margin * 2;
  const drawH = (height / width) * drawW;
  const pageHeight = Math.max(595, drawH + margin * 2);

  const doc = new jsPDF({
    unit: 'pt',
    format: [pageWidth, pageHeight],
  });
  doc.addImage(dataUrl, 'PNG', margin, margin, drawW, drawH);
  return { doc, fileName };
}

export function createReceiptPdfFile(c: Customer): { file: File; fileName: string } {
  const { doc, fileName } = buildReceiptPdfDoc(c);
  const blob = doc.output('blob');
  const file = new File([blob], fileName, { type: 'application/pdf' });
  return { file, fileName };
}

export function getReceiptPdfBase64(c: Customer): { base64: string; fileName: string } {
  const { doc, fileName } = buildReceiptPdfDoc(c);
  const dataUri = doc.output('datauristring');
  const base64 = dataUri.includes(',') ? dataUri.split(',')[1] : dataUri;
  return { base64, fileName };
}

export function downloadReceiptPdf(c: Customer): string {
  const { doc, fileName } = buildReceiptPdfDoc(c);
  doc.save(fileName);
  return fileName;
}
