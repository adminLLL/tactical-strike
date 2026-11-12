/* Bot 行为质量诊断 */
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm');
const ROOT=path.resolve(__dirname,'..');
const window={document:{createElement:()=>({getContext:()=>({})})},devicePixelRatio:1,addEventListener(){}};
window.setTimeout=setTimeout; window.window=window;
const ctx=vm.createContext(window);
for(const f of ['js/util/math.js','js/util/rng.js','js/game/collision.js','js/engine/nav.js','js/game/maps.js','js/game/weapons.js','js/game/entities.js','js/game/bots.js','js/game/grenades.js','js/game/match.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT,f),'utf8'),ctx,{filename:f});
const {MAPS,Match,COL}=window;
const dt=1/60;
for(const map of MAPS){
  const m=new Match(map,{maxRounds:16}); m.setMap(map);
  m.addLocal('T','玩家');
  for(let i=0;i<4;i++) m.addBot('T','T'+i);
  for(let i=0;i<5;i++) m.addBot('CT','CT'+i);
  m.startMatch();
  const startPos = m.entities.map(e=>e.pos.slice());
  let kills=0, rounds=0, plants=0, shots=0, seen=0;
  m.on('kill',()=>kills++); m.on('roundend',()=>rounds++); m.on('bombplanted',()=>plants++);
  m.on('sfx',(s)=>{ if(s.name==='shot') shots++; });
  const t0=Date.now();
  for(let i=0;i<60*260;i++){
    m.update(dt,{f:0,r:0,yaw:0,pitch:0,fire:false,use:false});
    for(const b of m.entities) if(b.bot && b.bot.target) seen++;
  }
  const ms=Date.now()-t0;
  const moved = m.entities.map((e,i)=>Math.hypot(e.pos[0]-startPos[i][0],e.pos[2]-startPos[i][2]).toFixed(1));
  const states={};
  for(const b of m.entities) if(b.bot) states[b.bot.state]=(states[b.bot.state]||0)+1;
  console.log('\n== '+map.name+' ==');
  console.log(' 仿真 260s 耗时 '+ms+'ms ('+(ms/260).toFixed(1)+'ms/游戏秒) | 击杀 '+kills+' | 回合结束 '+rounds+' | 安放 '+plants+' | 开火 '+shots);
  console.log(' 比分 T:'+m.score.T+' CT:'+m.score.CT+' | 当前阶段 '+m.phase+' | 回合 '+m.round+' | 命中 '+m.stats.shotsHit+'/'+m.stats.shotsFired);
  console.log(' Bot 状态分布:',JSON.stringify(states));
  console.log(' 各实体位移:',moved.join(' '));
}
