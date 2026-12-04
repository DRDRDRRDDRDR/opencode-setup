// Parallel ranged download for large release assets.
//
// The GitHub release CDN throttles per connection: one stream measured 11-19 KB/s
// while several parallel range requests from the same host reached 166 KB/s. A
// single 275 MB download can otherwise take hours.
//
// Usage: node pget.cjs <url> <outfile> [parts] [proxy]
//
// Kept in the repository because make-bundle.ps1 and manual downloads both hit the
// same problem; this is the version that was actually tested.

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const url = process.argv[2];
const out = process.argv[3];
const parts = Number(process.argv[4] || 12);
const proxy = process.argv[5] || process.env.HTTPS_PROXY || '';

if (!url || !out) {
  console.error('usage: node pget.cjs <url> <outfile> [parts] [proxy]');
  process.exit(2);
}

function run(args, timeout = 900000) {
  return new Promise((resolve) => {
    execFile('curl.exe', args, { timeout, maxBuffer: 1 << 20 }, (err, stdout) => {
      resolve({ code: err ? (err.code ?? 1) : 0, out: String(stdout || '').trim() });
    });
  });
}

function proxyArgs() {
  return proxy ? ['--proxy', proxy] : ['--noproxy', '*'];
}

async function headSize(target) {
  // A HEAD request is not reliable here: the signed CDN URL sometimes answers
  // without content-length. Ask for one byte and read Content-Range instead,
  // which reports the full size as "bytes 0-0/<total>".
  const r = await run(['-sS', '-L', '--http1.1', '--max-time', '90', ...proxyArgs(),
    '-r', '0-0', '-o', 'NUL', '-D', '-', target], 150000);
  const range = r.out.match(/content-range:\s*bytes\s+\d+-\d+\/(\d+)/i);
  if (range) return Number(range[1]);
  const length = r.out.match(/content-length:\s*(\d+)/i);
  if (length) return Number(length[1]);
  return 0;
}

async function resolveFinal(target) {
  const r = await run(['-sS', '-L', '--http1.1', '--max-time', '60', ...proxyArgs(),
    '-o', 'NUL', '-w', '%{url_effective}', '-r', '0-1023', target], 120000);
  const lines = r.out.split(/\r?\n/).filter(Boolean);
  return lines[lines.length - 1] || target;
}

(async () => {
  const final = await resolveFinal(url);
  console.log('final host:', new URL(final).host);
  const total = await headSize(final);
  if (!total || total < 1024) throw new Error('could not determine file size');
  console.log('total bytes:', total);

  const partSize = Math.ceil(total / parts);
  const dir = path.dirname(out);
  const stem = path.basename(out);
  fs.mkdirSync(dir, { recursive: true });

  const tasks = [];
  for (let i = 0; i < parts; i++) {
    const start = i * partSize;
    const end = Math.min(total - 1, start + partSize - 1);
    if (start > end) continue;
    tasks.push({
      i, start, end,
      want: end - start + 1,
      file: path.join(dir, `${stem}.p${String(i).padStart(2, '0')}`),
      done: false,
    });
  }
  tasks.forEach((t) => { try { fs.unlinkSync(t.file); } catch {} });

  const deadline = Date.now() + 40 * 60 * 1000;
  let round = 0;
  while (Date.now() < deadline && tasks.some((t) => !t.done)) {
    round++;
    const batch = tasks.filter((t) => !t.done).map((t) => {
      const have = fs.existsSync(t.file) ? fs.statSync(t.file).size : 0;
      if (have >= t.want) { t.done = true; return null; }
      const from = t.start + have;
      const scratch = `${t.file}.recv`;
      try { fs.unlinkSync(scratch); } catch {}
      const args = ['-L', '--fail', '--silent', '--show-error', '--http1.1',
        '--connect-timeout', '20', '--speed-limit', '20000', '--speed-time', '30',
        '-r', `${from}-${t.end}`, '-o', scratch, ...proxyArgs(), final];
      return new Promise((resolve) => {
        execFile('curl.exe', args, { timeout: 900000, maxBuffer: 1 << 20 }, () => {
          try {
            if (fs.existsSync(scratch)) {
              const buf = fs.readFileSync(scratch);
              fs.unlinkSync(scratch);
              if (buf.length) fs.appendFileSync(t.file, buf);
            }
          } catch {}
          resolve();
        });
      });
    }).filter(Boolean);

    if (batch.length === 0) break;
    await Promise.all(batch);

    let have = 0;
    for (const t of tasks) if (fs.existsSync(t.file)) have += fs.statSync(t.file).size;
    for (const t of tasks) {
      if (!t.done && fs.existsSync(t.file) && fs.statSync(t.file).size >= t.want) t.done = true;
    }
    const done = tasks.filter((t) => t.done).length;
    console.log(`round ${round}: ${done}/${tasks.length} parts, ${(have / 1048576).toFixed(1)}/${(total / 1048576).toFixed(1)} MB`);
  }

  if (tasks.some((t) => !t.done)) throw new Error('timed out with incomplete parts');

  const fd = fs.openSync(out, 'w');
  for (const t of tasks.sort((a, b) => a.i - b.i)) {
    fs.writeSync(fd, fs.readFileSync(t.file));
    fs.unlinkSync(t.file);
  }
  fs.closeSync(fd);

  const size = fs.statSync(out).size;
  console.log('joined size:', size, size === total ? 'OK' : 'MISMATCH');
  if (size !== total) process.exit(1);
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
