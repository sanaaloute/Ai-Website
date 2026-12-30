#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, copyFileSync, chmodSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const backendDir = join(root, 'backend');
const binDir = join(root, '.local-bin');
const postgrestBin = join(binDir, 'postgrest');
const PGRST_VERSION = 'v12.2.8';

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? root,
    stdio: options.capture || options.input ? ['pipe', 'pipe', 'pipe'] : 'inherit',
    input: options.input,
    env: { ...process.env, ...options.env },
    encoding: options.capture || options.input ? 'utf8' : undefined,
    maxBuffer: 20 * 1024 * 1024,
  });
  if (result.status !== 0 && !options.allowFail) {
    const detail = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`${command} ${args.join(' ')} failed (exit ${result.status})\n${detail}`);
  }
  return result;
}

function imageExists(ref) {
  return run('docker', ['image', 'inspect', ref], { allowFail: true, capture: true }).status === 0;
}

function ensureImage(localRef, ecrRef, platform) {
  if (imageExists(localRef)) return;
  const args = ['pull'];
  if (platform) args.push('--platform', platform);
  args.push(ecrRef);
  console.log(`Pulling ${localRef} via ${ecrRef} (bypassing broken Docker Hub mirrors)...`);
  run('docker', args);
  run('docker', ['tag', ecrRef, localRef]);
}

function ensurePostgrestBinary() {
  if (existsSync(postgrestBin)) return;
  mkdirSync(binDir, { recursive: true });
  const archive = '/tmp/postgrest-local-download.tar.xz';
  const extractDir = '/tmp/postgrest-local-extract';
  console.log(`Downloading PostgREST ${PGRST_VERSION} static Linux binary...`);
  run('curl', [
    '-fsSL',
    '--retry', '3',
    '-o', archive,
    `https://github.com/PostgREST/postgrest/releases/download/${PGRST_VERSION}/postgrest-${PGRST_VERSION}-linux-static-x86-64.tar.xz`,
  ]);
  mkdirSync(extractDir, { recursive: true });
  run('tar', ['-xJf', archive, '-C', extractDir]);
  copyFileSync(join(extractDir, 'postgrest'), postgrestBin);
  chmodSync(postgrestBin, 0o755);
}

async function main() {
  ensureImage('postgres:16-alpine', 'public.ecr.aws/docker/library/postgres:16-alpine');
  ensureImage('redis:7-alpine', 'public.ecr.aws/docker/library/redis:7-alpine');
  ensureImage('alpine:3.20-amd64', 'public.ecr.aws/docker/library/alpine:3.20', 'linux/amd64');
  ensurePostgrestBinary();

  console.log('Starting local PostgreSQL, PostgREST and Redis containers...');
  run('docker', [
    'compose', '-f', 'docker-compose.local-infra.yml',
    'up', '-d', '--pull', 'never', '--wait',
  ]);

  const databaseUrl = 'postgresql://postgres:local-dev-only@127.0.0.1:5432/ai_website?schema=public';
  console.log('Applying Prisma migrations to local PostgreSQL...');
  run('node', ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    cwd: backendDir,
    env: { DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl },
  });

  console.log('Applying auth compatibility schema and PostgREST roles/grants...');
  const sql =
    readFileSync(join(backendDir, 'scripts/local-postgres-init.sql'), 'utf8') +
    '\n' +
    readFileSync(join(backendDir, 'scripts/local-postgrest-grants.sql'), 'utf8');
  run(
    'docker',
    ['exec', '-i', 'ai-website-local-postgres', 'psql', '-U', 'postgres', '-d', 'ai_website', '-v', 'ON_ERROR_STOP=1'],
    { input: sql },
  );

  console.log('Waiting for PostgREST schema cache...');
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch('http://127.0.0.1:54321/');
      if (res.ok) break;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 1000));
    if (i === 29) throw new Error('PostgREST did not become ready on http://127.0.0.1:54321');
  }

  console.log('\nLocal data stack is ready:');
  console.log('  PostgreSQL : postgresql://postgres:local-dev-only@127.0.0.1:5432/ai_website');
  console.log('  PostgREST  : http://127.0.0.1:54321');
  console.log('  Redis      : redis://127.0.0.1:6379/0');
  console.log('\nStart the backend locally with:');
  console.log('  npm run start:local --prefix backend');
}

main().catch((err) => {
  console.error(`\nLocal stack setup failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
