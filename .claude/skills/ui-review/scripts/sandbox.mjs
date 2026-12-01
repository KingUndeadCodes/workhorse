#!/usr/bin/env node
/**
 * The throwaway Workhorse that /ui-review tests against.
 *
 * The API keeps its database and keys beside its own code (server/data), so a copy of the code alone starts with an empty
 * database and new keys. Nothing from the real server/data, and nothing from .env, is ever copied or passed on.
 *
 *   node sandbox.mjs prepare   copy the code into .ui-review/sandbox (starting over if a copy is already there)
 *   node sandbox.mjs api       run the copy's API on 127.0.0.1:8791        (launch.json: ui-review-api)
 *   node sandbox.mjs app       run the real app against it on localhost:5183 (launch.json: ui-review-app)
 *   node sandbox.mjs seed      fill the running copy with demo data and the awkward cases
 *   node sandbox.mjs sync      copy the code again, keeping the data (after changing server/ or domain/). Stop the API
 *                              first and start it again afterwards, so what answers is certainly the new code.
 *   node sandbox.mjs clean     delete the copy (reports in .ui-review/reports stay)
 */
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedExtras } from './seed-extras.mjs';

const SCRIPTS = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPTS, '../../../..');
const REVIEW = join(ROOT, '.ui-review');
const SANDBOX = join(REVIEW, 'sandbox');
const SERVER = join(SANDBOX, 'server');
const MARKER = join(SANDBOX, '.ui-review-sandbox');
const API_PID = join(SANDBOX, 'api.pid');

const API_PORT = 8791;
const APP_PORT = 5183;
const API_URL = `http://127.0.0.1:${API_PORT}`;

const fail = (message) => {
  console.error(`ui-review: ${message}`);
  process.exit(1);
};

/** Whether anything is answering on `port`, over either loopback address. */
async function inUse(port) {
  const probe = (host) =>
    new Promise((done) => {
      const socket = createConnection({ port, host });
      socket.once('connect', () => (socket.destroy(), done(true)));
      socket.once('error', () => done(false));
    });
  return (await probe('127.0.0.1')) || (await probe('::1'));
}

async function requireFreePorts() {
  for (const port of [API_PORT, APP_PORT]) {
    if (await inUse(port)) fail(`port ${port} is in use. Stop whatever is on it (an earlier review's servers?) and try again.`);
  }
}

/** Removes the copy, and only ever the copy: the folder must be the expected one and carry the marker `prepare` leaves. */
function removeSandbox() {
  if (!existsSync(SANDBOX)) return false;
  if (!existsSync(MARKER)) fail(`${SANDBOX} has no marker file, so it isn't one this script made. Not deleting it.`);
  rmSync(SANDBOX, { recursive: true, force: true }); // the node_modules link is removed, not followed
  return true;
}

function copyCode() {
  for (const part of ['domain', 'server/src', 'server/scripts']) {
    rmSync(join(SANDBOX, part), { recursive: true, force: true });
    cpSync(join(ROOT, part), join(SANDBOX, part), { recursive: true });
  }
  for (const file of ['server/package.json', 'server/tsconfig.json']) {
    if (existsSync(join(ROOT, file))) cpSync(join(ROOT, file), join(SANDBOX, file));
  }
}

async function prepare() {
  await requireFreePorts();
  if (!existsSync(join(ROOT, 'server/node_modules'))) fail('server/node_modules is missing. Run `npm install` in server/ first.');
  removeSandbox();
  mkdirSync(SERVER, { recursive: true });
  mkdirSync(join(REVIEW, 'reports'), { recursive: true });
  writeFileSync(MARKER, 'Made by .claude/skills/ui-review/scripts/sandbox.mjs. Safe to delete.\n');
  copyCode();
  symlinkSync(join(ROOT, 'server/node_modules'), join(SERVER, 'node_modules'), 'dir');
  if (existsSync(join(SERVER, 'data'))) fail('the new copy already has a data folder, which should be impossible. Stopping.');
  console.log(JSON.stringify({
    ok: true,
    sandbox: SANDBOX,
    app: `http://localhost:${APP_PORT}/`,
    api: API_URL,
    driveImport: `/@fs${join(SCRIPTS, 'drive.js')}`,
    reports: join(REVIEW, 'reports'),
  }, null, 2));
}

