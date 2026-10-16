import { execSync } from 'child_process';
import { resolve } from 'path';

export default function () {
  const apiDir = resolve(__dirname, '..');
  // global-setup generates the client from the SQLite schema; restore the
  // client for the active schema (PostgreSQL in dev/CI) so the API keeps
  // working after the test run.
  execSync('npx prisma generate', {
    cwd: apiDir,
    env: { ...process.env },
    stdio: 'pipe',
  });
}
