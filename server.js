
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' }, pingInterval: 25000, pingTimeout: 20000, maxHttpBufferSize: 1e5 });
const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'db');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_FILE = path.join(DATA_DIR, 'users.json');

app.use(express.json({ limit: '80kb' }));
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: process.env.NODE_ENV === 'production' ? '1d' : 0,
  etag: true,
  setHeaders: (res, p) => {
    if (/\.(png|jpg|wav|webp)$/.test(p)) res.setHeader('Cache-Control', 'public, max-age=86400');
  }
}));

const defaultDb = { users: {}, leaderboard: [], news: [{t:'Temporada Epoch', body:'Explorá 12 regiones, subí el pase y derrotá jefes mundiales.'}], createdAt: Date.now() };
let db = loadDb();
let saveTimer = null;
function loadDb(){ try { if (fs.existsSync(DB_FILE)) return JSON.parse(fs.readFileSync(DB_FILE,'utf8')); } catch(e){ console.error('DB corrupta:', e.message); } return defaultDb; }
function queueSave(){ clearTimeout(saveTimer); saveTimer = setTimeout(()=>fs.writeFile(DB_FILE, JSON.stringify(db,null,2),()=>{}), 1200); }
function uid(){ return crypto.randomBytes(9).toString('hex'); }
function cleanName(s){ return String(s||'').trim().replace(/[^a-zA-Z0-9_\-áéíóúñÁÉÍÓÚÑ ]/g,'').slice(0,18); }
function hashPass(pass, salt=crypto.randomBytes(16).toString('hex')){ const hash=crypto.pbkdf2Sync(String(pass), salt, 120000, 32, 'sha256').toString('hex'); return `${salt}:${hash}`; }
function verifyPass(pass, stored){ const [salt,h]=String(stored||'').split(':'); if(!salt||!h) return false; const test=hashPass(pass,salt).split(':')[1]; return crypto.timingSafeEqual(Buffer.from(test),Buffer.from(h)); }
function publicUser(u){ return { id:u.id, username:u.username, level:u.level||1, xp:u.xp||0, gold:u.gold||0, gems:u.gems||0, passXp:u.passXp||0, wins:u.wins||0, bossKills:u.bossKills||0, rating:u.rating||1000, friends:u.friends||[], requests:u.requests||[], sent:u.sent||[], inventory:u.inventory||[], character:u.character || defaultCharacter(u.username), settings:u.settings||{} }; }
function defaultCharacter(username='Hero'){ return { name: cleanName(username)||'Hero', race:'human', class:'ronin', gender:'neutral', hair:'storm', hairColor:'#4b3327', skinTone:'#d7a273', eyes:'#36e4ff', outfit:'#6b3cff', trim:'#f5d26b', aura:'#00d5ff', title:'Novato del Nexo', region:'sa-east' }; }
function levelForXp(xp){ return Math.max(1, Math.floor(Math.sqrt((xp||0)/110))+1); }
function addReward(u, xp=0,gold=0,gems=0,passXp=0){ u.xp=(u.xp||0)+xp; u.level=levelForXp(u.xp); u.gold=(u.gold||0)+gold; u.gems=(u.gems||0)+gems; u.passXp=(u.passXp||0)+passXp; }

