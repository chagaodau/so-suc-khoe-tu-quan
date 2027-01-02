import type { Member } from '../types';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
export const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface GeminiFields {
  patientName: string;
  dateOfBirth: string;
  documentType: string;
  visitDate: string;
  facility: string;
  diagnosis: string;
  medication: string;
  followUpDate: string;
  rawText?: string;
}

export function buildGeminiRequest(file: File, base64: string) {
  const extensionMime: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' };
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mimeType = file.type || extensionMime[extension] || '';
  if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(mimeType)) throw new Error('Chỉ hỗ trợ JPG, PNG, WebP hoặc PDF.');
  if (file.size > 8 * 1024 * 1024) throw new Error('Chứng từ lớn hơn 8 MB.');
  return {
    contents: [{ parts: [
      { text: 'Đọc chứng từ y tế trong tệp đính kèm. Chỉ trích xuất thông tin nhìn thấy rõ, không suy đoán hoặc bịa. Trả về các chuỗi rỗng khi không có/không rõ. Phân biệt ngày sinh, hạn bảo hiểm, ngày khám/ký và ngày tái khám. facility chỉ là tên cơ sở, bỏ địa chỉ, điện thoại và phòng. diagnosis gồm mã ICD nếu có. medication là đầy đủ danh sách thuốc được đánh số, gồm liều, số lượng và cách dùng, giữ từng thuốc trên một dòng; loại bỏ Cộng khoản/lời dặn trừ khi đó là chỉ dẫn của thuốc. Hãy kiểm tra mọi trang, đặc biệt trang cuối, để tìm nhãn Ngày tái khám kèm thứ/ngày/tháng/năm và chuyển thành YYYY-MM-DD; không nhầm với lời dặn tái khám khi triệu chứng không giảm. visitDate là ngày khám hoặc ngày ký đơn, không dùng ngày hiện tại. rawText ngắn và tùy chọn.' },
      { inline_data: { mime_type: mimeType, data: base64 } },
    ] }],
    generationConfig: {
      thinkingConfig: { thinkingLevel: 'low' },
      maxOutputTokens: 4096,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          patientName: { type: 'STRING' }, dateOfBirth: { type: 'STRING' }, documentType: { type: 'STRING' },
          visitDate: { type: 'STRING' }, facility: { type: 'STRING' }, diagnosis: { type: 'STRING' },
          medication: { type: 'STRING' }, followUpDate: { type: 'STRING' }, rawText: { type: 'STRING' },
        },
        required: ['patientName', 'dateOfBirth', 'documentType', 'visitDate', 'facility', 'diagnosis', 'medication', 'followUpDate'],
      },
    },
  };
}

function cleanString(value: unknown, maxLength = 12000): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function validDate(value: unknown): string {
  const date = cleanString(value, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : '';
}

export function parseGeminiResponse(response: unknown): GeminiFields {
  const body = response as { candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }> };
  const text = body?.candidates?.[0]?.content?.parts?.map((part) => typeof part.text === 'string' ? part.text : '').join('') ?? '';
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('Gemini trả về JSON không hợp lệ.'); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Gemini trả về dữ liệu không đúng cấu trúc.');
  const value = raw as Record<string, unknown>;
  return {
    patientName: cleanString(value.patientName, 200), dateOfBirth: validDate(value.dateOfBirth),
    documentType: cleanString(value.documentType, 200), visitDate: validDate(value.visitDate),
    facility: cleanString(value.facility, 300), diagnosis: cleanString(value.diagnosis),
    medication: cleanString(value.medication), followUpDate: validDate(value.followUpDate), rawText: cleanString(value.rawText, 3000),
  };
}

function normalize(value: string) { return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
export function suggestGeminiMember(fields: Pick<GeminiFields, 'patientName' | 'dateOfBirth'>, members: Member[]): string {
  const name = normalize(fields.patientName);
  const candidates = members.filter((member) => (name && normalize(member.name) === name) || (fields.dateOfBirth && member.dateOfBirth === fields.dateOfBirth));
  return candidates.length === 1 ? candidates[0].id : '';
}

export function suggestGeminiMemberCandidates(fields: Pick<GeminiFields, 'patientName' | 'dateOfBirth'>, members: Member[]): string[] {
  const name = normalize(fields.patientName);
  return members.filter((member) => (name && normalize(member.name) === name) || (fields.dateOfBirth && member.dateOfBirth === fields.dateOfBirth)).map((member) => member.id);
}

export function mapGeminiFields(fields: GeminiFields) {
  return {
    type: fields.documentType,
    date: fields.visitDate,
    facility: fields.facility,
    diagnosis: fields.diagnosis,
    medication: fields.medication,
    followUpDate: fields.followUpDate,
  };
}

export async function requestGemini(file: File, apiKey: string, model: string): Promise<GeminiFields> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('Không đọc được tệp.')); reader.readAsDataURL(file);
  });
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const payload = buildGeminiRequest(file, base64);
  const models = [...new Set([model, ...GEMINI_FALLBACK_MODELS])];
  let lastError: Error | null = null;
  for (const currentModel of models) {
    let response: Response;
    try {
      response = await fetch(`${GEMINI_API_BASE}/${encodeURIComponent(currentModel)}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, body: JSON.stringify(payload),
        signal: AbortSignal.timeout(90_000),
      });
    } catch (error) {
      lastError = error instanceof DOMException && error.name === 'TimeoutError'
        ? new Error(`Gemini ${currentModel} chưa phản hồi sau 90 giây.`)
        : new Error(`Không kết nối được tới Gemini ${currentModel}.`);
      continue;
    }
    if (response.ok) return parseGeminiResponse(await response.json());
    let detail = '';
    try { detail = cleanString((await response.json())?.error?.message, 300); } catch { /* ignore invalid error response */ }
    lastError = new Error(`Gemini ${currentModel} HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
    if (![429, 500, 502, 503, 504].includes(response.status)) throw lastError;
  }
  throw lastError ?? new Error('Gemini không phản hồi. Hãy thử lại.');
}
