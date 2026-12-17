import { sql } from "drizzle-orm";
import { db } from "@workspace/db";

export const REQUIRED_DATABASE_TABLES = [
  "organizations",
  "venues",
  "venue_media",
  "upload_intents",
  "couple_sessions",
  "couple_media",
  "generated_assets",
  "credit_transactions",
  "owner_credentials",
  "owner_login_tokens",
  "owner_sessions",
  "dresses",
  "dress_media",
  "lookbooks",
  "lookbook_dresses",
  "reactions",
  "leads",
  "consent_records",
  "retail_stores",
  "retail_rooms",
  "retail_looks",
  "retail_votes",
  "retail_slots",
  "retail_deals",
  "retail_outbox",
  "retail_usage",
] as const;

export const REQUIRED_DATABASE_COLUMNS = {
  retail_stores: ["shop_id", "book_id", "address", "follow_up", "hours_delay"],
  retail_rooms: [
    "book_id",
    "owner_hash",
    "preferences",
    "stylist_consent",
    "email_consent",
    "confirmed_at",
    "poll_key",
    "unsubscribe_key",
    "source",
  ],
  retail_looks: ["room_id", "session_id", "dress_id", "position", "shared"],
  retail_votes: ["session_id", "voter"],
  retail_slots: ["shop_id", "lead_id", "starts", "minutes"],
  retail_deals: ["lead_id", "stage", "sale_cents", "sold_at", "sold_dress", "notes"],
  retail_outbox: ["room_id", "purpose", "due_at", "sent_at", "attempts"],
  retail_usage: ["org_id", "continuity", "alert_at"],
  organizations: [
    "id",
    "clerk_org_id",
    "name",
    "plan",
    "credits_balance",
    "stripe_customer_id",
    "stripe_subscription_id",
    "billing_period_end",
    "created_at",
  ],
  venues: [
    "organization_id",
    "id",
    "name",
    "slug",
    "tagline",
    "description",
    "owner_email",
    "contact_email",
    "contact_phone",
    "website_url",
    "booking_url",
    "plan",
    "credits_balance",
    "stripe_customer_id",
    "stripe_subscription_id",
    "billing_period_end",
    "created_at",
  ],
  venue_media: ["id", "venue_id", "object_key", "coverage", "display_order", "created_at"],
  upload_intents: [
    "id",
    "object_key",
    "venue_id",
    "purpose",
    "original_name",
    "content_type",
    "size_bytes",
    "expires_at",
    "consumed_at",
    "created_at",
  ],
  couple_sessions: [
    "id",
    "venue_id",
    "status",
    "error_message",
    "style_id",
    "couple_name",
    "couple_email",
    "share_token",
    "credits_charged",
    "created_at",
    "completed_at",
  ],
  couple_media: ["id", "session_id", "object_key", "created_at"],
  generated_assets: [
    "id",
    "session_id",
    "object_key",
    "asset_type",
    "display_order",
    "generation_model",
    "generation_attempts",
    "venue_reference_indexes",
    "quality_report",
    "created_at",
  ],
  credit_transactions: [
    "organization_id",
    "id",
    "venue_id",
    "delta",
    "reason",
    "session_id",
    "stripe_event_id",
    "created_at",
  ],
  owner_credentials: ["id", "owner_email", "password_hash", "created_at", "updated_at"],
  owner_login_tokens: ["id", "token_hash", "owner_email", "expires_at", "used_at", "created_at"],
  owner_sessions: ["id", "session_hash", "owner_email", "expires_at", "revoked", "created_at"],
  dresses: [
    "id",
    "organization_id",
    "sku",
    "designer",
    "style_name",
    "silhouette",
    "neckline",
    "sleeve",
    "train_length",
    "fabric",
    "color",
    "size_range",
    "price_cents",
    "is_consignment",
    "status",
    "shop_ids",
    "created_at",
  ],
  dress_media: ["id", "dress_id", "object_key", "coverage", "display_order", "created_at"],
  lookbooks: [
    "id",
    "organization_id",
    "shop_id",
    "token",
    "purpose",
    "bride_name",
    "bride_email",
    "credit_cap",
    "credits_used",
    "expires_at",
    "status",
    "created_at",
  ],
  lookbook_dresses: ["id", "lookbook_id", "dress_id", "display_order"],
  reactions: ["id", "session_id", "generated_asset_id", "voter_token", "kind", "voter_email", "created_at"],
  leads: [
    "id",
    "organization_id",
    "shop_id",
    "lookbook_id",
    "session_id",
    "email",
    "name",
    "phone",
    "source",
    "created_at",
  ],
  consent_records: [
    "id",
    "session_id",
    "lookbook_id",
    "subject_email",
    "consent_type",
    "fingerprint",
    "affirmative",
    "ip_address",
    "user_agent",
    "consented_at",
    "retention_expires_at",
    "revoked_at",
    "purged_at",
  ],
} as const satisfies Record<(typeof REQUIRED_DATABASE_TABLES)[number], readonly string[]>;

