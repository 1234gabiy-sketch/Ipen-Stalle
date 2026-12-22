'use strict';

const express = require('express');
const http = require('node:http');
const { randomUUID, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Server } = require('socket.io');
const { MAX_PLAYERS, WORLD_LIMIT, ISLAND_RADIUS, makePlayerState, normaliseInput, canCollectPickup, canPlaceStructure, movementVelocity, shotDirection, isTargetInShotArc, shotMuzzlePosition, resolveBuildingCollision, clampToIsland, buildPlacementPosition, canSelectInventorySlot } = require('./lib/game-rules');
const { playerKey, leaderboardRows, recordPlayerKill, recordBarrierKill, recordMatchPlayed } = require('./lib/leaderboard');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e5, pingInterval: 10000, pingTimeout: 20000 });
const PORT = Number(process.env.PORT || 3000);
const MIN_PLAYERS = 2;
const TICK_RATE = 20;
const rooms = new Map();
const matches = new Map();
const socketPlayer = new Map();

const WEAPONS = {
  fists: { label: 'Punhos', damage: 13, cooldown: 430, range: 2.8, ammoType: null, spread: 0.62 },
  cane: { label: 'Bengala-espingarda', damage: 42, cooldown: 950, range: 38, ammoType: 'cane', spread: 0.2 },
  duel: { label: 'Pistola de duelo', damage: 25, cooldown: 330, range: 76, ammoType: 'duel', spread: 0.075 },
  umbrella: { label: 'Guarda-chuva balístico', damage: 68, cooldown: 1350, range: 92, ammoType: 'umbrella', spread: 0.045 },
  candelabra: { label: 'Candelabro', damage: 8, cooldown: 130, range: 15, ammoType: 'candelabra', spread: 0.48 },
  revolver: { label: 'Revólver', damage: 32, cooldown: 480, range: 105, ammoType: 'revolver', spread: 0.045 },
  smg: { label: 'Submetralhadora', damage: 12, cooldown: 105, range: 68, ammoType: 'smg', spread: 0.14 },
  rifle: { label: 'Espingarda tática', damage: 38, cooldown: 620, range: 180, ammoType: 'rifle', spread: 0.025 },
  sniper: { label: 'Rifle de precisão', damage: 85, cooldown: 1450, range: 280, ammoType: 'sniper', spread: 0.004 },
  shotgun: { label: 'Caçadeira', damage: 58, cooldown: 1100, range: 32, ammoType: 'shotgun', spread: 0.31 }
};
const LOOT_WEAPONS = ['cane', 'duel', 'umbrella', 'candelabra', 'revolver', 'smg', 'rifle', 'sniper', 'shotgun'];


const leaderboardFile = path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'leaderboard.json');
function loadLeaderboard() {
  try {
    const rows = JSON.parse(fs.readFileSync(leaderboardFile, 'utf8'));
    return new Map(rows.filter(row => row && typeof row.key === 'string').map(row => [row.key, row]));
  } catch {
    return new Map();
  }
}
const leaderboard = loadLeaderboard();
function saveLeaderboard() {
  try {
    fs.mkdirSync(path.dirname(leaderboardFile), { recursive: true });
    const tempFile = leaderboardFile + '.tmp';
    fs.writeFileSync(tempFile, JSON.stringify([...leaderboard.values()]), 'utf8');
    fs.renameSync(tempFile, leaderboardFile);
  } catch (error) {
    console.error('Could not save leaderboard:', error.message);
  }
}
function publishLeaderboard() {
  const rows = leaderboardRows(leaderboard);
  io.emit('leaderboard:update', rows);
  return rows;
}
function hydratePlayerStats(player) {
  const career = leaderboard.get(playerKey(player.name));
  if (!career) return player;
  player.kills = career.kills || 0;
  player.rankedPoints = career.rankedPoints || 0;
  player.matchesPlayed = career.matchesPlayed || 0;
  player.wins = career.wins || 0;
  return player;
}
function recordElimination(match, victim, killer, weapon) {
  if (killer) {
    killer.kills = (killer.kills || 0) + 1;
    if (match.mode === 'ranked') killer.rankedPoints = (killer.rankedPoints || 0) + 25;
    recordPlayerKill(leaderboard, killer.name, match.mode);
  } else if (weapon === 'storm') {
    recordBarrierKill(leaderboard);
  }
  saveLeaderboard();
  publishLeaderboard();
}
function recordMatchResults(match, winner) {
  for (const player of match.players.values()) {
    recordMatchPlayed(leaderboard, player.name, match.mode, winner?.id === player.id);
    if (winner?.id === player.id && match.mode === 'ranked') player.rankedPoints = (player.rankedPoints || 0) + 100;
    player.matchesPlayed = (player.matchesPlayed || 0) + 1;
  }
  saveLeaderboard();
  publishLeaderboard();
}

