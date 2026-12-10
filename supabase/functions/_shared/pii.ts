const MASK = '[가림]';

// Order matters: most specific first.
const PATTERNS: RegExp[] = [
  // 주민등록번호: 6 digits - 7 digits
  /(?<!\d)\d{6}-\d{7}(?!\d)/g,
  // email
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g,
  // Korean mobile (010 etc.), with or without hyphens/spaces
  /(?<!\d)01[016789][-\s]?\d{3,4}[-\s]?\d{4}(?!\d)/g,
  // Korean landline (02 or 0xx)
  /(?<!\d)0(?:2|[3-6]\d)[-\s]?\d{3,4}[-\s]?\d{4}(?!\d)/g,
  // road-name address: name + optional digits + 로/길, then a building number
  // (number must not be followed by a Korean unit like 도/번/개)
  /[가-힣]{2,}\d*[로길]\s*\d+(?:-\d+)?(?![\d가-힣])/g,
];

export function maskPII(text: string): { text: string; found: boolean } {
  let out = text;
  let found = false;
  for (const re of PATTERNS) {
    out = out.replace(re, () => {
      found = true;
      return MASK;
    });
  }
  return { text: out, found };
}