export const REQUIRED_DATABASE_NOT_NULL_COLUMNS = {
  organizations: ["id", "clerk_org_id", "name", "plan", "credits_balance", "created_at"],
  venues: ["id", "name", "slug", "owner_email", "plan", "credits_balance", "created_at"],
  venue_media: ["id", "venue_id", "object_key", "coverage", "display_order", "created_at"],
  upload_intents: [
    "id",
    "object_key",
    "venue_id",
    "purpose",
    "original_name",
    "content_type",
    "size_bytes",
    "expires_at",
    "created_at",
  ],
  couple_sessions: [
    "id",
    "venue_id",
    "status",
    "couple_email",
    "share_token",
    "credits_charged",
    "created_at",
  ],
  couple_media: ["id", "session_id", "object_key", "created_at"],
  generated_assets: ["id", "session_id", "object_key", "asset_type", "display_order", "created_at"],
  // Ledger rows belong to the organization; venue_id is nullable provenance.
  credit_transactions: ["id", "delta", "reason", "created_at"],
  owner_credentials: ["id", "owner_email", "password_hash", "created_at", "updated_at"],
  owner_login_tokens: ["id", "token_hash", "owner_email", "expires_at", "created_at"],
  owner_sessions: ["id", "session_hash", "owner_email", "expires_at", "revoked", "created_at"],
  dresses: [
    "id",
    "organization_id",
    "sku",
    "style_name",
    "is_consignment",
    "status",
    "shop_ids",
    "created_at",
  ],
  dress_media: ["id", "dress_id", "object_key", "coverage", "display_order", "created_at"],
  // credit_cap is retained for compatibility with existing installations.
  lookbooks: [
    "id",
    "organization_id",
    "shop_id",
    "token",
    "purpose",
    "credit_cap",
    "credits_used",
    "expires_at",
    "status",
    "created_at",
  ],
  lookbook_dresses: ["id", "lookbook_id", "dress_id", "display_order"],
  reactions: ["id", "session_id", "generated_asset_id", "voter_token", "kind", "created_at"],
  leads: ["id", "organization_id", "shop_id", "email", "source", "created_at"],
  consent_records: ["id", "subject_email", "consent_type", "affirmative", "consented_at"],
} as const satisfies Partial<Record<(typeof REQUIRED_DATABASE_TABLES)[number], readonly string[]>>;

