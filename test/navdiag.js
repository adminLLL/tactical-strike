/* 诊断：导航图连通性 + 孤立点 + 卡墙点 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const window = { document: { createElement: () => ({ getContext: () => ({}) }) }, devicePixelRatio: 1, addEventListener() { } };
window.window = window;
const ctx = vm.createContext(window);
for (const f of ['js/util/math.js', 'js/util/rng.js', 'js/game/collision.js', 'js/engine/nav.js', 'js/game/maps.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
const { MAPS, COL, NAV } = window;
for (const map of MAPS) {
  COL.init(map);
  NAV.build(map);
  // 连通性 BFS
  const seen = new Set([0]); const q = [0];
  while (q.length) {
    const n = q.pop();
    for (const nb of NAV.nodes[n].links) if (!seen.has(nb)) { seen.add(nb); q.push(nb); }
  }
  const unreachable = [];
  NAV.nodes.forEach((n, i) => { if (!seen.has(i)) unreachable.push(i + ':[' + n.p.map(x => x.toFixed(0)).join(',') + ']'); });
  const iso = [];
  NAV.nodes.forEach((n, i) => { if (!n.links.length) iso.push(i + ':[' + n.p.map(x => x.toFixed(0)).join(',') + ']'); });
  console.log('\n== ' + map.name + ' (' + NAV.nodes.length + ' 节点) ==');
  console.log(' 连通分量: ' + seen.size + '/' + NAV.nodes.length);
  console.log(' 不可达: ' + (unreachable.length ? unreachable.join(' ') : '无'));
  console.log(' 孤立: ' + (iso.length ? iso.join(' ') : '无'));
  const inside = [];
  map.waypoints.forEach((w, i) => {
    const p = w.length >= 3 ? w : [w[0], 0, w[1]];
    const hits = [];
    COL.overlap([p[0] - 0.4, p[1] + 0.35, p[2] - 0.4], [p[0] + 0.4, p[1] + 1.6, p[2] + 0.4], hits);
    if (hits.length) inside.push(i + ':[' + p.map(x => x.toFixed(0)).join(',') + ']');
  });
  console.log(' 卡在障碍里: ' + (inside.length ? inside.join(' ') : '无'));
}
