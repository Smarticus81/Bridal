// Uses ONLY a newly-created local Unix socket, temporary files and synthetic data.
// Requires PostgreSQL 16+ initdb/pg_ctl on PATH. Run without root privileges.
import { execFileSync, fork } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdtempSync, cpSync, rmSync, mkdirSync } from "node:fs";
import { once } from "node:events";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
const require = createRequire(new URL("../lib/db/package.json", import.meta.url));
const { Client } = require("pg");
const child = process.argv.includes("--interrupt");
if (!child) mkdirSync("qa-output", { recursive: true, mode: 0o700 });
const root = child ? process.env.DRILL_DIR : mkdtempSync(resolve("qa-output/pg-"));
const data = join(root, "data"),
  socket = join(root, "socket"),
  objects = join(root, "objects");
const resetEnv = {
  PATH: process.env.PATH,
  LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH,
  HOME: process.env.HOME,
  LOG_LEVEL: "silent",
  NODE_ENV: "test",
  DRILL_DIR: root,
  DATABASE_URL: "postgresql://aislework_api@localhost:5432/postgres?host=" + encodeURIComponent(socket),
};
if (!child) {
  for (const name of Object.keys(process.env))
    if (/^(PG|DATABASE|SHOP_AUTH|SUPABASE|RESEND|STRIPE|GOOGLE|GEMINI)/.test(name)) delete process.env[name];
}
Object.assign(process.env, resetEnv);
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8", env: resetEnv });
const hash = (b) => createHash("sha256").update(b).digest("hex");
const { pool } = await import("../lib/db/src/index.ts");
const { claimJob, runClaim, finishJob, reserveOutput, LostLease } =
  await import("../artifacts/api-server/src/lib/fittingQueue.ts");
