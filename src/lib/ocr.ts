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

function dateForVisit(text: string): string | undefined {
  const eligible = text.split(/\r?\n/).filter((line) => !/(ngay sinh|sinh ngay|date of birth|\bdob\b|bao hiem|het han|tai kham|hen kham)/i.test(normalizeMedicalText(line)));
  const labeled = labeledDate(eligible.join('\n'), ['ngay kham', 'ngay kham benh', 'ngay tiep nhan', 'ngay xet nghiem', 'ngay lap', 'ngay dieu tri']);
  if (labeled) return labeled;
  const signatureIndex = eligible.findIndex((line) => /bac si|chu ky|signature/i.test(normalizeMedicalText(line)));
  if (signatureIndex >= 0) {
    const date = extractDate(eligible[signatureIndex]) ?? (signatureIndex > 0 ? (extractDate(eligible[signatureIndex - 1]) ?? extractDate(normalizeMedicalText(eligible[signatureIndex - 1]))) : undefined);
    if (date) return date;
  }
  const longLines = eligible.filter((line) => /ngay\s+\d{1,2}\s+thang\s+\d{1,2}\s+nam\s+\d{4}/i.test(normalizeMedicalText(line)));
  for (const line of longLines) {
    if (/tai kham|hen kham/i.test(normalizeMedicalText(line))) continue;
    const date = extractDate(line) ?? extractDate(normalizeMedicalText(line));
    if (date) return date;
  }
}

function extractSection(text: string, start: RegExp, stop: RegExp): string | undefined {
  const lines = text.split(/\r?\n/);
  const startIndex = lines.findIndex((line) => start.test(normalizeMedicalText(line)));
  if (startIndex < 0) return;
  const firstLine = lines[startIndex];
  const colon = firstLine.search(/[:：]/);
  const output = colon >= 0 ? [firstLine.slice(colon + 1).trim()] : [];
  for (let i = startIndex + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    const norm = normalizeMedicalText(line);
    if (stop.test(norm) || /^(?:thuoc|medication|ngay kham|ngay xet nghiem|ngay lap)(?:\s|$)/.test(norm)) break;
    if (line) output.push(line);
  }
  const value = output.join('\n').trim();
  return value || undefined;
}

