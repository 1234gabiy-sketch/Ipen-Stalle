'use strict';

const express = require('express');
const http = require('node:http');
const { randomUUID, randomBytes } = require('node:crypto');
const { Server } = require('socket.io');
const { MAX_PLAYERS, WORLD_LIMIT, makePlayerState, normaliseInput, canCollectPickup, canPlaceStructure } = require('./lib/game-rules');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e5, pingInterval: 10000, pingTimeout: 20000 });
const PORT = Number(process.env.PORT || 3000);
const MIN_PLAYERS = 2;
const TICK_RATE = 20;
const rooms = new Map();
const matches = new Map();
const socketPlayer = new Map();

app.use(express.static('public'));
app.get('/health', (_req, res) => res.json({ ok: true, service: 'ipen-stalle', rooms: rooms.size, matches: matches.size }));
app.get('/api/rooms', (_req, res) => res.json([...rooms.values()].filter(r => r.visibility === 'public' && r.status === 'lobby').map(publicRoom)));

function code() { return randomBytes(3).toString('hex').toUpperCase(); }
function cleanName(value) {
  return typeof value === 'string' ? value.trim().replace(/[<>]/g, '').slice(0, 18) || 'Convidado' : 'Convidado';
}
function publicRoom(room) {
  return { id: room.id, code: room.code, mode: room.mode, count: room.players.size, capacity: MAX_PLAYERS, status: room.status, visibility: room.visibility };
}
function playerView(p) {
  return { id: p.id, name: p.name, x: p.x, y: p.y, z: p.z, yaw: p.yaw, health: p.health, shield: p.shield, ready: p.ready, alive: p.alive, avatar: p.avatar, ammo: p.ammo, weapon: p.weapon, resources: p.resources };
}
function emitRooms() {
  const list = [...rooms.values()].filter(r => r.visibility === 'public' && r.status === 'lobby').map(publicRoom);
  io.emit('rooms:list', list);
}
function getPlayer(socket) {
  const ref = socketPlayer.get(socket.id);
  if (!ref) return null;
  const match = matches.get(ref.matchId);
  return match?.players.get(ref.playerId) || null;
}
function lobbyFor(socket) {
  const id = socketPlayer.get(socket.id)?.roomId;
  return id ? rooms.get(id) : null;
}
function leaveLobby(socket) {
  const room = lobbyFor(socket);
  if (!room) return;
  room.players.delete(socket.id);
  socket.leave(room.id);
  socketPlayer.delete(socket.id);
  if (room.players.size === 0) rooms.delete(room.id);
  else {
    if (room.adminId === socket.id) room.adminId = room.players.keys().next().value;
    if (room.status === 'starting') room.status = 'lobby';
    io.to(room.id).emit('room:update', roomSnapshot(room));
  }
  emitRooms();
}
function roomSnapshot(room) {
  return { ...publicRoom(room), adminId: room.adminId, players: [...room.players.values()].map(p => ({ id: p.id, name: p.name, ready: p.ready, avatar: p.avatar })) };
}
function makeRoom(socket, name, visibility) {
  let roomCode;
  do { roomCode = code(); } while ([...rooms.values()].some(r => r.code === roomCode));
  const room = { id: randomUUID(), code: roomCode, mode: 'normal', visibility: visibility === 'private' ? 'private' : 'public', status: 'lobby', adminId: socket.id, players: new Map() };
  rooms.set(room.id, room);
  room.players.set(socket.id, { id: socket.id, name, ready: false, avatar: { skin: '#c58a63', outfit: '#283b5b', accessory: 'none' } });
  socket.join(room.id);
  socketPlayer.set(socket.id, { roomId: room.id });
  emitRooms();
  return room;
}
function createWorldPickups() {
  const resources = [
    { resource: 'wood', amount: 20 },
    { resource: 'stone', amount: 15 },
    { resource: 'metal', amount: 8 }
  ];
  return Array.from({ length: 30 }, (_, index) => {
    const angle = index * 2.399963229728653;
    const radius = 18 + (index % 6) * 19;
    const reward = resources[index % resources.length];
    return { id: randomUUID(), x: Math.cos(angle) * radius, z: Math.sin(angle) * radius, ...reward };
  });
}
function createMatch(players, mode) {
  const id = randomUUID();
  const match = { id, mode, players: new Map(), startedAt: Date.now(), zone: { x: 0, z: 0, radius: 150, nextAt: Date.now() + 60000, phase: 0 }, structures: [], pickups: createWorldPickups(), ended: false };
  players.forEach((source, index) => {
    const p = makePlayerState(source, index, MAX_PLAYERS);
    match.players.set(p.id, p);
    socketPlayer.set(p.socketId, { matchId: id, playerId: p.id });
    io.sockets.sockets.get(p.socketId)?.join(id);
    io.to(p.socketId).emit('match:joined', { matchId: id, mode, selfId: p.id, players: [...match.players.values()].map(playerView), zone: match.zone, pickups: match.pickups });
  });
  matches.set(id, match);
  io.to(id).emit('match:state', snapshot(match, true));
  return match;
}
function snapshot(match, includePickups = false) {
  const state = { players: [...match.players.values()].map(playerView), zone: match.zone, structures: match.structures, mode: match.mode };
  if (includePickups) state.pickups = match.pickups;
  return state;
}
function startRoom(room) {
  if (room.status !== 'lobby' || room.players.size < MIN_PLAYERS || ![...room.players.values()].every(p => p.ready)) return false;
  room.status = 'starting';
  const party = [...room.players.values()].map(p => ({ id: p.id, name: p.name, avatar: p.avatar, socketId: p.id }));
  // Queue the complete ready party. Matchmaking never creates bots.
  const queue = party.map(p => ({ ...p, mode: room.mode }));
  rooms.delete(room.id);
  const compatible = [...matches.values()].find(m => !m.ended && m.mode === room.mode && m.players.size + queue.length <= MAX_PLAYERS);
  if (compatible) {
    for (const p of queue) {
      const player = makePlayerState(p, compatible.players.size, MAX_PLAYERS);
      compatible.players.set(player.id, player);
      socketPlayer.set(player.socketId, { matchId: compatible.id, playerId: player.id });
      io.sockets.sockets.get(player.socketId)?.join(compatible.id);
      io.to(player.socketId).emit('match:joined', { matchId: compatible.id, mode: compatible.mode, selfId: player.id, players: [...compatible.players.values()].map(playerView), zone: compatible.zone, pickups: compatible.pickups });
    }
    io.to(compatible.id).emit('match:state', snapshot(compatible, true));
  } else createMatch(queue, room.mode);
  emitRooms();
  return true;
}

