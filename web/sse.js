// Pure SSE parser (no browser/CDN deps so node tests can import it).
// parseSSE(chunk, carry) -> { events, carry }
export function parseSSE(chunk, carry = '') {
  const buf = (carry + chunk).replace(/\r\n/g, '\n');
  const parts = buf.split('\n\n');
  const rest = parts.pop(); // incomplete trailing event
  const events = [];
  for (const block of parts) {
    const data = [];
    for (const line of block.split('\n')) {
      if (line === '' || line.startsWith(':')) continue;
      if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    if (!data.length) continue;
    try {
      events.push(JSON.parse(data.join('\n')));
    } catch {
      /* skip malformed event */
    }
  }
  return { events, carry: rest };
}
