// 작품 제출: 순수 규칙. DB(0004_submissions.sql)의 검사와 같은 값을 쓴다.
export const ALLOWED_EXT = ['hwp', 'hwpx', 'pdf', 'docx', 'pptx', 'jpg', 'jpeg', 'png', 'py', 'ino', 'llsp3', 'sb3'];
export const MAX_BYTES = 20971520;
export const MAX_FILES = 20;
export const E_FORMAT = '이 파일 형식은 올릴 수 없어요';
export const E_SIZE = '20MB보다 큰 파일은 올릴 수 없어요';
export const E_COUNT = '파일은 20개까지 올릴 수 있어요. 필요 없는 파일을 지워 주세요';
export const E_CONSENT = '보호자 동의서를 받은 뒤에 올릴 수 있어요. 강사님께 말씀해 주세요';
export const BAD_NAME = '파일 이름에 쓸 수 없는 글자가 있어요. 이름을 바꿔서 올려 주세요';

// 제어문자(C0·DEL·C1), 방향 조작 문자, / \ — DB의 submissions_file_name_safe_check와 같다.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩/\\]/;

export function extOf(name) {
  const s = String(name ?? '');
  const i = s.lastIndexOf('.');
  return i < 0 ? '' : s.slice(i + 1).toLowerCase();
}

export function checkFile({ name, size }, count) {
  const n = String(name ?? '');
  if (!ALLOWED_EXT.includes(extOf(n))) return E_FORMAT;
  if (n.length < 1 || n.length > 200 || UNSAFE.test(n)) return BAD_NAME;
  if (size > MAX_BYTES) return E_SIZE;
  if (count >= MAX_FILES) return E_COUNT;
  return '';
}

export function formatSize(bytes) {
  const b = Number(bytes) || 0;
  if (b >= 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)}MB`;
  return `${Math.round(b / 1024)}KB`;
}

export function formatDate(iso) {
  const d = new Date(new Date(iso).getTime() + 9 * 3600 * 1000); // KST
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
}
