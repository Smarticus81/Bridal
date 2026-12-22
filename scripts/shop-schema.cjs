// Emit the complete one-time migration to stdout. Never run against an
// existing shop schema. Provision the dedicated login password separately.
const fs = require("node:fs");
const path = require("node:path");
const sql = (file) => fs.readFileSync(path.resolve(__dirname, "../supabase", file), "utf8");
const bootstrap = sql("bootstrap.sql").replace("public.consent_records", "aislework.consent_records");
if (/\bpublic\./i.test(bootstrap)) throw new Error("Unexpected public schema reference");
process.stdout.write(sql("shop-schema.sql.in").replace("-- include: bootstrap.sql", () => bootstrap));
process.stdout.write(sql("retail.sql"));
process.stdout.write(sql("migrations/20261217023922_bridal_operations.sql"));
process.stdout.write(sql("migrations/20261217025311_retail_capacity.sql"));
