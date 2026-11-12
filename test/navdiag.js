/* 诊断：导航图连通性 + 孤立点 + 路点高度错位 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const window = { document: { createElement: () => ({ getContext: () => ({}) }) }, devicePixelRatio: 1, addEventListener() { } };
window.window = window;
const ctx = vm.createContext(window);
for (const f of ['js/util/math.js', 'js/util/rng.js', 'js/game/collision.js', 'js/engine/nav.js', 'js/game/maps.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
const { MAPS, COL, NAV } = window;

// 与 js/game/entities.js 的 PHYS.stepHeight 一致：实体最多能踏上 0.46m 的落差
const STEP = 0.46;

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

  // 路点高度校验：路点声明的 y 必须正好等于它所在处可站立的面高。
  // 早期版本用「向上 1.25m 的盒子是否碰到任何碰撞体」来判定，会把站在
  // 台阶上的路点误判成卡在障碍里（相邻高一级台阶必然被蹭到）。
  const wrong = [];
  map.waypoints.forEach((w, i) => {
    const p = w.length >= 3 ? w : [w[0], 0, w[1]];
    // 中心柱上所有「站得上去」的面：顶面不高于 声明y + 台阶容差
    let surf = -Infinity;
    for (const b of COL.boxes) {
      if (p[0] < b.min[0] || p[0] > b.max[0]) continue;
      if (p[2] < b.min[2] || p[2] > b.max[2]) continue;
      if (b.max[1] > p[1] + STEP) continue;   // 站不上去的（天花板 / 更高的块）
      if (b.max[1] > surf) surf = b.max[1];
    }
    const tag = i + ':[' + p.map(x => x.toFixed(0)).join(',') + ']';
    if (surf === -Infinity) wrong.push(tag + ' 悬空无地面');
    else if (Math.abs(p[1] - surf) > 0.05) {
      wrong.push(tag + ' 声明y=' + p[1].toFixed(2) + ' 实际站立面=' + surf.toFixed(2));
    }
  });
  console.log(' 高度错位: ' + (wrong.length ? wrong.join('  ') : '无'));
}
