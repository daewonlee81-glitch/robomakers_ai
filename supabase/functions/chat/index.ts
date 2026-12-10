// Supabase Edge Function `chat` (deployed with verify_jwt = true). Wires the real
// dependencies into the handler; all logic lives in handler.ts.
import { callMessage, streamMessage } from '../_shared/anthropic.ts';
import { createSupabaseDb } from '../_shared/db.ts';
import { moderate } from '../_shared/moderation.ts';
import { notifyTeacher } from '../_shared/telegram.ts';
import { createHandler } from './handler.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const url = Deno.env.get('SUPABASE_URL');
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
if (!url || !serviceKey) throw new Error('chat: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing');

const handler = createHandler({
  db: createSupabaseDb(url, serviceKey),
  streamMessage,
  callMessage,
  moderate,
  notify: notifyTeacher,
  now: () => new Date(),
  waitUntil: (p) => {
    const guarded = p.catch((e) => console.error(`chat: background task failed: ${(e as Error)?.message ?? e}`));
    if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(guarded);
  },
});

Deno.serve(handler);