/** Only what a program needs to run. In particular no GitHub credentials or other settings from the shell or .env. */
function cleanEnv(extra) {
  const keep = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'TERM', 'SHELL', 'USER'];
  return { ...Object.fromEntries(keep.flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : []))), ...extra };
}

/** Runs a long-lived child, ending it when this process is told to stop. */
function run(command, args, options) {
  const child = spawn(command, args, { stdio: 'inherit', ...options });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal));
  child.on('exit', (code) => process.exit(code ?? 0));
  return child;
}

async function api() {
  if (!existsSync(MARKER)) fail('there is no copy yet. Run `sandbox.mjs prepare` first.');
  if (await inUse(API_PORT)) fail(`port ${API_PORT} is in use.`);
  writeFileSync(API_PID, String(process.pid));
  // Not watched: it runs the code it started with until it is stopped, so it can't restart halfway through a copy.
  run(join(SERVER, 'node_modules/.bin/tsx'), ['src/index.ts'], {
    cwd: SERVER,
    env: cleanEnv({
      PORT: String(API_PORT),
      WORKHORSE_HOST: '127.0.0.1',
      APP_URL: `http://localhost:${APP_PORT}`,
      // Nothing listens here, so an agent run in a review fails instead of using a real model on this computer.
      OLLAMA_HOST: 'http://127.0.0.1:9',
    }),
  });
}

async function app() {
  if (!existsSync(MARKER)) fail('there is no copy yet. Run `sandbox.mjs prepare` first.');
  // The app's own source, so a fix shows at once. Only where it sends requests, and its cache, differ from a normal run.
  run('npm', ['--prefix', join(ROOT, 'app'), 'run', 'dev', '--', '--port', String(APP_PORT), '--strictPort'], {
    cwd: ROOT,
    env: cleanEnv({ WORKHORSE_API: API_URL, VITE_CACHE_DIR: join(SANDBOX, 'vite-cache'), UI_REVIEW_SCRIPTS: SCRIPTS }),
  });
}

/** True if the process `api` recorded is still running, so what answers on the API port is the copy and nothing else. */
function sandboxApiRunning() {
  if (!existsSync(API_PID) || !existsSync(join(SERVER, 'data'))) return false;
  try {
    process.kill(Number(readFileSync(API_PID, 'utf8')), 0);
    return true;
  } catch {
    return false;
  }
}

async function seed() {
  if (!existsSync(MARKER)) fail('there is no copy yet. Run `sandbox.mjs prepare` first.');
  for (let attempt = 0; attempt < 60 && !(sandboxApiRunning() && (await inUse(API_PORT))); attempt++) {
    await new Promise((done) => setTimeout(done, 500));
  }
  if (!sandboxApiRunning() || !(await inUse(API_PORT))) fail("the copy's API isn't running. Start the ui-review-api preview first.");
  const result = spawnSync(join(SERVER, 'node_modules/.bin/tsx'), ['scripts/seed-demo.ts'], {
    cwd: SERVER,
    stdio: 'inherit',
    env: cleanEnv({ DEMO_API: API_URL }),
  });
  if (result.status !== 0) fail('the demo data could not be created (see above).');
  await seedExtras(API_URL, readFileSync(join(SERVER, 'scripts/seed-demo.ts'), 'utf8'));
}

async function sync() {
  if (!existsSync(MARKER)) fail('there is no copy to bring up to date.');
  if (await inUse(API_PORT)) fail("the copy's API is running. Stop the ui-review-api preview, run sync, then start it again.");
  copyCode();
  console.log('Copied the code again, keeping the data. Start the ui-review-api preview to run it.');
}

async function clean() {
  await requireFreePorts(); // deleting under a running server would leave it writing into a removed folder
  console.log(removeSandbox() ? 'Deleted the copy.' : 'There was no copy to delete.');
}

const commands = { prepare, api, app, seed, sync, clean };
const command = commands[process.argv[2]];
if (!command) fail(`usage: sandbox.mjs ${Object.keys(commands).join('|')}`);
await command();
