import { APP_CONFIG } from './app-config.js';

async function loadSupabaseSdk() {
  if (window.supabase?.createClient) {
    return window.supabase;
  }

  // Di norma la libreria arriva da /vendor (versione fissata). Le copie CDN,
  // con la stessa versione, servono solo se il file locale non si carica.
  const cdnUrls = [
    'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.118.0/+esm',
    'https://esm.sh/@supabase/supabase-js@2.118.0',
  ];

  let lastError = null;

  for (const url of cdnUrls) {
    try {
      const sdk = await import(url);

      if (sdk?.createClient) {
        return sdk;
      }
    } catch (error) {
      lastError = error;
    }
  }

  const error = new Error(
    'Supabase SDK non raggiungibile. Verifica la connessione e ricarica la pagina.'
  );

  error.cause = lastError;
  throw error;
}

let dbClientPromise = null;

export async function getDbClient() {
  if (!dbClientPromise) {
    dbClientPromise = loadSupabaseSdk()
      .then((sdk) =>
        sdk.createClient(APP_CONFIG.supabaseUrl, APP_CONFIG.supabaseAnonKey, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true,
          },
        })
      )
      .catch((error) => {
        dbClientPromise = null;
        throw error;
      });
  }
  return dbClientPromise;
}

function createDeferredQuery(calls) {
  const execute = async () => {
    const client = await getDbClient();
    return calls.reduce((query, call) => query[call.method](...call.args), client);
  };

  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'then') {
          return (resolve, reject) => execute().then(resolve, reject);
        }
        if (prop === 'catch') {
          return (reject) => execute().catch(reject);
        }
        if (prop === 'finally') {
          return (onFinally) => execute().finally(onFinally);
        }
        if (prop === Symbol.toStringTag) {
          return 'DeferredSupabaseQuery';
        }
        return (...args) => createDeferredQuery([...calls, { method: prop, args }]);
      },
    }
  );
}

// Nomi degli studenti: le pagine pubbliche leggono la vista public_players, che
// restituisce il nome già abbreviato dal database (sql/065). Dopo il login admin
// si legge la tabella players con i nomi completi.
let playerReadSource = 'public_players';

export function usePrivatePlayerNames() {
  playerReadSource = 'players';
}

export function playersReadTable() {
  return playerReadSource;
}

export const db = {
  from(table) {
    return createDeferredQuery([{ method: 'from', args: [table] }]);
  },
  async rpc(fnName, args) {
    const client = await getDbClient();
    return client.rpc(fnName, args);
  },
  auth: new Proxy(
    {},
    {
      get(_target, prop) {
        return async (...args) => {
          const client = await getDbClient();
          return client.auth[prop](...args);
        };
      },
    }
  ),
};

export async function run(queryPromise, context = 'Operazione DB') {
  let result;
  try {
    result = await queryPromise;
  } catch (error) {
    const message = String(error?.message ?? error ?? '');
    const networkHint = /failed to fetch|networkerror|load failed/i.test(message)
      ? ' Controlla la connessione a Internet e riprova; se il problema resta, avvisa il referente tecnico.'
      : '';
    const err = new Error(`${context}: ${message || 'richiesta Supabase fallita.'}${networkHint}`);
    err.cause = error;
    throw err;
  }

  const { data, error, count } = result;
  if (error) {
    const err = new Error(`${context}: ${error.message}`);
    err.cause = error;
    throw err;
  }
  return { data, count };
}

export async function runRpc(fnName, args = {}, context = 'Operazione RPC') {
  let result;
  try {
    result = await db.rpc(fnName, args);
  } catch (error) {
    const message = String(error?.message ?? error ?? '');
    const networkHint = /failed to fetch|networkerror|load failed/i.test(message)
      ? ' Controlla la connessione a Internet e riprova; se il problema resta, avvisa il referente tecnico.'
      : '';
    const err = new Error(`${context}: ${message || 'richiesta Supabase fallita.'}${networkHint}`);
    err.cause = error;
    throw err;
  }

  const { data, error } = result;
  if (error) {
    const err = new Error(`${context}: ${error.message}`);
    err.cause = error;
    throw err;
  }
  return data;
}

export function subscribeTable({
  channelName,
  table,
  event = '*',
  filter,
  onChange,
  schema = 'public',
}) {
  let active = true;
  let channel = null;

  getDbClient()
    .then((client) => {
      if (!active) return;
      channel = client
        .channel(channelName)
        .on(
          'postgres_changes',
          {
            event,
            schema,
            table,
            ...(filter ? { filter } : {}),
          },
          (payload) => {
            onChange?.(payload);
          }
        )
        .subscribe();
    })
    .catch((error) => {
      console.warn('Realtime non disponibile:', error);
    });

  return () => {
    active = false;
    if (!channel) return;
    getDbClient()
      .then((client) => client.removeChannel(channel))
      .catch((error) => {
        console.warn('Rimozione canale realtime non completata:', error);
      });
  };
}
