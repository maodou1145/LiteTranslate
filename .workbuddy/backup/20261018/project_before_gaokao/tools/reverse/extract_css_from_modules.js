/*
 * 从逆向出的模块源码里抽 CSS（classSelectors + @keyframes）→ CSS 文本
 * 用法：node tools/reverse/extract_css_from_modules.js <out目录>
 *
 * 背景：skill 的 extract_all.js 依赖 bundle 的捕获点，这个包的 VM 结构不同（render/css 抓不到），
 * 但 CSS 就躺在某个模块的 exports.classSelectors 里 —— 直接把那个模块执行一遍取出来即可。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const OUT = process.argv[2] || 'H:/LiteTranslate/_reverse/weardict/out';
const MOD_DIR = path.join(OUT, 'modules');
const CSS_DIR = path.join(OUT, 'css');

function deepStub() {
  const f = function () { return deepStub(); };
  return new Proxy(f, {
    get(_t, k) {
      if (k === 'then' || typeof k === 'symbol') return undefined;
      if (k === 'toString') return () => '';
      return deepStub();
    },
    apply() { return deepStub(); },
    has() { return true; }
  });
}

function loadModule(src) {
  const sandbox = {
    requireNative: () => deepStub(),
    $app: deepStub(),
    getApp: () => deepStub(),
    console: { log: () => { }, error: () => { }, warn: () => { } },
    setTimeout: () => 0, setInterval: () => 0, clearTimeout: () => { }, clearInterval: () => { },
  };
  vm.createContext(sandbox);
  const mod = { exports: {} };
  try {
    const fn = vm.runInContext('(' + src + ')', sandbox);
    if (typeof fn === 'function') fn(mod, mod.exports, () => deepStub());
  } catch (e) { return null; }
  return mod.exports;
}

/* ── 颜色：数字 → #RRGGBB；rgba() → #AARRGGBB（lite 不认 rgba 函数）── */
function hex(v) {
  const n = Number(v) >>> 0;
  return '#' + (n & 0xFFFFFF).toString(16).padStart(6, '0');
}
function fixRgba(s) {
  return String(s).replace(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/g,
    (m, r, g, b, a) => {
      const h = (x) => (+x).toString(16).padStart(2, '0');
      if (a === undefined || +a >= 1) return '#' + h(r) + h(g) + h(b);
      return '#' + h(Math.round(+a * 255)) + h(r) + h(g) + h(b);
    });
}
const NO_UNIT = ['opacity', 'fontWeight', 'zIndex', 'flexGrow', 'flexShrink', 'lineHeightRatio'];
const MS_UNIT = ['animationDuration', 'animationDelay', 'transitionDuration'];
function kebab(s) { return s.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()); }

function valOf(prop, v) {
  if (typeof v === 'number') {
    if (/color/i.test(prop)) return hex(v);
    if (NO_UNIT.includes(prop)) return String(v);
    if (MS_UNIT.includes(prop)) return v + 'ms';
    return v + 'px';
  }
  if (typeof v === 'string') return fixRgba(v);
  return String(v);
}

function toCss(obj) {
  const out = [];
  const kf = obj['@keyframes'];
  if (kf) {
    for (const name of Object.keys(kf)) {
      out.push('@keyframes ' + name + ' {');
      for (const fr of kf[name]) {
        const pct = (fr.time !== undefined ? fr.time : 0) + '%';
        const decls = [];
        for (const k of Object.keys(fr)) {
          if (k === 'time') continue;
          if (typeof fr[k] === 'object') {
            const inner = Object.keys(fr[k]).map((p) => kebab(p) + ': ' + valOf(p, fr[k][p]) + ';').join(' ');
            decls.push('  ' + kebab(k) + ': ' + Object.keys(fr[k]).map((p) => fr[k][p]).join(' ') + ';');
          } else {
            decls.push('  ' + kebab(k) + ': ' + valOf(k, fr[k]) + ';');
          }
        }
        out.push('  ' + pct + ' { ' + decls.join(' ').trim() + ' }');
      }
      out.push('}');
    }
  }
  const cs = obj.classSelectors || {};
  for (const cls of Object.keys(cs)) {
    const pseudo = [];
    const main = [];
    for (const prop of Object.keys(cs[cls])) {
      const v = cs[cls][prop];
      if (prop.includes(':')) {
        const [p, st] = prop.split(':');
        pseudo.push('.' + cls + ':' + st + ' { ' + kebab(p) + ': ' + valOf(p, v) + '; }');
      } else {
        main.push('  ' + kebab(prop) + ': ' + valOf(prop, v) + ';');
      }
    }
    if (main.length) out.push('.' + cls + ' {\n' + main.join('\n') + '\n}');
    out.push(...pseudo.map((p) => p));
  }
  return out.join('\n') + '\n';
}

function main() {
  if (!fs.existsSync(CSS_DIR)) fs.mkdirSync(CSS_DIR, { recursive: true });
  const pages = fs.readdirSync(MOD_DIR).filter((d) => fs.statSync(path.join(MOD_DIR, d)).isDirectory());
  for (const page of pages) {
    const dir = path.join(MOD_DIR, page);
    let found = 0;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.js')) continue;
      const exp = loadModule(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (!exp || typeof exp !== 'object') continue;
      const target = exp.classSelectors ? exp : (exp.default && exp.default.classSelectors ? exp.default : null);
      if (!target) continue;
      const css = toCss(target);
      fs.writeFileSync(path.join(CSS_DIR, page + '.css'), css, 'utf8');
      console.log('  %-14s %s  (%d 个类, %d B)', page, f, Object.keys(target.classSelectors || {}).length, css.length);
      found++;
      break;
    }
    if (!found) console.log('  %-14s (没找到 classSelectors)', page);
  }
}

main();
