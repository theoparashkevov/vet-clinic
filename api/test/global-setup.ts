import { execSync } from 'child_process';
import { resolve } from 'path';

export default function () {
  const apiDir = resolve(__dirname, '..');
  const dbPath = resolve(apiDir, 'prisma', 'test.db');
  // Tests run against SQLite, so the client must be generated from the SQLite
  // schema — the active schema.prisma may be the PostgreSQL variant.
  execSync('npx prisma generate --schema=prisma/schema.sqlite.prisma', {
    cwd: apiDir,
    env: { ...process.env },
    stdio: 'pipe',
  });
  execSync('npx prisma db push --schema=prisma/schema.sqlite.prisma --force-reset --skip-generate', {
    cwd: apiDir,
    env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
    stdio: 'pipe',
  });
}
