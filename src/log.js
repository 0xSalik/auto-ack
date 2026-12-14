'use strict';

const fs = require('fs');
const path = require('path');

function timestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

/**
 * Writes the same timestamped lines to the console (unless quiet) and to a
 * fresh file under LOG_DIR. The caller is responsible for close().
 */
function createLogger(cfg, kind, { quiet = false, sink } = {}) {
  fs.mkdirSync(cfg.logging.dir, { recursive: true });
  const file = path.join(cfg.logging.dir, `${kind}-${timestamp()}.log`);
  const stream = fs.createWriteStream(file, { flags: 'a' });
  const log = (message) => {
    const line = `[${new Date().toLocaleTimeString('en-GB')}] ${message}`;
    if (!quiet) console.log(line);
    stream.write(`${line}\n`);
    if (typeof sink === 'function') sink(line);
  };
  const close = () =>
    new Promise((resolve) => {
      stream.end(resolve);
    });
  return { log, file, close };
}

module.exports = { createLogger, timestamp };