const maps = {
  emerald_forest:{name:'Bosque Esmeralda', w:3400,h:2600, enemy:'goblin', boss:'forest_titan', tint:'#43e36f'},
  moon_city:{name:'Ciudad Luna Neón', w:3600,h:2500, enemy:'construct', boss:'void_colossus', tint:'#00d5ff'},
  frozen_peaks:{name:'Picos Helados', w:3300,h:2700, enemy:'wolf', boss:'lich_king', tint:'#bdf6ff'},
  ash_volcano:{name:'Volcán de Ceniza', w:3500,h:2600, enemy:'brute', boss:'dragon', tint:'#ff6530'},
  golden_desert:{name:'Desierto Dorado', w:3600,h:2600, enemy:'goblin', boss:'dragon', tint:'#ffd271'},
  violet_swamp:{name:'Pantano Violeta', w:3400,h:2500, enemy:'specter', boss:'lich_king', tint:'#b95cff'},
  ancient_ruins:{name:'Ruinas Antiguas', w:3400,h:2500, enemy:'spider', boss:'forest_titan', tint:'#f5d26b'},
  crystal_caves:{name:'Cuevas de Cristal', w:3300,h:2500, enemy:'specter', boss:'void_colossus', tint:'#79ddff'},
  obsidian_keep:{name:'Fortaleza Obsidiana', w:3500,h:2600, enemy:'construct', boss:'lich_king', tint:'#9c63ff'},
  coral_shore:{name:'Costa Coralina', w:3500,h:2500, enemy:'wolf', boss:'dragon', tint:'#3ffff2'},
  sakura_valley:{name:'Valle Sakura', w:3400,h:2500, enemy:'goblin', boss:'forest_titan', tint:'#ff8acb'},
  clockwork_factory:{name:'Factoría Mecánica', w:3600,h:2500, enemy:'construct', boss:'void_colossus', tint:'#ffb34a'}
};
const classes = {
  ronin:{hp:120, energy:100, speed:260, damage:18, range:80, skill:'Corte Lunar'},
  guardian:{hp:170, energy:90, speed:215, damage:15, range:70, skill:'Muro de Luz'},
  mystic:{hp:100, energy:145, speed:235, damage:24, range:180, skill:'Orbe Arcano'},
  ranger:{hp:108, energy:120, speed:275, damage:20, range:210, skill:'Lluvia de Flechas'},
  shadow:{hp:95, energy:135, speed:305, damage:22, range:90, skill:'Paso Umbral'},
  engineer:{hp:125, energy:110, speed:240, damage:21, range:200, skill:'Torreta Tesla'}
};

const socketsByUser = new Map();
const authed = new Map();
const rooms = new Map();
const inputs = new Map();