io.on('connection', socket => {
  socket.emit('rooms:list', [...rooms.values()].filter(r => r.visibility === 'public' && r.status === 'lobby').map(publicRoom));

  socket.on('room:create', (payload = {}, ack = () => {}) => {
    if (lobbyFor(socket) || getPlayer(socket)) return ack({ ok: false, error: 'Já estás numa sala ou partida.' });
    const room = makeRoom(socket, cleanName(payload.name), payload.visibility);
    ack({ ok: true, room: roomSnapshot(room) });
    io.to(room.id).emit('room:update', roomSnapshot(room));
  });
  socket.on('room:join', (payload = {}, ack = () => {}) => {
    if (lobbyFor(socket) || getPlayer(socket)) return ack({ ok: false, error: 'Já estás numa sala ou partida.' });
    const room = [...rooms.values()].find(r => r.code === String(payload.code || '').trim().toUpperCase() || r.id === payload.id);
    if (!room || room.status !== 'lobby' || room.players.size >= MAX_PLAYERS) return ack({ ok: false, error: 'Sala indisponível ou cheia.' });
    room.players.set(socket.id, { id: socket.id, name: cleanName(payload.name), ready: false, avatar: { skin: '#c58a63', outfit: '#283b5b', accessory: 'none' } });
    socket.join(room.id); socketPlayer.set(socket.id, { roomId: room.id });
    ack({ ok: true, room: roomSnapshot(room) });
    io.to(room.id).emit('room:update', roomSnapshot(room)); emitRooms();
  });
  socket.on('room:list', () => emitRooms());
  socket.on('room:mode', (mode, ack = () => {}) => {
    const room = lobbyFor(socket);
    if (!room || room.adminId !== socket.id) return ack({ ok: false, error: 'Só o criador pode alterar o modo.' });
    if (!['normal', 'ranked'].includes(mode)) return ack({ ok: false, error: 'Modo inválido.' });
    if ([...room.players.values()].some(player => player.ready)) return ack({ ok: false, error: 'O modo fica bloqueado depois de alguém ficar pronto.' });
    room.mode = mode; ack({ ok: true }); io.to(room.id).emit('room:update', roomSnapshot(room)); emitRooms();
  });
  socket.on('room:ready', (ready, ack = () => {}) => {
    const room = lobbyFor(socket);
    if (!room || room.status !== 'lobby') return ack({ ok: false, error: 'Não estás num lobby.' });
    room.players.get(socket.id).ready = Boolean(ready);
    io.to(room.id).emit('room:update', roomSnapshot(room));
    const started = startRoom(room);
    ack({ ok: true, started });
  });
  socket.on('room:leave', () => { leaveLobby(socket); socket.emit('room:left'); });

  socket.on('player:input', input => {
    const p = getPlayer(socket);
    if (!p || !p.alive || !input || typeof input !== 'object') return;
    const now = Date.now();
    if (now - p.lastInput < 20) return;
    p.lastInput = now;
    const safeInput = normaliseInput(input, p.yaw);
    const speed = safeInput.sprint ? 8.5 : 5.2;
    const length = Math.hypot(safeInput.forward, safeInput.strafe) || 1;
    const f = safeInput.forward / length, s = safeInput.strafe / length;
    const yaw = safeInput.yaw;
    p.yaw = yaw;
    p.vx = (Math.sin(yaw) * f + Math.cos(yaw) * s) * speed;
    p.vz = (Math.cos(yaw) * f - Math.sin(yaw) * s) * speed;
    p.x = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, p.x + p.vx / TICK_RATE));
    p.z = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, p.z + p.vz / TICK_RATE));
    if (safeInput.jump && p.y <= 0.001) p.vy = 6.5;
    p.y = Math.max(0, p.y + p.vy / TICK_RATE);
    p.vy -= 18 / TICK_RATE;
    if (p.y === 0 && p.vy < 0) p.vy = 0;
  });
  socket.on('player:avatar', avatar => {
    if (!avatar || typeof avatar !== 'object') return;
    const safeAvatar = { skin: /^#[0-9a-f]{6}$/i.test(avatar.skin) ? avatar.skin : '#c58a63', outfit: /^#[0-9a-f]{6}$/i.test(avatar.outfit) ? avatar.outfit : '#283b5b', accessory: ['none','hat','bowtie'].includes(avatar.accessory) ? avatar.accessory : 'none' };
    const room = lobbyFor(socket);
    if (room) { const member = room.players.get(socket.id); if (member) { member.avatar = safeAvatar; io.to(room.id).emit('room:update', roomSnapshot(room)); } return; }
    const p = getPlayer(socket); if (p) p.avatar = safeAvatar;
  });
  socket.on('player:weapon', weapon => {
    const p = getPlayer(socket); if (p && Object.hasOwn(p.ammo, weapon)) p.weapon = weapon;
  });
  socket.on('combat:fire', payload => {
    const p = getPlayer(socket); if (!p || !p.alive) return;
    const specs = {
      cane: { damage: 42, cooldown: 850, range: 48, ammo: 1 },
      duel: { damage: 24, cooldown: 320, range: 65, ammo: 1 },
      umbrella: { damage: 70, cooldown: 1400, range: 90, ammo: 1 },
      clock: { damage: 0, cooldown: 12000, range: 0, ammo: 1 },
      candelabra: { damage: 9, cooldown: 120, range: 12, ammo: 1 }
    };
    const spec = specs[p.weapon], now = Date.now();
    if (!spec || now - p.lastShot < spec.cooldown || p.ammo[p.weapon] < spec.ammo) return;
    const direction = Number(payload?.yaw);
    if (p.weapon !== 'clock' && (!Number.isFinite(direction) || Math.abs(Math.atan2(Math.sin(direction - p.yaw), Math.cos(direction - p.yaw))) > 0.3)) return;
    // Validate the request before consuming ammunition or starting the cooldown.
    p.lastShot = now; p.ammo[p.weapon] -= spec.ammo;
    if (p.weapon === 'clock') {
      p.shield = Math.min(100, p.shield + 35);
      io.to(p.socketId).emit('combat:result', { weapon: p.weapon, hit: false, ammo: p.ammo, shield: p.shield }); return;
    }
    let target = null, best = spec.range;
    for (const other of getMatchPlayers(p)) {
      if (other.id === p.id || !other.alive) continue;
      const dx = other.x - p.x, dz = other.z - p.z, distance = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz), diff = Math.atan2(Math.sin(angle - direction), Math.cos(angle - direction));
      if (distance < best && Math.abs(diff) < (p.weapon === 'candelabra' ? 0.65 : 0.16)) { best = distance; target = other; }
    }
    if (target) {
      const absorbed = Math.min(target.shield, spec.damage);
      target.shield -= absorbed; target.health = Math.max(0, target.health - (spec.damage - absorbed));
      if (target.health <= 0) target.alive = false;
      io.to(p.socketId).emit('combat:result', { weapon: p.weapon, hit: true, target: target.name, ammo: p.ammo });
      io.to(target.socketId).emit('combat:damaged', { from: p.name, damage: spec.damage, health: target.health, shield: target.shield });
    } else io.to(p.socketId).emit('combat:result', { weapon: p.weapon, hit: false, ammo: p.ammo });
  });
  socket.on('build:place', payload => {
    const p = getPlayer(socket); if (!p || !p.alive || !payload) return;
    const type = payload.type;
    const now = Date.now();
    if (!canPlaceStructure(p, type, payload.yaw, WORLD_LIMIT) || now - p.lastBuildAt < 350) return;
    const structure = { id: randomUUID(), owner: p.id, type, x: p.x + Math.sin(payload.yaw) * 3, z: p.z + Math.cos(payload.yaw) * 3, yaw: payload.yaw, health: 250 };
    p.resources.wood -= 10;
    p.lastBuildAt = now;
    const match = matches.get(socketPlayer.get(socket.id).matchId);
    match.structures.push(structure); io.to(match.id).emit('build:placed', structure);
  });
  socket.on('pickup:collect', (payload = {}, ack = () => {}) => {
    const p = getPlayer(socket);
    if (!p || !p.alive) return ack({ ok: false, error: 'Não estás numa partida ativa.' });
    const ref = socketPlayer.get(socket.id);
    const match = ref?.matchId ? matches.get(ref.matchId) : null;
    if (!match) return ack({ ok: false, error: 'Partida indisponível.' });
    const now = Date.now();
    if (now - p.lastPickupAt < 150) return ack({ ok: false, error: 'Espera um instante.' });
    const index = match.pickups.findIndex(item => item.id === payload.id);
    if (index < 0) return ack({ ok: false, error: 'Recurso já recolhido.' });
    const pickup = match.pickups[index];
    if (!canCollectPickup(p, pickup)) return ack({ ok: false, error: 'Chega mais perto do recurso.' });
    p.resources[pickup.resource] += pickup.amount;
    p.lastPickupAt = now;
    match.pickups.splice(index, 1);
    socket.emit('resource:update', p.resources);
    io.to(match.id).emit('pickup:removed', { id: pickup.id });
    ack({ ok: true, resources: p.resources });
  });
  socket.on('disconnect', () => {
    const room = lobbyFor(socket);
    if (room) leaveLobby(socket);
    const ref = socketPlayer.get(socket.id);
    if (ref?.matchId) {
      const match = matches.get(ref.matchId), p = match?.players.get(ref.playerId);
      if (p) { p.alive = false; p.disconnected = true; io.to(match.id).emit('player:left', { id: p.id, name: p.name }); }
    }
    socketPlayer.delete(socket.id);
  });
});
function getMatchPlayers(p) {
  const ref = socketPlayer.get(p.socketId);
  return ref?.matchId ? [...(matches.get(ref.matchId)?.players.values() || [])] : [];
}
setInterval(() => {
  const now = Date.now();
  for (const match of matches.values()) {
    if (match.ended) continue;
    if (now >= match.zone.nextAt && match.zone.radius > 12) {
      match.zone.phase++;
      match.zone.radius = Math.max(12, match.zone.radius * 0.72);
      match.zone.nextAt = now + 45000;
      io.to(match.id).emit('zone:update', match.zone);
    }
    for (const p of match.players.values()) {
      if (!p.alive) continue;
      if (Math.hypot(p.x - match.zone.x, p.z - match.zone.z) > match.zone.radius) {
        if (now >= p.nextStormDamageAt) {
          p.health = Math.max(0, p.health - 2);
          p.nextStormDamageAt = now + 1000;
          if (!p.health) p.alive = false;
        }
      } else {
        p.nextStormDamageAt = now;
      }
    }
    io.to(match.id).emit('world:state', snapshot(match));
    const alive = [...match.players.values()].filter(p => p.alive);
    if (match.players.size >= MIN_PLAYERS && alive.length <= 1) {
      match.ended = true;
      io.to(match.id).emit('match:ended', { winner: alive[0] ? alive[0].name : null });
    }
  }
}, 1000 / TICK_RATE);
server.listen(PORT, () => console.log(`Ipen Stalle server listening on :${PORT}`));