app.use(express.static('public'));
app.get('/health', (_req, res) => res.json({ ok: true, service: 'ipen-stalle', rooms: rooms.size, matches: matches.size }));
app.get('/api/rooms', (_req, res) => res.json([...rooms.values()].filter(r => r.visibility === 'public' && r.status === 'lobby').map(publicRoom)));
app.get('/api/leaderboard', (_req, res) => res.json(leaderboardRows(leaderboard)));

function code() { return randomBytes(3).toString('hex').toUpperCase(); }
function cleanName(value) {
  return typeof value === 'string' ? value.trim().replace(/[<>]/g, '').slice(0, 18) || 'Convidado' : 'Convidado';
}
function publicRoom(room) {
  return { id: room.id, code: room.code, mode: room.mode, count: room.players.size, capacity: MAX_PLAYERS, status: room.status, visibility: room.visibility };
}
function playerView(p) {
  return {
    id: p.id, name: p.name, x: p.x, y: p.y, z: p.z, yaw: p.yaw,
    health: p.health, shield: p.shield, ready: p.ready, alive: p.alive, vx: p.vx, vz: p.vz,
    avatar: p.avatar, ammo: p.ammo, weapon: p.weapon, inventory: p.inventory,
    selectedSlot: p.selectedSlot, resources: p.resources, vehicleId: p.vehicleId,
    isDropping: p.isDropping, boardDeployed: p.boardDeployed,
    kills: p.kills || 0, rankedPoints: p.rankedPoints || 0, sprint: p.sprint === true
  };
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
    { resource: 'wood', amount: 25 },
    { resource: 'stone', amount: 18 },
    { resource: 'metal', amount: 10 }
  ];
  return Array.from({ length: 110 }, (_, index) => {
    const angle = index * 2.399963229728653;
    const radius = 55 + (index % 17) * 73;
    const reward = resources[index % resources.length];
    return { id: randomUUID(), x: Math.cos(angle) * radius, z: Math.sin(angle) * radius, ...reward };
  });
}
function createBuildings() {
  const buildings = [];
  const palette = ['#c9b99b', '#aeb8b6', '#bd8d70', '#9d9b85', '#c4aa7a', '#89979a'];
  const roofs = ['#473c37', '#53616a', '#76523c', '#39484b', '#6a5a49'];
  const districts = [
    { cx: -760, cz: -650, cols: 3, rows: 3, spacing: 82, area: 'village' },
    { cx: 760, cz: -650, cols: 3, rows: 3, spacing: 82, area: 'town' },
    { cx: -760, cz: 650, cols: 3, rows: 3, spacing: 92, area: 'industrial' },
    { cx: 760, cz: 650, cols: 3, rows: 3, spacing: 92, area: 'city' },
    { cx: 0, cz: 760, cols: 3, rows: 2, spacing: 112, area: 'commercial' },
    { cx: 0, cz: -760, cols: 3, rows: 2, spacing: 112, area: 'village' }
  ];
  const types = {
    village: ['cottage', 'cabin', 'cottage', 'shop'],
    town: ['cottage', 'shop', 'cottage', 'warehouse'],
    industrial: ['warehouse', 'warehouse', 'shop', 'warehouse'],
    city: ['apartment', 'tower', 'office', 'shop'],
    commercial: ['shop', 'office', 'apartment', 'shop']
  };
  const dimensions = {
    cabin: [18, 16, 5], cottage: [25, 21, 7], shop: [30, 25, 10],
    warehouse: [40, 32, 12], apartment: [38, 34, 24], office: [42, 38, 28], tower: [48, 44, 36]
  };
  let index = 0;
  for (const district of districts) {
    const choices = types[district.area];
    for (let row = 0; row < district.rows; row++) {
      for (let col = 0; col < district.cols; col++) {
        const type = choices[(index + row + col) % choices.length];
        const [width, depth, height] = dimensions[type];
        const x = district.cx + (col - (district.cols - 1) / 2) * district.spacing;
        const z = district.cz + (row - (district.rows - 1) / 2) * district.spacing;
        buildings.push({
          id: 'building-' + index, x, z, width, depth, height,
          type, doorWidth: type === 'tower' || type === 'office' ? 4.8 : 3.6,
          wallThickness: 0.9, doorOpen: false,
          wall: palette[index % palette.length], roof: roofs[index % roofs.length], style: index % 6
        });
        index++;
      }
    }
  }
  for (const [x, z, type] of [[-190, -185, 'tower'], [0, -185, 'office'], [190, -185, 'tower'], [-190, 15, 'apartment'], [190, 15, 'apartment']]) {
    const [width, depth, height] = dimensions[type];
    buildings.push({
      id: 'landmark-' + index, x, z, width, depth, height, type,
      doorWidth: 4.8, wallThickness: 0.9, doorOpen: false,
      wall: palette[index % palette.length], roof: roofs[index % roofs.length], style: index % 6
    });
    index++;
  }
  return buildings;
}
function createChests(buildings) {
  return buildings.filter((_building, index) => index % 2 === 0).map((house, chestIndex) => {
    const index = chestIndex * 2;
    return {
      id: 'chest-' + index,
      x: house.x + house.width * 0.16,
      z: house.z + house.depth * 0.17,
      opened: false,
      loot: {
        weapon: LOOT_WEAPONS[(index * 7 + 1) % LOOT_WEAPONS.length],
        ammo: 16 + (index % 5) * 7
      }
    };
  });
}
function createBikes() {
  return Array.from({ length: 14 }, (_, index) => {
    const angle = index * Math.PI * 2 / 14 + 0.3;
    const radius = 330 + (index % 5) * 155;
    return { id: 'bike-' + index, x: Math.cos(angle) * radius, z: Math.sin(angle) * radius, yaw: angle + Math.PI / 2, riderId: null };
  });
}
function prepareDrop(p, index, slots = MAX_PLAYERS) {
  const angle = (index / Math.max(1, slots)) * Math.PI * 2;
  p.x = Math.cos(angle) * 930;
  p.z = Math.sin(angle) * 930;
  p.y = 68;
  p.yaw = Math.PI / 2 - angle;
  p.vx = 0; p.vy = 0; p.vz = 0;
  p.isDropping = true;
  p.boardDeployed = false;
  p.dropStartedAt = Date.now();
  p.inventory = ['fists', null, null, null];
  p.selectedSlot = 0;
  p.weapon = 'fists';
  p.ammo = { cane: 0, duel: 0, umbrella: 0, clock: 0, candelabra: 0, revolver: 0, smg: 0, rifle: 0, sniper: 0, shotgun: 0 };
  p.sprint = false;
  p.vehicleId = null;
  p.lastLootAt = 0;
  p.lastVehicleAt = 0;
  p.lastBuildAt = 0;
  p.lastPickupAt = 0;
  p.lastShot = 0;
  p.resources = { wood: 80, stone: 40, metal: 0 };
}
function initialSnapshot(match) {
  return {
    ...snapshot(match),
    pickups: match.pickups,
    buildings: match.buildings,
    chests: match.chests.map(({ loot, ...chest }) => chest),
    bikes: match.bikes
  };
}
function createMatch(players, mode) {
  const id = randomUUID();
  const buildings = createBuildings();
  const match = {
    id, mode, players: new Map(), initialPlayers: players.length, startedAt: Date.now(),
    zone: { x: 0, z: 0, radius: 1320, nextAt: Date.now() + 75000, phase: 0 },
    structures: [], pickups: createWorldPickups(), buildings,
    chests: createChests(buildings), bikes: createBikes(), ended: false
  };
  players.forEach((source, index) => {
    const p = hydratePlayerStats(makePlayerState(source, index, MAX_PLAYERS));
    prepareDrop(p, index, MAX_PLAYERS);
    match.players.set(p.id, p);
    socketPlayer.set(p.socketId, { matchId: id, playerId: p.id });
    io.sockets.sockets.get(p.socketId)?.join(id);
    io.to(p.socketId).emit('match:joined', { matchId: id, mode, selfId: p.id, ...initialSnapshot(match) });
  });
  matches.set(id, match);
  io.to(id).emit('match:state', initialSnapshot(match));
  return match;
}
function snapshot(match) {
  return {
    players: [...match.players.values()].map(playerView),
    zone: match.zone,
    structures: match.structures,
    bikes: match.bikes
  };
}
function sendPlayerInventory(socket, p) {
  socket.emit('inventory:update', {
    inventory: p.inventory,
    selectedSlot: p.selectedSlot,
    weapon: p.weapon,
    ammo: p.ammo
  });
}
function finishIfNeeded(match) {
  if (match.ended || (match.initialPlayers || match.players.size) < MIN_PLAYERS) return;
  const alive = [...match.players.values()].filter(p => p.alive);
  if (alive.length <= 1) {
    match.ended = true;
    const winner = alive[0] || null;
    if (!match.resultsRecorded) {
      match.resultsRecorded = true;
      recordMatchResults(match, winner);
    }
    io.to(match.id).emit('match:ended', {
      winnerId: winner?.id || null,
      winner: winner?.name || null
    });
  }
}
function startRoom(room) {
  if (room.status !== 'lobby' || room.players.size < MIN_PLAYERS || ![...room.players.values()].every(p => p.ready)) return false;
  room.status = 'starting';
  const party = [...room.players.values()].map(p => ({ id: p.id, name: p.name, avatar: p.avatar, socketId: p.id }));
  const queue = party.map(p => ({ ...p, mode: room.mode }));
  rooms.delete(room.id);
  const compatible = [...matches.values()].find(m => !m.ended && m.mode === room.mode && m.players.size + queue.length <= MAX_PLAYERS);
  if (compatible) {
    compatible.initialPlayers = (compatible.initialPlayers || compatible.players.size) + queue.length;
    for (const p of queue) {
      const player = hydratePlayerStats(makePlayerState(p, compatible.players.size, MAX_PLAYERS));
      prepareDrop(player, compatible.players.size, MAX_PLAYERS);
      compatible.players.set(player.id, player);
      socketPlayer.set(player.socketId, { matchId: compatible.id, playerId: player.id });
      io.sockets.sockets.get(player.socketId)?.join(compatible.id);
      io.to(player.socketId).emit('match:joined', { matchId: compatible.id, mode: compatible.mode, selfId: player.id, ...initialSnapshot(compatible) });
    }
    io.to(compatible.id).emit('match:state', initialSnapshot(compatible));
  } else createMatch(queue, room.mode);
  emitRooms();
  return true;
}
function removePlayerFromMatch(socket, makeLobby, ack = () => {}) {
  const ref = socketPlayer.get(socket.id);
  const match = ref?.matchId ? matches.get(ref.matchId) : null;
  const p = match?.players.get(ref.playerId);
  if (p) {
    p.alive = false;
    if (p.vehicleId) {
      const bike = match.bikes.find(v => v.id === p.vehicleId);
      if (bike) bike.riderId = null;
    }
    io.to(match.id).emit('player:left', { id: p.id, name: p.name });
    match.players.delete(p.id);
    socket.leave(match.id);
  }
  socketPlayer.delete(socket.id);
  if (makeLobby && p) {
    const room = makeRoom(socket, p.name, 'public');
    ack({ ok: true, room: roomSnapshot(room) });
  } else {
    ack({ ok: true });
    finishIfNeeded(match);
  }
}

