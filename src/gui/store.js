'use strict';

const fs = require('fs');
const path = require('path');

const config = require('../config');
const fields = require('./fields');

/** Effective values for the form: shell > settings file > defaults. */
function effective() {
  const env = { ...config.readEnvFile(envFile()), ...process.env };
  const values = {};
  const defaults = {};
  const shellOverrides = [];

  for (const key of fields.KEYS) {
    if (Object.prototype.hasOwnProperty.call(process.env, key)) shellOverrides.push(key);
    values[key] = Object.prototype.hasOwnProperty.call(env, key)
      ? String(env[key])
      : String(config.DEFAULTS[key] ?? '');
    defaults[key] = String(config.DEFAULTS[key] ?? '');
  }

  return { values, defaults, shellOverrides };
}

/** Keep only known keys, force them to single-line strings. */
function pick(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Settings must be an object of key/value pairs.');
  }

  const values = {};
  for (const key of fields.KEYS) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    const raw = input[key];
    if (raw !== null && typeof raw === 'object') {
      throw new Error(`${fields.labelFor(key)} must be a single value.`);
    }
    const value = String(raw ?? '');
    if (/[\r\n]/.test(value)) {
      throw new Error(`${fields.labelFor(key)} must be a single line.`);
    }
    values[key] = value.trim();
  }
  return values;
}

function humanize(message) {
  const keys = [...fields.KEYS].sort((a, b) => b.length - a.length);
  let out = String(message);
  for (const key of keys) {
    out = out.replace(new RegExp(`\\b${key}\\b`, 'g'), `${fields.labelFor(key)} (${key})`);
  }
  return out;
}

/**
 * Throws a short, human-readable message for missing required values, then lets
 * config.js run its own semantic validation.
 */
function assertValid(values) {
  const missing = fields.GROUPS.flatMap((group) => group.fields).filter(
    (field) => field.required && !String(values[field.key] ?? '').trim()
  );
  if (missing.length) {
    throw new Error(
      `Required: ${missing.map((field) => `${field.label} (${field.key})`).join(', ')}.`
    );
  }

  try {
    return config.build(values);
  } catch (error) {
    throw new Error(humanize(error.message));
  }
}

/** Returns an error message instead of throwing, for read-only displays. */
function check(values) {
  try {
    assertValid(values);
    return null;
  } catch (error) {
    return error.message;
  }
}

function encode(value) {
  const text = String(value).trim();
  if (!text) return '';
  if (/[\r\n]/.test(text)) throw new Error('A setting cannot contain a line break.');

  // config.js strips one matching pair of surrounding quotes. If the value
  // itself starts and ends with a quote, wrap it in the other kind.
  const quote = text[0];
  if ((quote === '"' || quote === "'") && text.endsWith(quote)) {
    const other = quote === '"' ? "'" : '"';
    if (!text.includes(other)) return `${other}${text}${other}`;
  }
  return text;
}

/**
 * Updates the given keys in an .env file, preserving comments and any unknown
 * lines. When no .env exists, .env.example is used as the starting template so
 * the file keeps its documentation.
 */
function save(values, file = envFile()) {
  const entries = Object.entries(values).filter(([key]) => fields.BY_KEY[key]);
  if (!entries.length) return { file, keys: [] };

  let base = '';
  if (fs.existsSync(file)) {
    base = fs.readFileSync(file, 'utf8');
  } else {
    const template = path.join(config.ROOT, '.env.example');
    if (fs.existsSync(template)) base = fs.readFileSync(template, 'utf8');
  }

  const wanted = new Map(entries);
  const activeKeys = new Set();
  for (const line of base.split(/\r?\n/)) {
    const match = /^([A-Z][A-Z0-9_]*)\s*=/.exec(line);
    if (match && wanted.has(match[1])) activeKeys.add(match[1]);
  }

  const written = new Set();
  const output = [];

  for (const line of base.split(/\r?\n/)) {
    const active = /^([A-Z][A-Z0-9_]*)\s*=/.exec(line);
    if (active && wanted.has(active[1])) {
      const key = active[1];
      if (written.has(key)) continue;
      output.push(`${key}=${encode(wanted.get(key))}`);
      written.add(key);
      continue;
    }

    const commented = /^#\s*([A-Z][A-Z0-9_]*)\s*=(.*)$/.exec(line);
    if (commented && wanted.has(commented[1])) {
      const key = commented[1];
      if (!activeKeys.has(key) && !written.has(key)) {
        output.push(`${key}=${encode(wanted.get(key))}`);
        written.add(key);
        continue;
      }
    }

    output.push(line);
  }

  const missing = entries.filter(([key]) => !written.has(key));
  if (missing.length) {
    if (output.length && output[output.length - 1] !== '') output.push('');
    output.push('# ─── Saved from the GUI ───────────────────────────────────────────────────');
    for (const [key, value] of missing) {
      output.push(`${key}=${encode(value)}`);
      written.add(key);
    }
  }

  const text = `${output.join('\n').replace(/\n+$/, '')}\n`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);

  return { file, keys: [...written] };
}

function envFile() {
  const override = process.env.GUI_ENV_FILE;
  return override ? path.resolve(config.ROOT, override) : path.join(config.ROOT, '.env');
}

/** True when a setting is explicitly present in the shell or the env file. */
function isConfigured(key) {
  if (Object.prototype.hasOwnProperty.call(process.env, key)) return true;
  return Object.prototype.hasOwnProperty.call(config.readEnvFile(envFile()), key);
}

function displayPath(file) {
  const relative = path.relative(config.ROOT, file);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : file;
}

module.exports = {
  effective,
  pick,
  assertValid,
  check,
  save,
  envFile,
  isConfigured,
  displayPath,
  humanize,
};
