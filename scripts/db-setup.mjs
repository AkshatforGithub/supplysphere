import fs from "node:fs";
import net from "node:net";
import pg from "pg";

net.setDefaultAutoSelectFamilyAttemptTimeout(2000);
if (!process.env.DATABASE_URL && fs.existsSync(".env.local")) process.loadEnvFile(".env.local");

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
for (const file of ["db/schema.sql", "db/seed.sql"]) {
  await client.query(fs.readFileSync(file, "utf8"));
  console.log(`applied ${file}`);
}
await client.end();