function findFacility(text: string): string | undefined {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    const normalized = normalizeMedicalText(trimmed);
    if (!/(benh vien|phong kham|trung tam y te)/i.test(normalized) || /^(dia chi|co so y te|address)\b/.test(normalized)) continue;
    let value = trimmed.replace(/^.*?((?:PHÒNG KHÁM|PHONG KHAM|BỆNH VIỆN|BENH VIEN|TRUNG TÂM Y TẾ|TRUNG TAM Y TE).*)$/i, '$1').replace(/\s+(?:Ph[oò]ng|phdns|p8)\b.*$/i, '').replace(/\s+\d{3,4}\s*-\s*\d{3,4}\b.*$/i, '').replace(/\s+(?:Địa chỉ|Dia chi|Address|ĐT|Điện thoại|Dien thoai|Tel)\s*[:：].*$/i, '').trim();
    value = value.replace(/^(?:Bệnh viện|Phòng khám|Trung tâm y tế)\s*[:：]\s*/i, '');
    if (/^(?:địa chỉ|dia chi|address)\b/i.test(normalizeMedicalText(value))) continue;
    return value || undefined;
  }
  const labeled = labeledValue(text, ['co so y te', 'benh vien', 'phong kham', 'facility', 'ten don vi']);
  return labeled?.replace(/^(?:cơ sở y tế|bệnh viện|phòng khám|facility|tên đơn vị)\s*[:：-]?\s*/i, '').trim();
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
  const visit = dateForVisit(text);
  const followUpDate = labeledDate(text, ['tai kham', 'hen kham', 'hen tai kham', 'ngay tai kham']);
  let type: string | undefined;
  if (/toa thuoc|don thuoc|prescription/.test(normalized)) type = 'Toa thuốc';
  else if (/ket qua xet nghiem|phieu xet nghiem|xet nghiem|laboratory/.test(normalized)) type = 'Xét nghiệm';
  else if (/phieu kham|giay kham|kham benh|chan doan/.test(normalized)) type = 'Khám bệnh';
  const facility = findFacility(text);
  const diagnosis = extractSection(text, /^(?:cdxd|chan doan xac dinh|chan doan)\b/, /^(?:\d+[.)]?\s|cong khoan|loi dan|ngay tai kham|tai kham)/) ?? labeledValue(text, ['chan doan', 'benh ly', 'diagnosis', 'ket luan']);
  const medicationStart = /^(?:\d+[.)]?\s*\S|thuoc\s*[:：])/;
  const medicationStop = /^(?:cong khoan|loi dan|ngay tai kham|tai kham|ngay\s+\d{1,2}\s+thang\s+\d{1,2}\s+nam\s+\d{4}|bac si|ky ten)/;
  const medicationLines: string[] = [];
  let inMedication = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim(), norm = normalizeMedicalText(line);
    if (medicationStop.test(norm)) { if (inMedication) break; continue; }
    if (medicationStart.test(norm)) inMedication = true;
    if (inMedication && line) medicationLines.push(line);
  }
  const medication = medicationLines.length ? medicationLines.join('\n') : labeledValue(text, ['thuoc dieu tri', 'thuoc', 'medication']);
  const flat = text.replace(/\s+/g, ' ');
  const inlineDiagnosis = flat.match(/CDXD\s*[:：]\s*(.+?)\s+(?:\|\s*)?1\s*[.)]\s+/i)?.[1]?.trim();
  const inlineMedication = flat.match(/(?:^|\s)(1\s*[.)]\s+.+?)(?=\s+Ng[aà]y\s+\d{1,2}\s+th|\s+C[oộ]ng\s+kho|$)/i)?.[1]?.trim();
  const finalDiagnosis = diagnosis ?? inlineDiagnosis;
  const finalMedication = medicationLines.length >= 2 ? medication : (inlineMedication ?? medication);
  if (!type && (medicationLines.length >= 2 || inlineMedication)) type = 'Toa thuốc';
  const populated = [memberId, type, visit, facility, finalDiagnosis, finalMedication, followUpDate].filter(Boolean).length;
  return { memberId, type, date: visit, facility, diagnosis: finalDiagnosis, medication: finalMedication, followUpDate, confidence: populated >= 4 ? 'high' : populated >= 2 ? 'medium' : 'low' };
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
      const page = await pdf.getPage(pageNum), base = page.getViewport({ scale: 2 });
      const scale = Math.min(1, 8192 / base.width, 8192 / base.height, Math.sqrt(40_000_000 / (base.width * base.height)));
      const viewport = page.getViewport({ scale: 2 * scale });
      const canvas = document.createElement('canvas'); canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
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
  const worker = await createWorker('vie', 1, {
    workerPath: 'https://cdn.jsdelivr.net/npm/tesseract.js@v6.0.1/dist/worker.min.js',
    corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@v6.1.2',
    logger: (event) => { if (event.status === 'recognizing text') progress(`Đang nhận dạng… ${Math.round((event.progress ?? 0) * 100)}%`); },
  });
  try {
    let text = '';
    await worker.setParameters({ tessedit_pageseg_mode: '3' as import('tesseract.js').PSM });
    for (const item of Array.isArray(source) ? source : [source]) text += (await worker.recognize(await preprocess(item))).data.text + '\n';
    return text;
  } finally { await worker.terminate(); }
}

async function preprocess(source: File | HTMLCanvasElement): Promise<HTMLCanvasElement | File> {
  const canvas = document.createElement('canvas');
  let width: number, height: number;
  if (source instanceof HTMLCanvasElement) { width = source.width; height = source.height; }
  else {
    let bitmap: ImageBitmap;
    try { bitmap = await createImageBitmap(source); } catch { return source; }
    width = bitmap.width; height = bitmap.height;
    canvas.width = width; canvas.height = height;
    const imageContext = canvas.getContext('2d', { willReadFrequently: true });
    if (!imageContext) { bitmap.close(); return source; }
    imageContext.drawImage(bitmap, 0, 0); bitmap.close();
  }
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return source;
  if (source instanceof HTMLCanvasElement) ctx.drawImage(source, 0, 0);
  const image = ctx.getImageData(0, 0, width, height);
  for (let i = 0; i < image.data.length; i += 4) {
    const alpha = image.data[i + 3] / 255;
    const gray = 0.299 * image.data[i] + 0.587 * image.data[i + 1] + 0.114 * image.data[i + 2];
    const contrasted = Math.round(alpha * gray + (1 - alpha) * 255);
    image.data[i] = image.data[i + 1] = image.data[i + 2] = contrasted; image.data[i + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}
