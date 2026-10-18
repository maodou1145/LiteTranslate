/*
 * 从页面 bundle 里抽 render 模块（含 _c( 的 exports 模块）→ dump 供 gen_hml.js 反编译
 * 用法：node tools/reverse/extract_render.js <hap根> <out目录>
 */
const fs = require('fs');
const path = require('path');
const lib = require('C:/Users/maodou/.workbuddy/skills/lite-wearable-hap-reverse/scripts/lib_bundle.js');

const hapRoot = process.argv[2];
const out = process.argv[3];
const jsRoot = path.join(hapRoot, 'assets', 'js', 'default');
const cfg = JSON.parse(fs.readFileSync(path.join(hapRoot, 'config.json'), 'utf8'));
const pages = cfg.module.js[0].pages;

const parseBundle = lib.parseBundle || lib.default || lib;

if (!fs.existsSync(path.join(out, 'render'))) fs.mkdirSync(path.join(out, 'render'), { recursive: true });

for (const p of pages) {
  const rel = String(p).replace(/^pages\//, '');
  const key = rel.split('/').pop();
  const src = fs.readFileSync(path.join(jsRoot, 'pages', rel + '.js'), 'utf8');
  const r = parseBundle(src);
  if (!r || !r.modules) { console.log('FAIL', key); continue; }
  let found = 0;
  for (const m of r.modules) {
    if (/_c\(/.test(m.src) && /exports/.test(m.src) && !/classSelectors/.test(m.src)) {
      fs.writeFileSync(path.join(out, 'render', key + '.render.js'), m.src, 'utf8');
      found++;
    }
  }
  console.log('  %-14s render 模块 %d 个（%d mods）', key, found, r.modules.length);
}
