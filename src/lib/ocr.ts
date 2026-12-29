import type { Member } from '../types';

export interface OcrFields {
  memberId?: string;
  type?: string;
  date?: string;
  facility?: string;
  diagnosis?: string;
  medication?: string;
  followUpDate?: string;
  confidence: 'high' | 'medium' | 'low';
}

export function normalizeMedicalText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLocaleLowerCase('vi-VN').replace(/[^a-z0-9]+/g, ' ').trim();
}

function dateValue(day: string, month: string, year: string): string | undefined {
  const d = Number(day), m = Number(month), y = Number(year);
  if (d < 1 || d > 31 || m < 1 || m > 12 || y < 1900 || y > 2200) return;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCDate() !== d || dt.getUTCMonth() !== m - 1) return;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function extractDate(text: string): string | undefined {
  const numeric = text.match(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})\b/);
  if (numeric) return dateValue(numeric[1], numeric[2], numeric[3]);
  const long = text.match(/\bngay\s+(\d{1,2})\s+thang\s+(\d{1,2})\s+nam\s+(\d{4})\b/i);
  return long ? dateValue(long[1], long[2], long[3]) : undefined;
}

function labeledValue(text: string, labels: string[]): string | undefined {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const label of labels) {
      const normalized = normalizeMedicalText(line);
      const pattern = new RegExp(`^${label}(?:\\s*[:：-]\\s*|\\s+)(.*)$`, 'i');
      const match = normalized.match(pattern);
      if (match) {
        // Keep original accents by slicing after the label in the source line.
        const colon = line.search(/[:：-]/);
        const value = colon >= 0 ? line.slice(colon + 1).trim() : line.split(/\s+/).slice(label.split(' ').length).join(' ').trim();
        if (value) return value;
        if (lines[i + 1] && !/^[\d\/. -]+$/.test(lines[i + 1])) return lines[i + 1];
      }
    }
  }
  return;
}

function labeledDate(text: string, labels: string[]): string | undefined {
  for (const line of text.split(/\r?\n/)) {
    const normalized = normalizeMedicalText(line);
    if (!labels.some((label) => normalized.includes(label))) continue;
    const date = extractDate(line) ?? extractDate(normalized);
    if (date) return date;
  }
  return;
}

export function parseMedicalText(text: string, members: Member[] = []): OcrFields {
  const normalized = normalizeMedicalText(text);
  let memberId: string | undefined;
  for (const member of members) {
    const name = normalizeMedicalText(member.name);
    const nameMatch = name.length >= 4 && normalized.includes(name);
    let dobMatch = false;
    if (member.dateOfBirth) {
      const [year, month, day] = member.dateOfBirth.split('-');
      const forms = [`${day}/${month}/${year}`, `${day}-${month}-${year}`, `${day} tháng ${Number(month)} năm ${year}`].map(normalizeMedicalText);
      dobMatch = forms.some((form) => normalized.includes(form));
    }
    if (nameMatch || dobMatch) { memberId = member.id; break; }
  }
  const dobSpans = [...text.matchAll(/(?:ngay sinh|sinh ngay|date of birth|dob)\s*[:：-]?\s*(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4})/gi)].map((m) => m[1]);
  const dateLines = text.split(/\r?\n/).filter((line) => !/(ngay sinh|sinh ngay|date of birth|\bdob\b)/i.test(normalizeMedicalText(line)));
  const visit = labeledDate(dateLines.join('\n'), ['ngay kham', 'ngay kham benh', 'ngay tiep nhan', 'ngay xet nghiem', 'ngay lap', 'ngay dieu tri']);
  const followUpDate = labeledDate(text, ['tai kham', 'hen kham', 'hen tai kham', 'ngay tai kham']);
  let type: string | undefined;
  if (/toa thuoc|don thuoc|prescription/.test(normalized)) type = 'Toa thuốc';
  else if (/ket qua xet nghiem|phieu xet nghiem|xet nghiem|laboratory/.test(normalized)) type = 'Xét nghiệm';
  else if (/phieu kham|giay kham|kham benh|chan doan/.test(normalized)) type = 'Khám bệnh';
  const facility = labeledValue(text, ['co so y te', 'benh vien', 'phong kham', 'facility', 'ten don vi']);
  const diagnosis = labeledValue(text, ['chan doan', 'benh ly', 'diagnosis', 'ket luan']);
  const medication = labeledValue(text, ['thuoc', 'thuoc dieu tri', 'don thuoc', 'medication', 'chinh']);
  const populated = [memberId, type, visit, facility, diagnosis, medication, followUpDate].filter(Boolean).length;
  return { memberId, type, date: visit, facility, diagnosis, medication, followUpDate, confidence: populated >= 4 ? 'high' : populated >= 2 ? 'medium' : 'low' };
}

export async function readDocument(file: File, progress: (message: string) => void): Promise<string> {
  if (file.size > 8 * 1024 * 1024) throw new Error('Tệp lớn hơn giới hạn 8 MB.');
  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    progress('Đang đọc văn bản có sẵn trong PDF…');
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    let text = '';
    for (let pageNum = 1; pageNum <= Math.min(pdf.numPages, 3); pageNum++) {
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      text += content.items.map((item) => 'str' in item ? item.str : '').join(' ') + '\n';
    }
    if (text.replace(/\s/g, '').length >= 80) return text;
    progress('PDF ít văn bản; đang chuyển tối đa 3 trang thành ảnh…');
    const canvases: HTMLCanvasElement[] = [];
    for (let pageNum = 1; pageNum <= Math.min(pdf.numPages, 3); pageNum++) {
      const page = await pdf.getPage(pageNum), viewport = page.getViewport({ scale: 1.6 });
      const canvas = document.createElement('canvas'); canvas.width = viewport.width; canvas.height = viewport.height;
      await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise; canvases.push(canvas);
    }
    return runTesseract(canvases, progress);
  }
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name)) throw new Error('Chỉ hỗ trợ JPG, PNG, WebP và PDF.');
  return runTesseract(file, progress);
}

async function runTesseract(source: File | HTMLCanvasElement[], progress: (message: string) => void): Promise<string> {
  progress('Đang tải bộ nhận dạng tiếng Việt trên thiết bị (lần đầu có thể cần mạng)…');
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('vie+eng', 1, {
    workerPath: 'https://cdn.jsdelivr.net/npm/tesseract.js@v6.0.1/dist/worker.min.js',
    corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@v6.1.2',
    langPath: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data',
    logger: (event) => { if (event.status === 'recognizing text') progress(`Đang nhận dạng… ${Math.round((event.progress ?? 0) * 100)}%`); },
  });
  try {
    let text = '';
    for (const item of Array.isArray(source) ? source : [source]) text += (await worker.recognize(item)).data.text + '\n';
    return text;
  } finally { await worker.terminate(); }
}
