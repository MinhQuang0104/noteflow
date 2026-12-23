#!/usr/bin/env node
// Verifies that the files agent-kit installed still match .agents/kit.lock.json.
// Standalone on purpose: it is copied into projects and must import nothing from the kit.
// The kit's own lib/ imports the helpers below, so both sides hash and parse the same way.
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LOCK_PATH = '.agents/kit.lock.json';
export const LOCK_SCHEMA = 'agent-kit-lock-v1';
export const BEGIN = '<!-- agent-kit:begin -->';
export const END = '<!-- agent-kit:end -->';

// latin1 maps bytes one to one, so this hashes the raw bytes with CRLF turned into LF.
export function hash(content) {
  const lf = Buffer.from(content).toString('latin1').replaceAll('\r\n', '\n');
  return createHash('sha256').update(lf, 'latin1').digest('hex');
}

export function parseJson(text) {
  return JSON.parse(text.replace(/^\uFEFF/, ''));
}

/** null: no markers. 'broken': missing, duplicated or reversed. Otherwise offsets of the text between them. */
export function findBlock(text) {
  const begins = [];
  const ends = [];
  for (const match of text.matchAll(/[^\n]*\n|[^\n]+$/g)) {
    const line = match[0].replace(/^\uFEFF/, '').trimEnd();
    if (line === BEGIN) begins.push({ after: match.index + match[0].length, at: match.index });
    if (line === END) ends.push(match.index);
  }
  if (!begins.length && !ends.length) return null;
  if (begins.length !== 1 || ends.length !== 1 || ends[0] <= begins[0].at) return 'broken';
  return { innerStart: begins[0].after, innerEnd: ends[0] };
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isSafeKey = (key) => !path.posix.isAbsolute(key) && !path.win32.isAbsolute(key)
  && !/^[a-z]:/i.test(key) && !key.split(/[\\/]/).includes('..');

/** Throws with a readable message when the text is not a usable lock. */
export function parseLock(text) {
  const lock = parseJson(text);
  if (!isObject(lock) || lock.schema !== LOCK_SCHEMA) throw new Error(`schema is not ${LOCK_SCHEMA}`);
  for (const key of ['managed', 'blocks', 'permissions', 'overrides']) {
    if (!isObject(lock[key])) throw new Error(`"${key}" is not an object`);
  }
  if (!Array.isArray(lock.modules)) throw new Error('"modules" is not an array');
  for (const [file, value] of [...Object.entries(lock.managed), ...Object.entries(lock.blocks)]) {
    if (!/^[0-9a-f]{64}$/.test(value)) throw new Error(`bad hash for ${file}`);
  }
  for (const [file, rules] of Object.entries(lock.permissions)) {
    if (!Array.isArray(rules?.allow) || !Array.isArray(rules?.deny)) throw new Error(`bad permissions for ${file}`);
  }
  return lock;
}

export const hasReason = (overrides, file) =>
  Object.hasOwn(overrides, file) && typeof overrides[file] === 'string' && overrides[file].trim() !== '';

export function check(root) {
  const problems = [];
  const read = (file) => {
    try {
      return readFileSync(path.join(root, file));
    } catch {
      return null;
    }
  };
  const fail = (file, reason) => problems.push({ path: file, reason });

  const raw = read(LOCK_PATH);
  let lock;
  try {
    if (!raw) throw new Error('file is missing');
    lock = parseLock(raw.toString('utf8'));
    const unsafe = ['managed', 'blocks', 'permissions'].flatMap((k) => Object.keys(lock[k])).find((f) => !isSafeKey(f));
    if (unsafe) throw new Error(`unsafe path ${unsafe}`);
  } catch (error) {
    fail(LOCK_PATH, `missing or invalid lock: ${error.message}`);
    return { status: 'drift', problems, overrides: {} };
  }

  const { overrides } = lock;
  for (const file of Object.keys(overrides)) {
    if (!hasReason(overrides, file)) fail(file, 'override without a reason');
  }
  for (const [file, expected] of Object.entries(lock.managed)) {
    if (hasReason(overrides, file)) continue;
    const content = read(file);
    if (!content) fail(file, 'managed file is missing');
    else if (hash(content) !== expected) fail(file, 'managed file differs from the lock');
  }
  for (const [file, expected] of Object.entries(lock.blocks)) {
    if (hasReason(overrides, file)) continue;
    const text = read(file)?.toString('utf8');
    const block = text === undefined ? null : findBlock(text);
    if (!block || block === 'broken') fail(file, 'agent-kit block is missing or its markers are broken');
    else if (hash(text.slice(block.innerStart, block.innerEnd)) !== expected) fail(file, 'agent-kit block differs from the lock');
  }
  for (const [file, rules] of Object.entries(lock.permissions)) {
    let permissions = {};
    try {
      permissions = parseJson(read(file)?.toString('utf8') ?? '{}').permissions ?? {};
    } catch {
      fail(file, 'invalid JSON');
      continue;
    }
    for (const key of ['allow', 'deny']) {
      const present = Array.isArray(permissions[key]) ? permissions[key] : [];
      for (const rule of rules[key]) {
        if (!present.includes(rule)) fail(file, `kit permission rule is gone: ${key} ${rule}`);
      }
    }
  }
  return { status: problems.length ? 'drift' : 'ok', problems, overrides };
}

function main(args) {
  if (args.some((arg) => arg !== '--json')) {
    console.error('usage: node .agents/kit/kit-check.mjs [--json]');
    return 2;
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const result = check(root);
  if (args.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    for (const { path: file, reason } of result.problems) console.log(`FAIL ${file}: ${reason}`);
    for (const [file, reason] of Object.entries(result.overrides)) console.log(`OVERRIDE ${file}: ${reason}`);
    console.log(result.status === 'ok' ? 'kit-check: ok' : `kit-check: ${result.problems.length} problem(s)`);
  }
  return result.status === 'ok' ? 0 : 3;
}

// Compare real paths: a mismatch here would skip main() and pass silently.
const real = (file) => {
  try {
    return realpathSync.native(file);
  } catch {
    return null;
  }
};
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