function makeRoom(ownerId, opts={}){
  const code = (opts.code || crypto.randomBytes(3).toString('hex')).toUpperCase();
  const mapId = maps[opts.map] ? opts.map : 'emerald_forest';
  const room = { code, ownerId, mapId, mode: opts.mode||'coop', difficulty: opts.difficulty||'normal', password: opts.password||'', players: new Map(), enemies: new Map(), particles: [], chat: [], started: Date.now(), tick:0, loot:[], bossSpawned:false };
  rooms.set(code, room); spawnWave(room, 14); return room;
}
function getRoomSummary(r){ return { code:r.code, ownerId:r.ownerId, mapId:r.mapId, mapName:maps[r.mapId].name, mode:r.mode, difficulty:r.difficulty, players:[...r.players.values()].map(p=>({id:p.id, username:p.username, level:p.level, character:p.character, hp:p.hp, maxHp:p.maxHp})), count:r.players.size, locked:!!r.password }; }
function enterRoom(socket, room, user){
  const c = user.character || defaultCharacter(user.username); const st=classes[c.class]||classes.ronin; const m=maps[room.mapId];
  const px=m.w/2 + Math.random()*220-110, py=m.h/2+Math.random()*220-110;
  room.players.set(user.id,{ id:user.id, socketId:socket.id, username:user.username, level:user.level||1, character:c, x:px, y:py, vx:0,vy:0, dir:0, hp:st.hp+(user.level||1)*5, maxHp:st.hp+(user.level||1)*5, energy:st.energy, maxEnergy:st.energy, speed:st.speed, damage:st.damage+(user.level||1)*1.5, range:st.range, class:c.class, attackCd:0, skillCd:0, dashCd:0, state:'idle', actionT:0, kills:0 });
  socket.join('room:'+room.code); authed.get(socket.id).roomCode=room.code;
  socket.emit('room:joined', getRoomSummary(room)); io.to('room:'+room.code).emit('room:update', getRoomSummary(room));
}
function leaveRoom(socket){ const a=authed.get(socket.id); if(!a||!a.roomCode) return; const room=rooms.get(a.roomCode); if(room){ room.players.delete(a.userId); socket.leave('room:'+room.code); io.to('room:'+room.code).emit('room:update', getRoomSummary(room)); if(room.players.size===0) rooms.delete(room.code); } a.roomCode=null; }
function spawnWave(room, count=10){ const m=maps[room.mapId]; for(let i=0;i<count;i++){ const id=uid(); const elite=Math.random()<0.12; const hp=(elite?125:65) * (room.difficulty==='hard'?1.5:1) * (room.difficulty==='nightmare'?2.3:1); room.enemies.set(id,{id,type:m.enemy, x:Math.random()*m.w, y:Math.random()*m.h, hp, maxHp:hp, damage:elite?18:10, speed:elite?125:90, elite, target:null, attackCd:0, state:'walk'}); } }
function spawnBoss(room){ if(room.bossSpawned) return; const m=maps[room.mapId]; const id=uid(); room.enemies.set(id,{id,type:m.boss,boss:true,x:m.w*.5,y:m.h*.28,hp:1300,maxHp:1300,damage:38,speed:75,elite:true,target:null,attackCd:0,state:'boss'}); room.bossSpawned=true; io.to('room:'+room.code).emit('system', `Apareció el jefe: ${m.boss.replace('_',' ')}.`); }
function collideWorld(p,m){ p.x=Math.max(40,Math.min(m.w-40,p.x)); p.y=Math.max(40,Math.min(m.h-40,p.y)); }
function dist2(a,b){ const dx=a.x-b.x, dy=a.y-b.y; return dx*dx+dy*dy; }
function damageEnemy(room, player, e, dmg){ e.hp-=dmg; e.hit=3; room.particles.push({x:e.x,y:e.y,v:`-${Math.round(dmg)}`,t:0.8,c:'#ffec99'}); if(e.hp<=0){ room.enemies.delete(e.id); player.kills++; const u=db.users[player.id]; if(u){ addReward(u, e.boss?420:45, e.boss?300:35, e.boss?8:0, e.boss?220:25); if(e.boss) { u.bossKills=(u.bossKills||0)+1; } queueSave(); } room.loot.push({id:uid(),x:e.x,y:e.y,type:Math.random()<.75?'coin':'gem', amount:e.boss?50:10, t:25}); if(e.boss) io.to('room:'+room.code).emit('sound','boss_roar'); else io.to('room:'+room.code).emit('sound','enemy_die'); } }
function updateRooms(dt){
  for(const room of rooms.values()){
    room.tick++; const m=maps[room.mapId];
    if(room.enemies.size<8) spawnWave(room, 7);
    const totalKills=[...room.players.values()].reduce((a,p)=>a+p.kills,0); if(totalKills>=18 && !room.bossSpawned) spawnBoss(room);
    for(const p of room.players.values()){
      const inp=inputs.get(p.socketId)||{}; let ax=0,ay=0; if(inp.up) ay-=1;if(inp.down)ay+=1;if(inp.left)ax-=1;if(inp.right)ax+=1; const len=Math.hypot(ax,ay)||1; ax/=len; ay/=len;
      p.vx = ax*p.speed; p.vy=ay*p.speed; p.x += p.vx*dt; p.y += p.vy*dt; if(ax||ay){ p.dir=Math.atan2(ay,ax); p.state='walk'; } else if(p.actionT<=0) p.state='idle';
      p.attackCd=Math.max(0,p.attackCd-dt); p.skillCd=Math.max(0,p.skillCd-dt); p.dashCd=Math.max(0,p.dashCd-dt); p.actionT=Math.max(0,p.actionT-dt);
      p.energy=Math.min(p.maxEnergy,p.energy+18*dt); collideWorld(p,m);
      if(inp.dash && p.dashCd<=0 && p.energy>=18){ p.x+=Math.cos(p.dir)*145; p.y+=Math.sin(p.dir)*145; p.energy-=18; p.dashCd=1.2; p.state='dash'; p.actionT=.2; }
      if(inp.attack && p.attackCd<=0){ p.attackCd=.36; p.state='attack'; p.actionT=.24; for(const e of room.enemies.values()){ if(dist2(p,e)<(p.range+45)*(p.range+45)) damageEnemy(room,p,e,p.damage*(0.85+Math.random()*0.35)); } }
      if(inp.skill && p.skillCd<=0 && p.energy>=32){ p.energy-=32; p.skillCd=2.8; p.state='skill'; p.actionT=.42; for(const e of room.enemies.values()){ if(dist2(p,e)<(p.range+170)*(p.range+170)) damageEnemy(room,p,e,p.damage*1.8); } }
      if(p.hp<=0){ p.hp=p.maxHp; p.x=m.w*.5; p.y=m.h*.5; room.particles.push({x:p.x,y:p.y,v:'REAPARECE',t:1.5,c:'#79ddff'}); }
    }
    for(const e of room.enemies.values()){
      let best=null, bd=Infinity; for(const p of room.players.values()){ const d=dist2(e,p); if(d<bd){bd=d;best=p;} }
      if(best){ const dx=best.x-e.x, dy=best.y-e.y, l=Math.hypot(dx,dy)||1; if(l>48+(e.boss?45:0)){ e.x+=dx/l*e.speed*dt; e.y+=dy/l*e.speed*dt; e.state='walk'; } else { e.attackCd-=dt; if(e.attackCd<=0){ e.attackCd=e.boss?1.35:.95; best.hp-=e.damage; room.particles.push({x:best.x,y:best.y-45,v:`-${Math.round(e.damage)}`,t:0.8,c:'#ff6680'}); } } }
      collideWorld(e,m);
    }
    room.loot=room.loot.filter(l=>{ l.t-=dt; for(const p of room.players.values()){ if(dist2(l,p)<70*70){ const u=db.users[p.id]; if(u){ if(l.type==='coin') u.gold=(u.gold||0)+l.amount; else u.gems=(u.gems||0)+1; queueSave(); } return false; } } return l.t>0; });
    room.particles=room.particles.filter(p=>{p.t-=dt; return p.t>0;});
    if(room.tick%2===0){
      const state={ t:Date.now(), code:room.code, mapId:room.mapId, map:maps[room.mapId], players:[...room.players.values()].map(p=>({id:p.id,username:p.username,level:p.level,character:p.character,x:p.x,y:p.y,vx:p.vx,vy:p.vy,dir:p.dir,hp:p.hp,maxHp:p.maxHp,energy:p.energy,maxEnergy:p.maxEnergy,state:p.state,actionT:p.actionT,class:p.class,kills:p.kills})), enemies:[...room.enemies.values()].map(e=>({id:e.id,type:e.type,boss:e.boss,x:e.x,y:e.y,hp:e.hp,maxHp:e.maxHp,elite:e.elite,state:e.state,hit:e.hit||0})), loot:room.loot, particles:room.particles.slice(-28) };
      io.to('room:'+room.code).emit('game:state', state);
    }
  }
}
setInterval(()=>updateRooms(1/20),50);

