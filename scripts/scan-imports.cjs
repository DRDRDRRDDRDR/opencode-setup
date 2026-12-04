// Verify that every bare import inside a plugin's shipped node_modules resolves
// to a package that is actually present.
//
// Why this exists: a dependency walk over package.json fields still misses things.
// @deepseek-ai/dsh-credentials-local imports @deepseek-ai/dsh-atomic-write, which
// is only a peer dependency, and the resulting bundle failed at load time with
// "Cannot find package '@deepseek-ai/dsh-atomic-write'". The only other place that
// surfaces is a user's log after install, so it is checked at build time here.
//
// Usage: node scan-imports.cjs <pluginDir>
// Exit 0 when every bare specifier resolves, 1 with a list when it does not.

const fs = require('node:fs');
const path = require('node:path');
const { builtinModules } = require('node:module');

const pluginDir = process.argv[2];
if (!pluginDir) {
  console.error('usage: node scan-imports.cjs <pluginDir>');
  process.exit(2);
}

const nodeModules = path.join(pluginDir, 'node_modules');
if (!fs.existsSync(nodeModules)) {
  console.log('no node_modules, nothing to check');
  process.exit(0);
}

const builtins = new Set(builtinModules);

// Test, benchmark and build-script directories import dev tools that are
// deliberately not shipped. Scanning them produces noise, not signal.
const skipDir = new Set(['test', 'tests', '__tests__', 'bench', 'benchmark', 'benchmarks', 'example', 'examples', 'docs', 'scripts', 'coverage']);

// Config files and fixtures are never loaded by the plugin at runtime.
const skipFile = /(^|\/)(eslint\.config\.(m?js|cjs)|\.eslintrc[^/]*|[^/]*\.test\.(m?js|cjs)|[^/]*\.spec\.(m?js|cjs)|[^/]*\.bench\.(m?js|cjs)|[^/]*\.d\.ts)$/;

function walk(dir, out, depth) {
  if (depth > 14) return out;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules') continue;
      if (skipDir.has(e.name.toLowerCase())) continue;
      walk(p, out, depth + 1);
    } else if (/\.(js|mjs|cjs)$/.test(e.name)) {
      const rel = path.relative(nodeModules, p).replace(/\\/g, '/');
      // install/ and build helpers are not loaded at plugin runtime
      if (/(^|\/)(install|build)\//.test(rel)) continue;
      if (skipFile.test(rel)) continue;
      // bin entry points are CLI tools inside a dependency, not plugin code
      if (/(^|\/)bin\.js$/.test(rel)) continue;
      // loose dev fixtures that do not live in a test/ directory
      if (/(^|\/)(bench|benchmark|tests?|spec|fixtures?)\.(m?js|cjs)$/.test(rel)) continue;
      out.push(p);
    }
  }
  return out;
}

const files = walk(nodeModules, [], 0);

function packageNameOf(spec) {
  if (spec.startsWith('@')) {
    const parts = spec.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : null;
  }
  return spec.split('/')[0];
}

const missing = new Map();
// Matches: import ... from 'x' | export ... from 'x' | import 'x' | require('x')
const patterns = [
  /(?:^|[^.\w$])(?:import|export)\s+(?:[^'"]*?\sfrom\s*)?['"]([^'"\n]+)['"]/g,
  /require\(\s*['"]([^'"\n]+)['"]\s*\)/g,
];

// Optional native/platform packages are resolved inside try/catch by the packages
// that use them. sharp ships code for every platform and picks one at runtime;
// re2 and itty-router are optional accelerators. Their absence is expected.
const optionalPatterns = [
  /^@img\/sharp-(darwin|linux|linuxmusl|win32|freebsd|webcontainers|wasm)/,
  /^@img\/sharp-libvips/,
  /^@wreq-js\/binding-/,
  /^@esbuild\//,
  /^@rollup\/rollup-/,
  /^lightningcss-/,
  /^(re2|itty-router|supports-color|ejs|@cfworker\/json-schema|node-addon-api|node-gyp)$/,
];

// Supplied by the desktop host or the OpenCode binary, never by the bundle.
// @deepseek-ai/dsh-client-ui-primitives is referenced by the vendored Jet Hub GUI
// bundle and exists only inside the desktop app.
const hostProvided = new Set([
  '@opencode/plugin',
  '@deepseek-ai/dsh-client-ui-primitives',
]);

function isOptional(name) {
  if (hostProvided.has(name)) return true;
  return optionalPatterns.some((re) => re.test(name));
}

// A bare specifier has to look like a package name. The import regex also catches
// fragments of generated code such as "+ String(name) +" and "SE", which are not
// packages and would only add noise.
function looksLikePackage(name) {
  if (!name) return false;
  if (name.includes(' ')) return false;
  // A real package name is at least two characters and contains a letter.
  if (name.length < 2) return false;
  if (!/[a-z]/i.test(name)) return false;
  // Minified code produces fragments like "SE" that pass the shape test but are
  // not package names. Real names are lowercase or kebab/snake case; an all-caps
  // two-letter token is noise.
  if (/^[A-Z]{1,3}$/.test(name)) return false;
  if (name.startsWith('@')) return /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/i.test(name);
  return /^[a-z0-9][a-z0-9._-]*$/i.test(name);
}

for (const file of files) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  for (const re of patterns) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      const spec = m[1];
      if (!spec) continue;
      // relative, absolute, protocol and template specifiers are not packages
      if (spec.startsWith('.') || spec.startsWith('/') || spec.includes('${')) continue;
      if (spec.startsWith('node:') || spec.startsWith('data:') || spec.startsWith('http')) continue;

      const name = packageNameOf(spec);
      if (!name) continue;
      if (builtins.has(name)) continue;
      if (builtins.has(name.split('/')[0])) continue;
      if (isOptional(name)) continue;
      if (!looksLikePackage(name)) continue;

      if (!fs.existsSync(path.join(nodeModules, name, 'package.json'))) {
        if (!missing.has(name)) missing.set(name, new Set());
        missing.get(name).add(path.relative(pluginDir, file).replace(/\\/g, '/'));
      }
    }
  }
}

if (missing.size === 0) {
  console.log(`OK: ${files.length} files scanned, every bare import resolves`);
  process.exit(0);
}

console.log(`MISSING ${missing.size} package(s):`);
for (const [name, from] of [...missing.entries()].sort()) {
  console.log(`  ${name}`);
  for (const f of [...from].slice(0, 2)) console.log(`      imported by ${f}`);
}
process.exit(1);