const { overview } = await import("../artifacts/api-server/src/retail/overview.ts");
if (child) {
  const job = await claimJob();
  await reserveOutput(job, "/objects/uploads/interrupted.jpg");
  process.send(job);
  setInterval(() => {}, 60000);
} else {
  let live = false;
  const boot = () => {
    run(
      "pg_ctl",
      "-D",
      data,
      "-l",
      join(root, "postgres.log"),
      "-o",
      "-k " + socket + " -c listen_addresses='' -p 5432",
      "-w",
      "start",
    );
    live = true;
  };
  const stop = () => {
    run("pg_ctl", "-D", data, "-m", "fast", "-w", "stop");
    live = false;
  };
  const connect = async () => {
    const c = new Client({ host: socket, port: 5432, user: "postgres", database: "postgres" });
    await c.connect();
    return c;
  };
  try {
    mkdirSync(socket, { mode: 0o700 });
    mkdirSync(objects, { mode: 0o700 });
    run("initdb", "-D", data, "-U", "postgres", "-A", "trust", "--locale=C", "-E", "UTF8");
    boot();
    let admin = await connect();
    const schema =
      run(process.execPath, "scripts/shop-schema.cjs") +
      readFileSync("supabase/shop-credentials.sql", "utf8");
    await admin.query(
      "BEGIN; CREATE ROLE anon; CREATE ROLE authenticated;" +
        schema +
        " ALTER ROLE aislework_api LOGIN; COMMIT;",
    );
    await pool.query(`insert into organizations(clerk_org_id,name,credits_balance)
    select 'drill-'||i,'Drill '||i,100 from generate_series(1,3) i;
    insert into venues(name,slug,owner_email,organization_id) select name,'test-'||id,'shop@example.invalid',id from organizations order by id;
    insert into lookbooks(organization_id,shop_id,token,purpose,credit_cap,expires_at)
      select id,id,'test'||id,'pre_appointment',1000,now()+interval '1 day' from venues order by id;
    insert into dresses(organization_id,sku,style_name) select 1,'SKU'||i,'Dress '||i from generate_series(1,2500) i;
    insert into leads(organization_id,shop_id,email) select 1,1,'bride'||i||'@example.invalid' from generate_series(1,5000) i;`);
    const idle = (await pool.query("select pg_backend_pid() pid")).rows[0].pid;
    const lost = once(pool, "error");
    await admin.query("select pg_terminate_backend($1)", [idle]);
    await lost;
    assert.notEqual((await pool.query("select pg_backend_pid() pid")).rows[0].pid, idle);
    console.log("Reconnected after forced idle PostgreSQL disconnect");
    const start = performance.now();
    const dashboard = await overview(1, { page: 4, clientsPage: 0, stage: "", search: "" });
    assert.equal(dashboard.leads.length, 30);
    assert.equal(dashboard.inventory.length, 2500);
    assert.equal(dashboard.totals[0].total, 5000);
    console.log(
      "Dashboard 5,000 leads / 2,500 gowns",
      Math.round(performance.now() - start),
      "ms",
      JSON.stringify(dashboard).length,
      "bytes",
    );
    const submit = async (n) =>
      pool.query(
        `with a as (
      insert into couple_sessions(venue_id,status,couple_email,share_token,credits_charged)
      values($1,'processing','fixture@example.invalid',$2,1) returning id,venue_id),
    c as (insert into consent_records(session_id,lookbook_id,subject_email,affirmative,retention_expires_at)
      select id,venue_id,'fixture@example.invalid',true,now()+interval '1 day' from a),
    d as (update organizations set credits_balance=credits_balance-1 where id=$1),
    t as (insert into credit_transactions(organization_id,session_id,reason,delta)
      select venue_id,id,'session_debit',-1 from a)
    insert into fitting_jobs(session_id,org_id) select id,venue_id from a`,
        [1 + (n % 3), randomUUID()],
      );
    const photo = readFileSync("samples/tryon/subject.jpg");
    const render = async (job) => {
      await delay(80);
      const objectKey = "/objects/" + job.session_id + ".jpg";
      await reserveOutput(job, objectKey);
      writeFileSync(join(objects, job.session_id + ".jpg"), photo);
      return { objectKey, model: "synthetic-stub", attempts: 1, report: {} };
    };
    await submit(0);
    const worker = fork(new URL(import.meta.url), ["--interrupt"], { env: resetEnv });
    const [abandoned] = await Promise.race([
      once(worker, "message"),
      once(worker, "exit").then(() => {
        throw Error("Worker quit before staging upload");
      }),
    ]);
    worker.kill("SIGKILL");
    await once(worker, "exit");
    assert.equal(await claimJob(), undefined);
    await pool.query("update fitting_jobs set lease_until=now()-interval '1 second' where state='running'");
    const replacement = await claimJob();
    assert.equal(replacement.attempts, 2);
    await runClaim(replacement, render);
    await assert.rejects(
      finishJob(abandoned, {
        objectKey: "/objects/uploads/interrupted.jpg",
        attempts: 1,
        model: "fixture",
        report: {},
      }),
      LostLease,
    );
    console.log("Interrupted worker recovered after simulated lease expiry, stale publication refused");
    for (const n of [3, 10, 25]) {
      const start = performance.now();
      await Promise.all(Array.from({ length: n }, (_, i) => submit(i)));
      const waits = [];
      await Promise.all(
        Array.from({ length: 8 }, async () => {
          for (;;) {
            const job = await claimJob();
            if (!job) return;
            waits.push(job.wait_ms);
            await runClaim(job, render);
          }
        }),
      );
      waits.sort((a, b) => a - b);
      assert.equal(waits.length, n);
      console.log(
        JSON.stringify({
          burst: n,
          p95WaitMs: Math.ceil(waits[Math.ceil(n * 0.95) - 1]),
          endToEndMs: Math.round(performance.now() - start),
          provider: "80ms stub",
        }),
      );
    }
    const verify = async (c) => {
      const q =
        await c.query(`select count(distinct j.session_id)::int jobs,count(a.id)::int assets,sum(t.delta)::int balance_delta
      from aislework.fitting_jobs j join aislework.generated_assets a using(session_id)
      join aislework.credit_transactions t using(session_id) where j.state='delivered'`);
      assert.deepEqual(q.rows[0], { jobs: 39, assets: 39, balance_delta: -39 });
      const balance = await c.query("select sum(credits_balance)::int n from aislework.organizations");
      assert.equal(balance.rows[0].n, 261);
    };
    await verify(admin);
    await pool.end();
    await admin.end();
    stop();
    // Cold backups of the local Postgres cluster and the separate object fixture.
    for (const dir of [objects, data]) {
      cpSync(dir, dir + "-backup", { recursive: true });
      rmSync(dir, { recursive: true });
      cpSync(dir + "-backup", dir, { recursive: true });
    }
    boot();
    admin = await connect();
    await verify(admin);
    for (const { object_key } of (await admin.query("select object_key from aislework.generated_assets"))
      .rows) {
      assert.equal(hash(readFileSync(join(root, object_key))), hash(photo));
    }
    await admin.end();
    stop();
    console.log("Restored database and 39 files, verified ledger and every SHA-256 digest");
  } finally {
    if (live) stop();
    rmSync(root, { recursive: true, force: true });
  }
}
