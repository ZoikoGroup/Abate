// backend/tools/force-memory-db.ts
// Side-effect import for suites that only work against the in-memory store. It must be the first
// import: the DB pools read these values at load time, and dotenv never overrides a value already set.

const UNREACHABLE = "postgres://disabled:disabled@127.0.0.1:1/abate";

for (const role of [
  "MIGRATOR",
  "APP",
  "WORKER",
  "IDENTITY",
  "PROTECTED_COMPUTE",
  "RELEASE_COMPILER",
  "PERFORMANCE",
  "OPS",
  "PLATFORM_ADMIN",
  "PUBLIC_INTAKE"
]) {
  process.env[`DATABASE_URL_${role}`] = UNREACHABLE;
}
process.env.ABATE_REQUIRE_PG = "0";
process.env.OBJECT_STORE_MODE = "memory";
