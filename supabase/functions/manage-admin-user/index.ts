// manage-admin-user: crea, modifica, elenca ed elimina gli utenti admin.
// Chiamata dalla dashboard (js/admin-users.js) con il token dell'utente collegato.
// Solo un super_admin può usarla. La chiave service role resta nel server.
//
// Variabili d'ambiente:
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (fornite da Supabase)
//   SITE_ORIGINS  elenco separato da virgole dei siti ammessi, es. "https://itsoscup.it"
//                 (se manca, si accetta qualsiasi origine: la funzione richiede comunque il login)
//
// Deploy: supabase functions deploy manage-admin-user
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

const ROLES = ['super_admin', 'match_manager', 'report_viewer'];
const allowedOrigins = (Deno.env.get('SITE_ORIGINS') ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('Origin') ?? '';
  const allow = allowedOrigins.length === 0 ? '*' : allowedOrigins.includes(origin) ? origin : allowedOrigins[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'POST,OPTIONS',
    'Access-Control-Allow-Headers': 'content-type,apikey,authorization,x-client-info',
    Vary: 'Origin',
  };
}

function reply(request: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(request), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function fail(request: Request, message: string, status = 400): Response {
  return reply(request, { success: false, error: message }, status);
}

function cleanText(value: unknown, max = 120): string {
  return String(value ?? '').trim().slice(0, max);
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(request) });
  if (request.method !== 'POST') return fail(request, 'Metodo non consentito.', 405);

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) return fail(request, 'Funzione non configurata.', 503);

  const token = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return fail(request, 'Accesso richiesto.', 401);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  // Chi chiama? Il token deve essere di un utente valido con ruolo super_admin.
  const { data: userData, error: userError } = await admin.auth.getUser(token);
  const caller = userData?.user;
  if (userError || !caller) return fail(request, 'Sessione non valida. Accedi di nuovo.', 401);

  const { data: callerRow, error: callerError } = await admin
    .from('admins')
    .select('id, ruolo')
    .eq('id', caller.id)
    .maybeSingle();
  if (callerError) return fail(request, 'Impossibile verificare i permessi.', 500);
  if (callerRow?.ruolo !== 'super_admin') return fail(request, 'Solo il Super Admin può gestire gli utenti.', 403);

  let body: Record<string, unknown> = {};
  try {
    body = await request.json();
  } catch (_error) {
    return fail(request, 'Richiesta non valida.');
  }
  const action = String(body.action ?? '');

  if (action === 'list') {
    const [{ data: admins, error: adminsError }, { data: devices }] = await Promise.all([
      admin.from('admins').select('id, nome, email, ruolo, created_at, updated_at').order('nome', { ascending: true }),
      admin
        .from('registered_devices')
        .select('device_id, label, assigned_admin_id, assigned_venue_id, last_seen_at, last_sync_at, is_offline_ready, is_revoked')
        .order('last_seen_at', { ascending: false }),
    ]);
    if (adminsError) return fail(request, 'Impossibile leggere gli admin.', 500);

    const lastSignIn = new Map<string, string | null>();
    for (let page = 1; page <= 10; page += 1) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
      if (error) break;
      data.users.forEach((user) => lastSignIn.set(user.id, user.last_sign_in_at ?? null));
      if (data.users.length < 200) break;
    }

    const deviceRows = devices ?? [];
    return reply(request, {
      success: true,
      admins: (admins ?? []).map((row) => ({
        ...row,
        last_sign_in_at: lastSignIn.get(String(row.id)) ?? null,
        devices: deviceRows.filter((device) => String(device.assigned_admin_id ?? '') === String(row.id)),
      })),
      devices: deviceRows,
    });
  }

  if (action === 'save') {
    const userId = cleanText(body.userId, 64) || null;
    const nome = cleanText(body.nome, 80);
    const email = cleanText(body.email, 254).toLowerCase();
    const ruolo = cleanText(body.ruolo, 32);
    const password = String(body.password ?? '');
    const deviceId = cleanText(body.deviceId, 128) || null;

    if (!nome) return fail(request, 'Inserisci il nome.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(request, 'Email non valida.');
    if (!ROLES.includes(ruolo)) return fail(request, 'Ruolo non valido.');
    if (!userId && password.length < 10) return fail(request, 'La password deve avere almeno 10 caratteri.');
    if (userId && password && password.length < 10) return fail(request, 'La password deve avere almeno 10 caratteri.');

    if (userId === caller.id && ruolo !== 'super_admin') {
      return fail(request, 'Non puoi togliere a te stesso il ruolo di Super Admin.');
    }

    let targetId = userId;
    if (targetId) {
      const update: Record<string, unknown> = { email, user_metadata: { nome } };
      if (password) update.password = password;
      const { error } = await admin.auth.admin.updateUserById(targetId, update);
      if (error) return fail(request, `Aggiornamento accesso non riuscito: ${error.message}`);
    } else {
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { nome },
      });
      if (error || !data?.user) return fail(request, `Creazione accesso non riuscita: ${error?.message ?? 'errore'}`);
      targetId = data.user.id;
    }

    const { error: upsertError } = await admin
      .from('admins')
      .upsert({ id: targetId, nome, email, ruolo, updated_at: new Date().toISOString() }, { onConflict: 'id' });
    if (upsertError) {
      if (!userId && targetId) await admin.auth.admin.deleteUser(targetId);
      return fail(request, `Salvataggio ruolo non riuscito: ${upsertError.message}`, 500);
    }

    if (deviceId) {
      await admin.from('registered_devices').update({ assigned_admin_id: targetId }).eq('device_id', deviceId);
    }

    return reply(request, { success: true, userId: targetId });
  }

  if (action === 'delete') {
    const userId = cleanText(body.userId, 64);
    if (!userId) return fail(request, 'Utente mancante.');
    if (userId === caller.id) return fail(request, 'Non puoi eliminare il tuo stesso accesso.');

    await admin.from('registered_devices').update({ assigned_admin_id: null }).eq('assigned_admin_id', userId);
    const { error: rowError } = await admin.from('admins').delete().eq('id', userId);
    if (rowError) return fail(request, `Eliminazione ruolo non riuscita: ${rowError.message}`, 500);
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error && !/not found/i.test(error.message)) return fail(request, `Eliminazione accesso non riuscita: ${error.message}`, 500);
    return reply(request, { success: true });
  }

  return fail(request, 'Azione non riconosciuta.');
});