function leaderboard(){ return Object.values(db.users).sort((a,b)=>((b.rating||0)+(b.level||1)*20+(b.bossKills||0)*80)-((a.rating||0)+(a.level||1)*20+(a.bossKills||0)*80)).slice(0,50).map(u=>({username:u.username,level:u.level||1,rating:u.rating||1000,bossKills:u.bossKills||0,passLevel:Math.floor((u.passXp||0)/100)+1, character:u.character||defaultCharacter(u.username)})); }
function hydrateLobby(user){ return { me: publicUser(user), news: db.news, rooms:[...rooms.values()].map(getRoomSummary), leaderboard: leaderboard(), maps, classes, online:[...socketsByUser.keys()].map(id=>{const u=db.users[id];return u?{id,username:u.username,level:u.level||1,character:u.character}:null}).filter(Boolean) }; }

io.on('connection', socket=>{
  socket.on('auth:register', ({username,password})=>{ username=cleanName(username); if(username.length<3) return socket.emit('auth:error','Nombre mínimo 3 caracteres.'); if(String(password||'').length<4) return socket.emit('auth:error','Contraseña mínima 4 caracteres.'); if(Object.values(db.users).some(u=>u.username.toLowerCase()===username.toLowerCase())) return socket.emit('auth:error','Ese usuario ya existe.'); const id=uid(); const u={id,username,pass:hashPass(password),level:1,xp:0,gold:450,gems:25,passXp:0,rating:1000,wins:0,bossKills:0,friends:[],requests:[],sent:[],inventory:['potion','starter_sword','cloth_armor'],character:defaultCharacter(username),createdAt:Date.now()}; db.users[id]=u; queueSave(); authed.set(socket.id,{userId:id,roomCode:null}); socketsByUser.set(id,socket.id); socket.emit('auth:ok', hydrateLobby(u)); io.emit('lobby:update', {rooms:[...rooms.values()].map(getRoomSummary), leaderboard:leaderboard()}); });
  socket.on('auth:login', ({username,password})=>{ const u=Object.values(db.users).find(v=>v.username.toLowerCase()===String(username||'').trim().toLowerCase()); if(!u || !verifyPass(password,u.pass)) return socket.emit('auth:error','Usuario o contraseña incorrectos.'); authed.set(socket.id,{userId:u.id,roomCode:null}); socketsByUser.set(u.id,socket.id); socket.emit('auth:ok', hydrateLobby(u)); io.emit('lobby:update', {rooms:[...rooms.values()].map(getRoomSummary), leaderboard:leaderboard()}); });
  socket.on('profile:save', data=>{ const a=authed.get(socket.id); if(!a) return; const u=db.users[a.userId]; if(!u) return; const old=u.character||defaultCharacter(u.username); u.character={...old, ...data, name:cleanName(data.name||old.name)}; queueSave(); socket.emit('profile:ok', publicUser(u)); });
  socket.on('lobby:get', ()=>{ const a=authed.get(socket.id); if(!a) return; const u=db.users[a.userId]; socket.emit('lobby:data', hydrateLobby(u)); });
  socket.on('friend:add', username=>{ const a=authed.get(socket.id); if(!a) return; const me=db.users[a.userId]; const other=Object.values(db.users).find(u=>u.username.toLowerCase()===String(username||'').trim().toLowerCase()); if(!other || other.id===me.id) return socket.emit('toast','Usuario no encontrado.'); me.sent=me.sent||[]; other.requests=other.requests||[]; if(!me.sent.includes(other.id) && !me.friends.includes(other.id)){ me.sent.push(other.id); other.requests.push(me.id); queueSave(); socket.emit('profile:ok', publicUser(me)); const sid=socketsByUser.get(other.id); if(sid) io.to(sid).emit('profile:ok', publicUser(other)); } });
  socket.on('friend:accept', id=>{ const a=authed.get(socket.id); if(!a) return; const me=db.users[a.userId], other=db.users[id]; if(!me||!other) return; me.requests=(me.requests||[]).filter(x=>x!==id); other.sent=(other.sent||[]).filter(x=>x!==me.id); me.friends=[...new Set([...(me.friends||[]),id])]; other.friends=[...new Set([...(other.friends||[]),me.id])]; queueSave(); socket.emit('profile:ok', publicUser(me)); const sid=socketsByUser.get(id); if(sid) io.to(sid).emit('profile:ok', publicUser(other)); });
  socket.on('room:create', opts=>{ const a=authed.get(socket.id); if(!a) return; const u=db.users[a.userId]; leaveRoom(socket); const r=makeRoom(a.userId, opts||{}); enterRoom(socket,r,u); io.emit('lobby:update', {rooms:[...rooms.values()].map(getRoomSummary), leaderboard:leaderboard()}); });
  socket.on('room:join', ({code,password})=>{ const a=authed.get(socket.id); if(!a) return; const r=rooms.get(String(code||'').toUpperCase()); if(!r) return socket.emit('toast','Sala no encontrada.'); if(r.password && r.password!==password) return socket.emit('toast','Contraseña incorrecta.'); leaveRoom(socket); enterRoom(socket,r,db.users[a.userId]); });
  socket.on('room:leave', ()=>leaveRoom(socket));
  socket.on('input', data=>{ if(!authed.has(socket.id)) return; inputs.set(socket.id, {up:!!data.up,down:!!data.down,left:!!data.left,right:!!data.right,attack:!!data.attack,skill:!!data.skill,dash:!!data.dash}); });
  socket.on('chat', text=>{ const a=authed.get(socket.id); if(!a) return; const u=db.users[a.userId]; text=String(text||'').slice(0,160).trim(); if(!text) return; const msg={username:u.username,text,at:Date.now()}; if(a.roomCode) io.to('room:'+a.roomCode).emit('chat',msg); else io.emit('chat',msg); });
  socket.on('claim:mission', key=>{ const a=authed.get(socket.id); if(!a) return; const u=db.users[a.userId]; addReward(u,85,80,1,60); queueSave(); socket.emit('profile:ok', publicUser(u)); socket.emit('toast','Recompensa reclamada.'); });
  socket.on('shop:buy', item=>{ const a=authed.get(socket.id); if(!a) return; const u=db.users[a.userId]; const prices={potion:80,aura_neon:450,armor_royal:700,skin_void:12,pass_boost:8}; const gem=item.includes('skin')||item.includes('boost'); const price=prices[item]||999; if(gem){ if((u.gems||0)<price) return socket.emit('toast','Faltan gemas.'); u.gems-=price; } else { if((u.gold||0)<price) return socket.emit('toast','Falta oro.'); u.gold-=price; } u.inventory=[...new Set([...(u.inventory||[]),item])]; if(item==='pass_boost') u.passXp=(u.passXp||0)+350; queueSave(); socket.emit('profile:ok', publicUser(u)); socket.emit('toast','Compra realizada.'); });
  socket.on('disconnect', ()=>{ const a=authed.get(socket.id); if(a){ leaveRoom(socket); socketsByUser.delete(a.userId); authed.delete(socket.id); inputs.delete(socket.id); io.emit('lobby:update', {rooms:[...rooms.values()].map(getRoomSummary), leaderboard:leaderboard()}); } });
});
server.listen(PORT, () => console.log(`Neon Brawl Epoch online en puerto ${PORT}`));
