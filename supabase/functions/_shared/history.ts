export type HistMsg = { role: 'user' | 'assistant'; content: string };

export function buildHistory(
  summary: string | null,
  recent: HistMsg[],
  userText: string,
): HistMsg[] {
  const msgs: HistMsg[] = recent.slice(-10).map((m) => ({ ...m }));
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  msgs.push({ role: 'user', content: userText });
  if (summary && summary.trim()) {
    msgs[0] = { ...msgs[0], content: `지난 대화 요약: ${summary}\n\n${msgs[0].content}` };
  }
  return msgs;
}

export function needsSummary(total: number, summarizedUpto: number): boolean {
  return total - summarizedUpto > 20;
}
