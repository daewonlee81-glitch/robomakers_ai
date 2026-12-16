import test from 'node:test';
import assert from 'node:assert/strict';
import {
  esc, parseBlocks, renderMessage, MAX_CHARS, TOO_LONG, lengthState, remainingText, convTitle, sendKey,
} from '../robot/render.js';

const noTags = (html, allowed) => {
  const tags = [...html.matchAll(/<\/?([a-z0-9]+)/gi)].map((m) => m[1].toLowerCase());
  for (const t of tags) assert.ok(allowed.includes(t), `unexpected <${t}> in ${html}`);
};
const ALLOWED = ['div', 'span', 'pre', 'code', 'button', 'strong', 'br', 'p'];

test('esc escapes html metacharacters and quotes', () => {
  assert.equal(esc(`<a href="x">&'</a>`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
});

test('plain text: line breaks and bold only', () => {
  const h = renderMessage('안녕\n**굵게** 글');
  assert.match(h, /안녕<br>/);
  assert.match(h, /<strong>굵게<\/strong> 글/);
});

test('unclosed bold stays literal', () => {
  assert.doesNotMatch(renderMessage('**abc'), /<strong>/);
});

test('XSS: img onerror and script come out inert', () => {
  for (const p of ['<img src=x onerror=alert(1)>', '<script>alert(1)</script>', '"><svg onload=alert(1)>']) {
    const h = renderMessage(p);
    noTags(h, ALLOWED);
    assert.doesNotMatch(h, /<img|<script|<svg/i);
    const hc = renderMessage('```js\n' + p + '\n```');
    noTags(hc, ALLOWED);
    assert.doesNotMatch(hc, /<img|<script|<svg/i);
  }
});

test('XSS: </code><script> inside a code block stays escaped', () => {
  const h = renderMessage('```\n</code></pre><script>alert(1)</script>\n```');
  assert.doesNotMatch(h, /<script/i);
  assert.match(h, /&lt;\/code&gt;&lt;\/pre&gt;&lt;script&gt;/);
});

test('XSS: bold wrapping cannot smuggle attributes', () => {
  const h = renderMessage('**<b onclick=x>hi</b>**');
  assert.doesNotMatch(h, /<b /);
  noTags(h, ALLOWED);
});

test('language label is sanitised', () => {
  const h = renderMessage('```"><img src=x onerror=1>\nx\n```');
  assert.doesNotMatch(h, /<img/);
});

test('fenced block: lang, one span per line, copy button', () => {
  const h = renderMessage('앞\n```python\nprint(1)\nx = 2\n```\n뒤');
  assert.match(h, /class="code"/);
  assert.match(h, /python/);
  assert.equal((h.match(/class="cl"/g) || []).length, 2);
  assert.match(h, /<button type="button" class="copy">복사<\/button>/);
  assert.match(h, /앞/);
  assert.match(h, /뒤/);
});

test('code text is preserved verbatim (copy source = textContent)', () => {
  const [code] = parseBlocks('```c\na < b\n  indent\n```');
  assert.deepEqual(code, { type: 'code', lang: 'c', code: 'a < b\n  indent', open: false });
});

test('unclosed fence while streaming renders an open code block', () => {
  const h = renderMessage('설명\n```python\nprint(');
  assert.match(h, /class="code open"/);
  assert.match(h, /print\(/);
  assert.doesNotMatch(h, /<script/);
  const segs = parseBlocks('```python\nprint(');
  assert.equal(segs[0].open, true);
});

test('backtick edge cases', () => {
  // inline triple backticks are not a fence
  assert.equal(parseBlocks('a ```not a fence``` b').length, 1);
  // four backticks / fence with trailing text on closing line stay inside the block
  const segs = parseBlocks('```\nx\n```y\n```');
  assert.equal(segs[0].type, 'code');
  assert.equal(segs[0].code, 'x\n```y');
  // lone opening fence at end
  const s2 = parseBlocks('hi\n```');
  assert.equal(s2[1].open, true);
  assert.equal(s2[1].code, '');
  // empty string
  assert.equal(renderMessage(''), '');
  // two blocks
  assert.equal(parseBlocks('```a\n1\n```\n```b\n2\n```').filter((s) => s.type === 'code').length, 2);
});

test('lengthState blocks above MAX_CHARS with server wording', () => {
  assert.equal(MAX_CHARS, 12000);
  assert.equal(TOO_LONG, '글이 너무 길어요. 문제가 있는 부분만 붙여 주세요.');
  assert.deepEqual(lengthState('a'.repeat(12000)), { n: 12000, over: false, empty: false, label: '12,000 / 12,000' });
  assert.equal(lengthState('a'.repeat(12001)).over, true);
  assert.equal(lengthState('   \n').empty, true);
});

test('remainingText', () => {
  assert.equal(remainingText(undefined), '오늘 남은 횟수: —');
  assert.equal(remainingText({ robot_chat: 59, robot_code: 15, invent: 3 }), '오늘 남은 횟수: 질문 59 · 코드 15');
  assert.equal(remainingText({ robot_chat: 'x' }), '오늘 남은 횟수: —');
});

test('convTitle falls back', () => {
  assert.equal(convTitle({ title: '  라인트레이서 ' }), '라인트레이서');
  assert.equal(convTitle({ title: null }), '새 대화');
});

test('sendKey: only Ctrl/Cmd+Enter sends, not during IME composition', () => {
  assert.equal(sendKey({ key: 'Enter', ctrlKey: true }), true);
  assert.equal(sendKey({ key: 'Enter', metaKey: true }), true);
  assert.equal(sendKey({ key: 'Enter' }), false);
  assert.equal(sendKey({ key: 'Enter', ctrlKey: true, isComposing: true }), false);
  assert.equal(sendKey({ key: 'a', ctrlKey: true }), false);
});

test('queryPrefill', async () => {
  const { queryPrefill, PREFILL_MAX } = await import('../robot/render.js');
  assert.equal(PREFILL_MAX, 200);
  assert.equal(queryPrefill('?q=%5B%EC%8B%9C%5D%20'), '[시] ');
  assert.equal(queryPrefill('?q=' + 'ㄱ'.repeat(300)), 'ㄱ'.repeat(200));
  assert.equal(queryPrefill('?q=%20%20abc'), 'abc');
  assert.equal(queryPrefill(''), '');
  assert.equal(queryPrefill('?x=1'), '');
});