io.on('connection', socket => {
  socket.emit('rooms:list', [...rooms.values()].filter(r => r.visibility === 'public' && r.status === 'lobby').map(publicRoom));
  socket.emit('leaderboard:update', leaderboardRows(leaderboard));
  socket.on('leaderboard:get', () => socket.emit('leaderboard:update', leaderboardRows(leaderboard)));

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
    p.sprint = safeInput.sprint;
    const match = matches.get(socketPlayer.get(socket.id)?.matchId);
    const riding = p.vehicleId ? match?.bikes.find(v => v.id === p.vehicleId) : null;
    const speed = riding ? 19 : (p.isDropping ? 14 : (safeInput.sprint ? 8.5 : 5.2));
    p.yaw = safeInput.yaw;
    const velocity = movementVelocity(safeInput, speed);
    p.vx = velocity.vx; p.vz = velocity.vz;
    const nextX = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, p.x + p.vx / TICK_RATE));
    const nextZ = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, p.z + p.vz / TICK_RATE));
    const islandBounded = clampToIsland(nextX, nextZ, ISLAND_RADIUS - 18);
    const collided = resolveBuildingCollision(islandBounded.x, islandBounded.z, match?.buildings || [], riding ? 1.05 : 0.72);
    p.x = collided.x; p.z = collided.z;
    if (riding) { riding.x = p.x; riding.z = p.z; riding.yaw = p.yaw; }
    if (safeInput.jump && p.y <= 0.001 && !p.isDropping && !riding) p.vy = 6.5;
  });

  socket.on('player:avatar', avatar => {
    if (!avatar || typeof avatar !== 'object') return;
    const safeAvatar = { skin: /^#[0-9a-f]{6}$/i.test(avatar.skin) ? avatar.skin : '#c58a63', outfit: /^#[0-9a-f]{6}$/i.test(avatar.outfit) ? avatar.outfit : '#283b5b', accessory: ['none','hat','bowtie'].includes(avatar.accessory) ? avatar.accessory : 'none' };
    const room = lobbyFor(socket);
    if (room) { const member = room.players.get(socket.id); if (member) { member.avatar = safeAvatar; io.to(room.id).emit('room:update', roomSnapshot(room)); } return; }
    const p = getPlayer(socket); if (p) p.avatar = safeAvatar;
  });

  socket.on('player:weapon', value => {
    const p = getPlayer(socket);
    if (!p || !p.alive) return;
    const slot = Number.isInteger(value) ? value : p.inventory.indexOf(value);
    if (!canSelectInventorySlot(p.inventory, slot)) return;
    p.selectedSlot = slot;
    p.weapon = p.inventory[slot];
    sendPlayerInventory(socket, p);
  });

  socket.on('combat:fire', payload => {
    const p = getPlayer(socket);
    if (!p || !p.alive || p.isDropping || p.vehicleId) return;
    const spec = WEAPONS[p.weapon];
    const now = Date.now();
    if (!spec || now - p.lastShot < spec.cooldown) return;
    if (spec.ammoType && p.ammo[spec.ammoType] <= 0) return;
    const direction = Number(payload?.yaw);
    if (!Number.isFinite(direction) || Math.abs(Math.atan2(Math.sin(direction - p.yaw), Math.cos(direction - p.yaw))) > 0.35) return;
    // The accepted aim becomes the authoritative facing direction for this attack.
    p.yaw = direction;

    p.lastShot = now;
    if (spec.ammoType) p.ammo[spec.ammoType]--;
    const { dx, dz } = shotDirection(p.yaw);
    const muzzle = shotMuzzlePosition(p.x, p.y, p.z, p.yaw);
    const shot = {
      id: randomUUID(), ownerId: p.id, weapon: p.weapon,
      x: muzzle.x, y: muzzle.y, z: muzzle.z,
      dx, dz, range: spec.range, createdAt: now
    };
    const ref = socketPlayer.get(socket.id);
    const match = matches.get(ref.matchId);
    io.to(match.id).emit('combat:shot', shot);

    let target = null, best = spec.range;
    for (const other of match.players.values()) {
      if (other.id === p.id || !other.alive || other.isDropping || other.vehicleId) continue;
      const distance = Math.hypot(other.x - p.x, other.z - p.z);
      const targetRadius = p.weapon === 'fists' ? 0.9 : 0.25;
      if (distance < best && isTargetInShotArc(p.x, p.z, other.x, other.z, p.yaw, spec.range, spec.spread, targetRadius)) {
        best = distance; target = other;
      }
    }
    if (target) {
      const absorbed = Math.min(target.shield, spec.damage);
      target.shield -= absorbed;
      target.health = Math.max(0, target.health - (spec.damage - absorbed));
      if (target.health <= 0) {
        target.alive = false;
        if (target.vehicleId) {
          const bike = match.bikes.find(v => v.id === target.vehicleId);
          if (bike) bike.riderId = null;
          target.vehicleId = null;
        }
        recordElimination(match, target, p, p.weapon);
        io.to(match.id).emit('player:eliminated', { id: target.id, by: p.id, killerName: p.name, weapon: p.weapon });
      }
      io.to(p.socketId).emit('combat:result', { weapon: p.weapon, hit: true, target: target.name, ammo: p.ammo });
      io.to(target.socketId).emit('combat:damaged', { from: p.name, damage: spec.damage, health: target.health, shield: target.shield });
    } else io.to(p.socketId).emit('combat:result', { weapon: p.weapon, hit: false, ammo: p.ammo });
    sendPlayerInventory(socket, p);
  });

  socket.on('loot:open', (payload = {}, ack = () => {}) => {
    const p = getPlayer(socket);
    const ref = socketPlayer.get(socket.id);
    const match = ref?.matchId ? matches.get(ref.matchId) : null;
    if (!p || !p.alive || !match || p.isDropping) return ack({ ok: false, error: 'Não podes abrir isto agora.' });
    const now = Date.now();
    if (now - p.lastLootAt < 250) return ack({ ok: false, error: 'Espera um instante.' });
    const chest = match.chests.find(c => c.id === payload.id);
    if (!chest || chest.opened) return ack({ ok: false, error: 'Este baú já foi aberto.' });
    if (Math.hypot(p.x - chest.x, p.z - chest.z) > 5.5) return ack({ ok: false, error: 'Aproxima-te do baú.' });
    chest.opened = true;
    p.lastLootAt = now;
    const { weapon, ammo } = chest.loot;
    if (p.inventory.includes(weapon)) {
      p.ammo[weapon] = Math.min(120, p.ammo[weapon] + ammo);
    } else {
      let slot = p.inventory.findIndex(item => !item);
      if (slot < 0) slot = p.selectedSlot;
      p.inventory[slot] = weapon;
      p.selectedSlot = slot;
      p.weapon = weapon;
      p.ammo[weapon] = Math.min(120, p.ammo[weapon] + ammo);
    }
    io.to(match.id).emit('chest:update', { id: chest.id, opened: true });
    sendPlayerInventory(socket, p);
    ack({ ok: true, weapon, ammo, inventory: p.inventory, selectedSlot: p.selectedSlot });
  });

  socket.on('vehicle:toggle', (payload = {}, ack = () => {}) => {
    const p = getPlayer(socket);
    const ref = socketPlayer.get(socket.id);
    const match = ref?.matchId ? matches.get(ref.matchId) : null;
    if (!p || !p.alive || !match || p.isDropping) return ack({ ok: false, error: 'Não podes conduzir agora.' });
    const now = Date.now();
    if (now - p.lastVehicleAt < 400) return ack({ ok: false, error: 'Espera um instante.' });
    if (p.vehicleId) {
      const bike = match.bikes.find(v => v.id === p.vehicleId);
      if (bike) bike.riderId = null;
      p.vehicleId = null;
      p.lastVehicleAt = now;
      ack({ ok: true, mounted: false });
      return;
    }
    const bike = match.bikes.filter(v => !v.riderId).sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
    if (!bike || Math.hypot(bike.x - p.x, bike.z - p.z) > 5.5) return ack({ ok: false, error: 'Não há uma moto livre suficientemente perto.' });
    bike.riderId = p.id;
    p.vehicleId = bike.id;
    p.x = bike.x; p.z = bike.z; p.yaw = bike.yaw;
    p.lastVehicleAt = now;
    ack({ ok: true, mounted: true });
  });

  socket.on('player:select-slot', slot => {
    const p = getPlayer(socket);
    const index = Number(slot);
    if (p && canSelectInventorySlot(p.inventory, index)) {
      p.selectedSlot = index;
      p.weapon = p.inventory[p.selectedSlot];
      sendPlayerInventory(socket, p);
    }
  });

  socket.on('door:toggle', (payload = {}, ack = () => {}) => {
    const p = getPlayer(socket);
    const ref = socketPlayer.get(socket.id);
    const match = ref?.matchId ? matches.get(ref.matchId) : null;
    if (!p || !p.alive || !match || p.isDropping || p.vehicleId) return ack({ ok: false, error: 'Não podes mexer na porta agora.' });
    const door = match.buildings.find(building => building.id === payload.id);
    if (!door) return ack({ ok: false, error: 'Porta não encontrada.' });
    const atDoor = Math.abs(p.x - door.x) <= door.doorWidth / 2 + 3.5 &&
      Math.abs(p.z - (door.z - door.depth / 2)) <= 6.5;
    if (!atDoor) return ack({ ok: false, error: 'Aproxima-te da entrada.' });
    door.doorOpen = !door.doorOpen;
    io.to(match.id).emit('door:update', { id: door.id, doorOpen: door.doorOpen });
    ack({ ok: true, doorOpen: door.doorOpen });
  });

  socket.on('build:place', (payload, ack = () => {}) => {
    const p = getPlayer(socket);
    const ref = socketPlayer.get(socket.id);
    const match = ref?.matchId ? matches.get(ref.matchId) : null;
    if (!p || !p.alive || !payload || !match || p.vehicleId || p.isDropping) return ack({ ok: false, error: 'Não podes construir agora.' });
    const type = payload.type;
    const yaw = Number(payload.yaw);
    const now = Date.now();
    if (!Number.isFinite(yaw) || Math.abs(Math.atan2(Math.sin(yaw - p.yaw), Math.cos(yaw - p.yaw))) > 0.4) return ack({ ok: false, error: 'Vira-te para o local de construção.' });
    if (!canPlaceStructure(p, type, yaw, WORLD_LIMIT, match.buildings, match.structures) || now - p.lastBuildAt < 350) return ack({ ok: false, error: 'Local bloqueado ou materiais insuficientes.' });
    const position = buildPlacementPosition(p, yaw);
    const structure = { id: randomUUID(), owner: p.id, type, x: position.x, z: position.z, yaw, health: 250 };
    p.resources.wood -= 10;
    p.lastBuildAt = now;
    match.structures.push(structure);
    io.to(match.id).emit('build:placed', structure);
    ack({ ok: true, structure, resources: p.resources });
  });

  socket.on('pickup:collect', (payload = {}, ack = () => {}) => {
    const p = getPlayer(socket);
    if (!p || !p.alive || p.isDropping || p.vehicleId) return ack({ ok: false, error: 'Não podes recolher agora.' });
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

  socket.on('match:requeue', (_payload = {}, ack = () => {}) => {
    if (!getPlayer(socket)) return ack({ ok: false, error: 'Partida indisponível.' });
    removePlayerFromMatch(socket, true, ack);
  });
  socket.on('match:leave', (_payload = {}, ack = () => {}) => {
    removePlayerFromMatch(socket, false, ack);
  });

  socket.on('disconnect', () => {
    const room = lobbyFor(socket);
    if (room) leaveLobby(socket);
    const ref = socketPlayer.get(socket.id);
    if (ref?.matchId) {
      const match = matches.get(ref.matchId), p = match?.players.get(ref.playerId);
      if (p) {
        p.alive = false;
        p.disconnected = true;
        if (p.vehicleId) {
          const bike = match.bikes.find(v => v.id === p.vehicleId);
          if (bike) bike.riderId = null;
        }
        io.to(match.id).emit('player:left', { id: p.id, name: p.name });
        finishIfNeeded(match);
      }
    }
    socketPlayer.delete(socket.id);
  });
});

function updateDropPhysics(match, p, now) {
  if (p.y <= 0 && p.vy <= 0) return;
  const wasDropping = p.isDropping;
  p.vy -= (wasDropping ? 9.8 : 18) / TICK_RATE;
  p.y += p.vy / TICK_RATE;
  if (wasDropping && !p.boardDeployed && p.y <= 20) {
    p.boardDeployed = true;
    p.vy = Math.max(p.vy, -7);
    io.to(p.socketId).emit('drop:board', { id: p.id });
  }
  if (p.y <= 0) {
    const impactSpeed = Math.abs(p.vy);
    p.y = 0; p.vy = 0;
    if (wasDropping) p.isDropping = false;
    if (impactSpeed > 15) {
      const damage = Math.min(100, Math.round((impactSpeed - 15) * 4));
      p.health = Math.max(0, p.health - damage);
      io.to(p.socketId).emit('fall:damage', { damage, health: p.health });
      if (p.health <= 0) {
        p.alive = false;
        io.to(match.id).emit('player:eliminated', { id: p.id, by: null, weapon: 'fall' });
      }
    } else if (wasDropping) io.to(p.socketId).emit('drop:landed', { id: p.id });
  }
}

setInterval(() => {
  const now = Date.now();
  for (const match of matches.values()) {
    if (match.ended) continue;
    if (now >= match.zone.nextAt && match.zone.radius > 24) {
      match.zone.phase++;
      match.zone.radius = Math.max(24, match.zone.radius * 0.78);
      match.zone.nextAt = now + 50000;
      io.to(match.id).emit('zone:update', match.zone);
    }
    for (const p of match.players.values()) {
      if (!p.alive) continue;
      updateDropPhysics(match, p, now);
      if (!p.alive) continue;
      if (p.vehicleId) {
        const bike = match.bikes.find(v => v.id === p.vehicleId);
        if (bike) { bike.x = p.x; bike.z = p.z; bike.yaw = p.yaw; }
      }
      if (Math.hypot(p.x - match.zone.x, p.z - match.zone.z) > match.zone.radius) {
        if (now >= p.nextStormDamageAt) {
          p.health = Math.max(0, p.health - 2);
          p.nextStormDamageAt = now + 1000;
          if (!p.health) {
            p.alive = false;
            recordElimination(match, p, null, 'storm');
            io.to(match.id).emit('player:eliminated', { id: p.id, by: null, killerName: 'A Barreira', weapon: 'storm' });
          }
        }
      } else p.nextStormDamageAt = now;
    }
    io.to(match.id).emit('world:state', snapshot(match));
    finishIfNeeded(match);
  }
}, 1000 / TICK_RATE);

server.listen(PORT, () => console.log(`Ipen Stalle server listening on :${PORT}`));
