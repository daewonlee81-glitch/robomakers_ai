// Model ID -> display name for the "answered by" line under AI replies.
// Empty string means "show nothing".
export function modelLabel(id) {
  if (!id || typeof id !== 'string') return '';
  const m = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(id);
  if (!m) return id;
  return `Claude ${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}`;
}