export const REQUIRED_DATABASE_INDEXES = [
  {
    table: "organizations",
    label: "organizations.clerk_org_id.unique",
    requiredFragments: ["unique", "clerk_org_id"],
  },
  {
    table: "venues",
    label: "venues.slug.unique",
    requiredFragments: ["unique", "slug"],
  },
  {
    table: "venue_media",
    name: "venue_media_venue_object_key_unique",
    label: "venue_media.venue_id_object_key.unique",
    requiredFragments: ["unique", "venue_id", "object_key"],
  },
  {
    table: "upload_intents",
    name: "upload_intents_object_key_unique",
    label: "upload_intents.object_key.unique",
    requiredFragments: ["unique", "object_key"],
  },
  {
    table: "couple_sessions",
    label: "couple_sessions.share_token.unique",
    requiredFragments: ["unique", "share_token"],
  },
  {
    table: "generated_assets",
    name: "generated_assets_object_key_unique",
    label: "generated_assets.object_key.unique",
    requiredFragments: ["unique", "object_key"],
  },
  {
    table: "generated_assets",
    name: "generated_assets_session_slot_unique",
    label: "generated_assets.session_id_asset_type_display_order.unique",
    requiredFragments: ["unique", "session_id", "asset_type", "display_order"],
  },
  {
    table: "credit_transactions",
    name: "credit_transactions_stripe_event_id_unique",
    label: "credit_transactions.stripe_event_id.partial_unique",
    requiredFragments: ["unique", "stripe_event_id", "where", "is not null"],
  },
  {
    table: "owner_credentials",
    label: "owner_credentials.owner_email.unique",
    requiredFragments: ["unique", "owner_email"],
  },
  {
    table: "owner_login_tokens",
    label: "owner_login_tokens.token_hash.unique",
    requiredFragments: ["unique", "token_hash"],
  },
  {
    table: "owner_sessions",
    label: "owner_sessions.session_hash.unique",
    requiredFragments: ["unique", "session_hash"],
  },
  {
    table: "dresses",
    name: "dresses_org_sku_unique",
    label: "dresses.organization_id_sku.unique",
    requiredFragments: ["unique", "organization_id", "sku"],
  },
  {
    table: "dress_media",
    name: "dress_media_dress_object_key_unique",
    label: "dress_media.dress_id_object_key.unique",
    requiredFragments: ["unique", "dress_id", "object_key"],
  },
  {
    table: "lookbooks",
    label: "lookbooks.token.unique",
    requiredFragments: ["unique", "token"],
  },
  {
    table: "lookbook_dresses",
    name: "lookbook_dresses_lookbook_dress_unique",
    label: "lookbook_dresses.lookbook_id_dress_id.unique",
    requiredFragments: ["unique", "lookbook_id", "dress_id"],
  },
  {
    table: "reactions",
    name: "reactions_asset_voter_unique",
    label: "reactions.generated_asset_id_voter_token.unique",
    requiredFragments: ["unique", "generated_asset_id", "voter_token"],
  },
] as const;

type TableRow = { table_name: string };
type ColumnRow = { table_name: string; column_name: string; is_nullable: "YES" | "NO" };
type IndexRow = { tablename: string; indexname: string; indexdef: string };

function rowsFromExecuteResult<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  const maybeRows = (result as { rows?: unknown })?.rows;
  return Array.isArray(maybeRows) ? (maybeRows as T[]) : [];
}

export async function missingRequiredDatabaseTables(): Promise<string[]> {
  const tableNames = sql.join(
    REQUIRED_DATABASE_TABLES.map((table) => sql`${table}`),
    sql`, `,
  );
  const result = await db.execute<TableRow>(
    sql`select table_name from information_schema.tables where table_schema = current_schema() and table_name in (${tableNames})`,
  );
  const found = new Set(rowsFromExecuteResult<TableRow>(result).map((row) => row.table_name));
  return REQUIRED_DATABASE_TABLES.filter((table) => !found.has(table));
}

export async function missingRequiredDatabaseColumns(): Promise<string[]> {
  const tableNames = sql.join(
    REQUIRED_DATABASE_TABLES.map((table) => sql`${table}`),
    sql`, `,
  );
  const result = await db.execute<ColumnRow>(
    sql`select table_name, column_name, is_nullable from information_schema.columns where table_schema = current_schema() and table_name in (${tableNames})`,
  );
  const found = new Set(
    rowsFromExecuteResult<ColumnRow>(result).map((row) => `${row.table_name}.${row.column_name}`),
  );
  const authColumns =
    process.env.SHOP_AUTH_PROVIDER === "email"
      ? ["organizations.verified_owner_email", "owner_login_tokens.shop_name"]
      : process.env.SHOP_AUTH_PROVIDER === "password"
        ? [
            "owner_credentials.organization_id",
            "owner_credentials.recovery_hash",
            "owner_sessions.credential_id",
          ]
        : [];
  const missing = Object.entries(REQUIRED_DATABASE_COLUMNS).flatMap(([table, columns]) =>
    columns.filter((column) => !found.has(`${table}.${column}`)).map((column) => `${table}.${column}`),
  );
  return [...missing, ...authColumns.filter((column) => !found.has(column))];
}

