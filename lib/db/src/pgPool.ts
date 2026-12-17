import pg from "pg";

const { Pool } = pg;

// pg evicts a disconnected idle client itself. Without an error listener
// Node throws, terminating requests that use perfectly healthy connections.
function resilientPool(config: pg.PoolConfig): pg.Pool {
  const pool = new Pool({ idleTimeoutMillis: 15_000, keepAlive: true, ...config });
  pool.on("error", () => {
    // Never serialize a pg client, credentials, connection details or CA.
    console.error("Database idle connection lost. The pool will replace it on demand.");
  });
  return pool;
}

function normalizeDatabaseUrl(raw: string): { url: string; needsSsl: boolean } {
  let url = raw.trim();
  if (url.includes("db.") && url.includes(".supabase.co:5432")) {
    console.warn(
      "[db] DATABASE_URL uses Supabase direct host (db.*). On Windows, use Session pooler URI from Dashboard → Database → Connect instead.",
    );
  }

  const isSupabase = url.includes("supabase.co") || url.includes("supabase.com");
  const isReplitInternal =
    url.includes("@helium") || url.includes("@localhost") || url.includes("@127.0.0.1");

  const needsSsl =
    isSupabase ||
    (!isReplitInternal && /[?&]sslmode=require/i.test(url));

  // Strip sslmode/sslrootcert/ssl from the connection string. Newer pg versions
  // treat sslmode=require as verify-full and override our `ssl` object, which
  // breaks managed providers (Supabase, Railway) that use self-signed chains.
  url = url
    .replace(/([?&])sslmode=[^&]*/gi, "$1")
    .replace(/([?&])sslrootcert=[^&]*/gi, "$1")
    .replace(/([?&])ssl(?:=[^&]*)?(?=&|$)/gi, "$1")
    .replace(/\?&/, "?")
    .replace(/&&+/g, "&")
    .replace(/[?&]$/, "");

  return { url, needsSsl };
}

export function createDatabasePool(): pg.Pool {
  const connectionString = process.env.DATABASE_URL;
  // pg creates connections on demand. Setup mode serves the public site and
  // health endpoints without running queries or starting database workers.
  if (!connectionString) return resilientPool({ allowExitOnIdle: true });

  const { url, needsSsl } = normalizeDatabaseUrl(connectionString);

  if (process.env.DATABASE_SCHEMA || ["email", "password"].includes(process.env.SHOP_AUTH_PROVIDER ?? "")) {
    if (process.env.DATABASE_SCHEMA !== "aislework") throw new Error("Invalid shop database schema");
    // Session pooler only. pg-pool waits for onConnect before lending out
    // each connection, so a failed check can never fall back to public.
    const config = {
      connectionString: url,
      ssl: {
        rejectUnauthorized: true,
        ca: process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n"),
      },
      connectionTimeoutMillis: 10000,
      max: process.env.GLIMPSE_WORKER === "1" ? 1 : 4,
      async onConnect(client: pg.Client) {
        await client.query("SET search_path TO aislework");
        const result = await client.query(`
          SELECT current_schema() = 'aislework' AND current_user = 'aislework_api'
            AND NOT has_schema_privilege('anon','aislework','USAGE')
            AND NOT has_schema_privilege('authenticated','aislework','USAGE')
            AND NOT EXISTS (
              SELECT FROM pg_tables WHERE schemaname = 'aislework' AND NOT rowsecurity
            ) AS isolated
        `);
        if (!result.rows[0]?.isolated) throw new Error("Private shop database is unavailable");
      },
    };
    return resilientPool(config);
  }
  return resilientPool({
    connectionString: url,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    max: process.env.GLIMPSE_WORKER === "1" ? 1 : 4,
  });
}
