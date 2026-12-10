// createSupabaseDb budget-alert methods against a fake PostgREST (no network).
import { assertEquals } from 'jsr:@std/assert@1';
import { createSupabaseDb } from './db.ts';

type Call = { method: string; path: string; body: unknown };

function fakeRest(current: string | null, rpcResult: boolean) {
  const calls: Call[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    const text = req.method === 'GET' || req.method === 'HEAD' ? '' : await req.text();
    calls.push({ method: req.method, path: url.pathname, body: text ? JSON.parse(text) : null });
    if (url.pathname === '/rest/v1/settings' && req.method === 'GET') {
      const row = { value: { monthly_budget_usd: 40, budget_alert_sent_month: current } };
      const single = (req.headers.get('accept') ?? '').includes('vnd.pgrst.object');
      return Response.json(single ? row : [row]);
    }
    if (url.pathname === '/rest/v1/rpc/set_budget_alert_month') return Response.json(rpcResult);
    return new Response(JSON.stringify({ message: `unexpected ${req.method} ${url.pathname}` }), { status: 500 });
  };
  const db = createSupabaseDb('https://example.supabase.co', 'service-key', { fetch: fetch as typeof globalThis.fetch });
  const rpcs = () => calls.filter((c) => c.path === '/rest/v1/rpc/set_budget_alert_month').map((c) => c.body);
  const writes = () => calls.filter((c) => c.method === 'PATCH' || (c.method === 'POST' && c.path === '/rest/v1/settings'));
  return { db, rpcs, writes };
}

Deno.test('claimBudgetAlert: atomic CAS via set_budget_alert_month(month, current)', async () => {
  const { db, rpcs, writes } = fakeRest('2026-11', true);
  assertEquals(await db.claimBudgetAlert('2026-12'), true);
  assertEquals(rpcs(), [{ p_month: '2026-12', p_expected: '2026-11' }]);
  assertEquals(writes(), []); // never rewrites the whole settings value
});

Deno.test('claimBudgetAlert: null current value is passed as null', async () => {
  const { db, rpcs } = fakeRest(null, true);
  assertEquals(await db.claimBudgetAlert('2026-12'), true);
  assertEquals(rpcs(), [{ p_month: '2026-12', p_expected: null }]);
});

Deno.test('claimBudgetAlert: lost race (rpc false) → false', async () => {
  const { db } = fakeRest('2026-11', false);
  assertEquals(await db.claimBudgetAlert('2026-12'), false);
});

Deno.test('claimBudgetAlert: already this month → false without a write', async () => {
  const { db, rpcs } = fakeRest('2026-12', true);
  assertEquals(await db.claimBudgetAlert('2026-12'), false);
  assertEquals(rpcs(), []);
});

Deno.test('releaseBudgetAlert: CAS back to prev only if still month', async () => {
  const { db, rpcs, writes } = fakeRest('2026-12', true);
  await db.releaseBudgetAlert('2026-12', null);
  assertEquals(rpcs(), [{ p_month: null, p_expected: '2026-12' }]);
  assertEquals(writes(), []);
});
