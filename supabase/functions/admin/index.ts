// Supabase Edge Function `admin` (deployed with verify_jwt = true). Teacher-only account
// management; wires the real dependencies into the handler, all logic lives in handler.ts.
import { createSupabaseAdminDb } from '../_shared/admin_db.ts';
import { createHandler } from './handler.ts';

const url = Deno.env.get('SUPABASE_URL');
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
if (!url || !serviceKey) throw new Error('admin: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing');

Deno.serve(createHandler({ db: createSupabaseAdminDb(url, serviceKey) }));