export async function nullableRequiredDatabaseColumns(): Promise<string[]> {
  const tableNames = sql.join(
    REQUIRED_DATABASE_TABLES.map((table) => sql`${table}`),
    sql`, `,
  );
  const result = await db.execute<ColumnRow>(
    sql`select table_name, column_name, is_nullable from information_schema.columns where table_schema = current_schema() and table_name in (${tableNames})`,
  );
  const columns = new Map(
    rowsFromExecuteResult<ColumnRow>(result).map((row) => [
      `${row.table_name}.${row.column_name}`,
      row.is_nullable,
    ]),
  );

  return Object.entries(REQUIRED_DATABASE_NOT_NULL_COLUMNS).flatMap(([table, requiredColumns]) =>
    requiredColumns
      .filter((column) => columns.get(`${table}.${column}`) === "YES")
      .map((column) => `${table}.${column}`),
  );
}

export async function missingRequiredDatabaseIndexes(): Promise<string[]> {
  const result = await db.execute<IndexRow>(
    sql`select tablename, indexname, indexdef from pg_indexes where schemaname = current_schema()`,
  );
  const indexes = rowsFromExecuteResult<IndexRow>(result);

  const requiredIndexes =
    process.env.SHOP_AUTH_PROVIDER === "email"
      ? [
          ...REQUIRED_DATABASE_INDEXES,
          {
            table: "organizations",
            label: "organizations.verified_owner_email.unique",
            requiredFragments: ["unique", "verified_owner_email"],
          },
        ]
      : process.env.SHOP_AUTH_PROVIDER === "password"
        ? [
            ...REQUIRED_DATABASE_INDEXES,
            {
              table: "owner_credentials",
              label: "owner_credentials.organization_id.unique",
              requiredFragments: ["unique", "organization_id"],
            },
            {
              table: "owner_credentials",
              label: "owner_credentials.recovery_hash.unique",
              requiredFragments: ["unique", "recovery_hash"],
            },
          ]
        : REQUIRED_DATABASE_INDEXES;
  return requiredIndexes.flatMap((required) => {
    const candidateIndexes = indexes.filter((index) => index.tablename === required.table);
    const actual =
      "name" in required
        ? candidateIndexes.find((index) => index.indexname === required.name)
        : candidateIndexes.find((index) => {
            const normalizedDefinition = index.indexdef.toLowerCase().replace(/\s+/g, " ");
            return required.requiredFragments.every((fragment) => normalizedDefinition.includes(fragment));
          });
    if (!actual) return [required.label];

    const normalizedDefinition = actual.indexdef.toLowerCase().replace(/\s+/g, " ");
    const hasAllFragments = required.requiredFragments.every((fragment) =>
      normalizedDefinition.includes(fragment),
    );
    return hasAllFragments ? [] : [required.label];
  });
}

export async function missingRequiredDatabaseSchema(): Promise<string[]> {
  const [missingTables, missingColumns, nullableColumns, missingIndexes] = await Promise.all([
    missingRequiredDatabaseTables(),
    missingRequiredDatabaseColumns(),
    nullableRequiredDatabaseColumns(),
    missingRequiredDatabaseIndexes(),
  ]);

  return [
    ...missingTables.map((table) => `table:${table}`),
    ...missingColumns.map((column) => `column:${column}`),
    ...nullableColumns.map((column) => `not-null:${column}`),
    ...missingIndexes.map((index) => `index:${index}`),
  ];
}
