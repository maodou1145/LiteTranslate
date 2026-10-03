/*
 * 把 extract_render.js dump 出的「模块包装」执行一遍，取出内层 render 函数源码
 * （gen_hml.js 需要裸的 function(e){var t=e||this;return _c(...)} 格式）
 * 用法：node tools/reverse/unwrap_render.js <render目录>
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const dir = process.argv[2];

function deepStub() {
  const f = function () { return deepStub(); };
  return new Proxy(f, {
    get(_t, k) {
      if (k === 'then' || typeof k === 'symbol') return undefined;
      if (k === 'toString') return () => '';
      return deepStub();
    },
    apply() { return deepStub(); }, has() { return true; }
  });
}

for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.render.js'))) {
  const p = path.join(dir, f);
  const src = fs.readFileSync(p, 'utf8');
  const sandbox = { console: { log() { } }, setTimeout: () => 0, requireNative: () => deepStub(), $app: deepStub(), getApp: () => deepStub() };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  try {
    const outer = vm.runInContext('(' + src + ')', sandbox);
    const mod = { exports: {} };
    outer(mod, mod.exports, () => deepStub());
    const render = mod.exports;
    if (typeof render !== 'function') { console.log('SKIP', f, '(exports 不是函数)'); continue; }
    const code = render.toString();
    fs.writeFileSync(p, code, 'utf8');
    console.log('  %-22s -> %d B', f, code.length);
  } catch (e) {
    console.log('  ERR', f, e.message);
  }
}
