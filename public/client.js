import * as THREE from 'three';

const socket = io();
const $ = id => document.getElementById(id);
let currentRoom = null, selfId = null, scene, camera, renderer, clock, localRig, currentMode = 'normal';
let animatedDoors = new Set();
const mobileDevice = matchMedia('(pointer:coarse)').matches || matchMedia('(max-width: 700px)').matches;
const lowEndDevice = mobileDevice || (navigator.deviceMemory || 8) <= 4 || (navigator.hardwareConcurrency || 8) <= 4;
const renderStats = { basePixelRatio: 1, currentPixelRatio: 1, startedAt: 0, frames: 0 };
const playerDrawTarget = new THREE.Vector3();
const cameraDrawOffset = new THREE.Vector3();
let mobileBuildType = 'wall';
let players = new Map(), structures = new Map(), pickupMeshes = new Map(), buildingMeshes = new Map(), chestMeshes = new Map(), bikeMeshes = new Map(), projectiles = [], effects = [];
let keys = new Set(), yaw = 0, pitch = 0, lastInput = 0, lastCollect = 0, lastLoot = 0;
let gameActive = false, pointerLocked = false, localState = null, helicopter = null, resultShown = false, inventoryStamp = '';
let avatar = { skin: '#c58a63', outfit: '#283b5b', accessory: 'none' };
const settings = { sensitivity: 0.0008, fov: 75, quality: lowEndDevice ? 'low' : 'medium', shadows: !lowEndDevice };
const WEAPON_NAMES = { fists: 'PUNHOS', cane: 'BENGALA-ESPINGARDA', duel: 'PISTOLA DE DUELO', umbrella: 'GUARDA-CHUVA', candelabra: 'CANDELABRO', revolver: 'REVÓLVER', smg: 'SUBMETRALHADORA', rifle: 'ESPINGARDA TÁTICA', sniper: 'PRECISÃO', shotgun: 'CAÇADEIRA' };
const AMMO_NAMES = { cane: 'cartuchos', duel: 'balas', umbrella: 'balas pesadas', candelabra: 'cargas', revolver: 'balas', smg: 'balas', rifle: 'balas', sniper: 'balas', shotgun: 'cartuchos' };
const toast = message => { $('toast').textContent = message; setTimeout(() => { if ($('toast').textContent === message) $('toast').textContent = ''; }, 2300); };
const ack = (event, payload) => new Promise(resolve => socket.emit(event, payload, resolve));
function showPanel(name) {
  document.querySelectorAll('.panel').forEach(p => p.classList.add('hidden'));
  $('panel-' + name).classList.remove('hidden');
  document.querySelectorAll('.main-button').forEach(b => b.classList.toggle('active', b.dataset.panel === name));
}
document.querySelectorAll('.main-button').forEach(b => b.addEventListener('click', () => showPanel(b.dataset.panel)));
$('create-room').onclick = () => createRoom('public');
$('create-private').onclick = () => createRoom('private');
async function createRoom(visibility) { const result = await ack('room:create', { name: playerName(), visibility }); if (!result?.ok) return toast(result?.error || 'Falha ao criar sala'); enterLobby(result.room); }
$('join-room').onclick = async () => { const result = await ack('room:join', { code: $('room-code').value, name: playerName() }); if (!result?.ok) return toast(result?.error || 'Não foi possível entrar'); enterLobby(result.room); };
$('refresh-rooms').onclick = () => socket.emit('room:list');
$('leave-room').onclick = () => socket.emit('room:leave');
$('ready-button').onclick = async () => { const result = await ack('room:ready', !document.querySelector('#ready-button').classList.contains('is-ready')); if (result?.ok) $('ready-button').classList.toggle('is-ready', !$('ready-button').classList.contains('is-ready')); };
$('toggle-mode').onclick = async () => { if (!currentRoom) return; const mode = currentRoom.mode === 'normal' ? 'ranked' : 'normal'; const result = await ack('room:mode', mode); if (!result?.ok) toast(result?.error || 'Sem permissão'); };
function playerName() { let n = localStorage.getItem('ipen-name'); if (!n) { n = prompt('Nome do jogador?') || 'Convidado'; localStorage.setItem('ipen-name', n.slice(0,18)); } return n; }
function enterLobby(room) { currentRoom = room; $('menu').classList.remove('hidden'); $('game').classList.add('hidden'); $('lobby').classList.remove('hidden'); renderRoom(room); }
function renderRoom(room) {
  currentRoom = room; $('lobby-code').textContent = room.code; $('lobby-mode').textContent = room.mode === 'ranked' ? 'RANQUEADA' : 'NORMAL';
  $('lobby-players').innerHTML = room.players.map(() => '<span class="player-chip"></span>').join('');
  [...$('lobby-players').children].forEach((el,i) => { const p=room.players[i]; el.textContent = p.name + (p.ready ? ' ✓' : ' …'); });
  $('toggle-mode').disabled = room.adminId !== socket.id;
}
function renderRooms(list) {
  $('room-list').replaceChildren();
  if (!list.length) { $('room-list').textContent = 'Nenhuma sala pública disponível.'; return; }
  for (const room of list) {
    const row = document.createElement('div'); row.className = 'room';
    const info = document.createElement('span'); info.textContent = room.code + ' · ' + (room.mode === 'ranked' ? 'Ranqueada' : 'Normal') + ' · ' + room.count + '/' + room.capacity;
    const button = document.createElement('button'); button.textContent = 'ENTRAR'; button.onclick = async () => { const r = await ack('room:join', { id: room.id, name: playerName() }); if (r?.ok) enterLobby(r.room); else toast(r?.error || 'Sala indisponível'); };
    row.append(info, button); $('room-list').append(row);
  }
}

function rankTitle(points = 0) {
  if (points >= 3600) return 'ELITE';
  if (points >= 2200) return 'DIAMANTE';
  if (points >= 1300) return 'PLATINA';
  if (points >= 650) return 'OURO';
  if (points >= 250) return 'PRATA';
  return 'BRONZE';
}
function renderLeaderboard(rows) {
  const host = $('global-kills-rows');
  if (!host) return;
  host.replaceChildren();
  if (!Array.isArray(rows) || rows.length === 0) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 5; cell.textContent = 'Ainda não existem eliminações registadas.';
    row.append(cell); host.append(row); return;
  }
  for (const entry of rows.slice(0, 150)) {
    const row = document.createElement('tr');
    if (entry.kind === 'barrier') row.className = 'barrier-row';
    const values = [entry.position, entry.name, entry.kills, entry.rank || rankTitle(entry.rankedPoints), entry.wins || 0];
    for (let i = 0; i < values.length; i++) {
      const cell = document.createElement('td');
      cell.textContent = String(values[i]);
      if (i === 3) {
        const chip = document.createElement('span');
        chip.className = 'rank-chip'; chip.textContent = String(values[i]);
        cell.replaceChildren(chip);
      }
      row.append(cell);
    }
    host.append(row);
  }
}
socket.on('leaderboard:update', renderLeaderboard);
socket.on('connect', () => {
  $('connection').textContent = '● Ligado ao servidor';
  socket.emit('leaderboard:get');
});
socket.on('disconnect', () => $('connection').textContent = '○ Desligado');
socket.on('rooms:list', renderRooms);
socket.on('room:update', renderRoom);
socket.on('room:left', () => { currentRoom = null; $('lobby').classList.add('hidden'); });
socket.on('match:joined', data => {
  selfId = data.selfId; currentRoom = null; currentMode = data.mode || 'normal'; resultShown = false; inventoryStamp = '';
  $('rank-label').textContent = currentMode === 'ranked' ? 'RANQUEADA · BRONZE' : 'MODO NORMAL';
  $('game-result').classList.add('hidden'); $('game-result').classList.remove('victory','defeat');
  $('menu').classList.add('hidden'); $('game').classList.remove('hidden');
  startGame(data);
});
socket.on('world:state', applyState);
socket.on('match:state', applyState);
socket.on('zone:update', zone => { if (scene) updateZone(zone); toast('A barreira está a fechar!'); });
socket.on('door:update', data => setDoorState(data.id, data.doorOpen));
socket.on('combat:damaged', data => toast('Atingido por ' + data.from + ' · ' + data.damage + ' dano'));
socket.on('combat:result', data => toast(data.hit ? 'ACERTO: ' + data.target : 'Disparo efetuado'));
socket.on('combat:shot', showShot);
socket.on('fall:damage', data => toast('DANO DE QUEDA: -' + data.damage + ' HP'));
socket.on('drop:board', () => { $('drop-banner').textContent = 'PRANCHA DE POUSO ATIVADA'; $('drop-banner').classList.remove('hidden'); toast('A prancha travou a queda!'); });
socket.on('drop:landed', () => { $('drop-banner').classList.add('hidden'); toast('Pouso concluído. Encontra equipamento.'); });
socket.on('player:eliminated', data => {
  if (data.killerName === 'A Barreira' && data.id === selfId) toast('A Barreira eliminou-te!');
  const entry = players.get(data.id);
  if (entry) { entry.deadAt = clock?.elapsedTime || 0; entry.status = 'dead'; }
  if (data.id === selfId) showEndScreen('defeat', data.weapon === 'fall' ? 'A aterragem correu mal.' : 'Foste eliminado. A próxima partida espera por ti.');
});
socket.on('match:ended', data => {
  if (data.winnerId === selfId) showEndScreen('victory', 'A sociedade recordará o teu nome.');
  else showEndScreen('defeat', data.winner ? data.winner + ' venceu a partida.' : 'Não houve sobreviventes.');
});
socket.on('resource:update', data => $('resources').textContent = 'MADEIRA ' + data.wood + ' · PEDRA ' + data.stone + ' · METAL ' + data.metal);
socket.on('pickup:removed', data => { const mesh = pickupMeshes.get(data.id); if (mesh) { scene?.remove(mesh); pickupMeshes.delete(data.id); } });
socket.on('build:placed', s => addStructure(s));
socket.on('chest:update', data => setChestOpened(data.id));
socket.on('inventory:update', data => {
  if (!localState) return;
  Object.assign(localState, data);
  renderInventory(localState);
  updateHud(localState);
  const own = players.get(selfId);
  if (own) equipCharacter(own.group, localState.weapon);
});
socket.on('player:left', data => { const item = players.get(data.id); if (item) { scene?.remove(item.group); players.delete(data.id); } });

function showEndScreen(kind, subtitle) {
  if (resultShown) {
    if (kind === 'victory') {
      $('game-result').classList.remove('defeat'); $('game-result').classList.add('victory');
      $('result-title').textContent = 'VITÓRIA';
      $('result-subtitle').textContent = subtitle || 'Foste o último sobrevivente.';
    }
    return;
  }
  resultShown = true;
  document.exitPointerLock?.();
  $('game-result').classList.remove('hidden','victory','defeat');
  $('game-result').classList.add(kind);
  $('result-kicker').textContent = kind === 'victory' ? 'THE LAST SURVIVOR' : 'END OF THE LINE';
  $('result-title').textContent = kind === 'victory' ? 'VITÓRIA' : 'ELIMINADO';
  $('result-subtitle').textContent = subtitle || (kind === 'victory' ? 'A sociedade recordará o teu nome.' : 'A próxima partida espera por ti.');
  const entry = players.get(selfId);
  if (entry) { entry.status = kind === 'victory' ? 'victory' : 'dead'; entry.group.userData.status = entry.status; }
}
$('play-again').onclick = async () => {
  const result = await ack('match:requeue', {});
  if (!result?.ok) return toast(result?.error || 'Não foi possível criar novo lobby');
  gameActive = false; document.exitPointerLock?.();
  $('game').classList.add('hidden'); $('game-result').classList.add('hidden'); $('menu').classList.remove('hidden');
  enterLobby(result.room);
};
async function leaveMatchToMenu() {
  await ack('match:leave', {});
  gameActive = false; document.exitPointerLock?.();
  $('game').classList.add('hidden'); $('game-result').classList.add('hidden');
  $('menu').classList.remove('hidden'); $('lobby').classList.add('hidden');
}
$('result-exit').onclick = leaveMatchToMenu;
$('exit-match').onclick = leaveMatchToMenu;

function box(parent, material, size, pos) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...pos);
  mesh.castShadow = settings.shadows && settings.quality === 'high';
  mesh.receiveShadow = false;
  parent.add(mesh);
  return mesh;
}
function makeWeaponModel(name) {
  if (!name || name === 'fists') return null;
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: '#35383b', metalness: .8, roughness: .28 });
  const gold = new THREE.MeshStandardMaterial({ color: '#c5a05c', metalness: .78, roughness: .22 });
  const wood = new THREE.MeshStandardMaterial({ color: '#533a2a', roughness: .75 });
  const dark = new THREE.MeshStandardMaterial({ color: '#171719', roughness: .5 });
  if (name === 'duel') {
    box(g, metal, [.16,.14,.4], [0,0,-.2]);
    box(g, dark, [.075,.22,.13], [0,-.15,-.08]);
    box(g, gold, [.055,.05,.22], [0,.045,-.49]);
    box(g, gold, [.025,.025,.13], [0,.09,-.2]);
  } else if (name === 'cane') {
    box(g, wood, [.14,.16,.68], [0,0,-.32]);
    box(g, metal, [.08,.08,.56], [0,.02,-.88]);
    box(g, gold, [.18,.07,.08], [0,.02,-1.16]);
    box(g, dark, [.12,.22,.18], [0,-.17,-.12]);
  } else if (name === 'umbrella') {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(.035,.045,.85,10), gold); shaft.rotation.x=Math.PI/2; shaft.position.z=-.42; g.add(shaft);
    const canopy = new THREE.Mesh(new THREE.ConeGeometry(.29,.32,10), dark); canopy.rotation.x=Math.PI/2; canopy.position.z=-.82; g.add(canopy);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(.055,8,8), gold); tip.position.z=-1.0; g.add(tip);
  } else if (name === 'candelabra') {
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(.055,.075,.58,10), gold); stem.rotation.x=Math.PI/2; stem.position.z=-.25; g.add(stem);
    for(let i=-1;i<=1;i++) {
      const candle = new THREE.Mesh(new THREE.CylinderGeometry(.035,.04,.25,8), dark); candle.position.set(i*.13,.13,-.42); g.add(candle);
      const flame = new THREE.Mesh(new THREE.SphereGeometry(.045,8,8), new THREE.MeshBasicMaterial({color:'#ff9f3b'})); flame.position.set(i*.13,.29,-.42); g.add(flame);
    }
    box(g,gold,[.32,.06,.08],[0,-.12,-.3]);
  } else if (name === 'revolver') {
    box(g,metal,[.18,.16,.48],[0,0,-.25]);
    const cylinder = new THREE.Mesh(new THREE.CylinderGeometry(.12,.12,.19,12),gold); cylinder.rotation.x=Math.PI/2; cylinder.position.set(0,-.02,-.24); g.add(cylinder);
    box(g,dark,[.09,.24,.18],[0,-.17,-.08]);
    box(g,metal,[.07,.08,.28],[0,.04,-.62]);
  } else if (name === 'smg') {
    box(g,metal,[.19,.18,.62],[0,0,-.32]);
    box(g,dark,[.12,.28,.18],[0,-.19,-.3]);
    box(g,metal,[.07,.07,.45],[0,.01,-.83]);
    box(g,wood,[.16,.14,.3],[0,-.02,.08]);
  } else if (name === 'rifle') {
    box(g,wood,[.18,.2,.9],[0,-.02,.05]);
    box(g,metal,[.16,.16,.95],[0,.02,-.82]);
    box(g,metal,[.065,.07,.72],[0,.04,-1.55]);
    box(g,dark,[.12,.32,.2],[0,-.19,-.58]);
    box(g,gold,[.23,.05,.08],[0,.13,-.7]);
  } else if (name === 'sniper') {
    box(g,wood,[.17,.18,1.05],[0,-.03,.12]);
    box(g,metal,[.14,.15,1.1],[0,.02,-.92]);
    box(g,metal,[.055,.06,.95],[0,.03,-1.88]);
    const scope = new THREE.Mesh(new THREE.CylinderGeometry(.085,.085,.38,12),dark); scope.rotation.x=Math.PI/2; scope.position.set(0,.18,-.83); g.add(scope);
    box(g,dark,[.12,.3,.2],[0,-.18,-.65]);
  } else if (name === 'shotgun') {
    box(g,wood,[.2,.19,.78],[0,-.02,.12]);
    box(g,metal,[.17,.17,.7],[0,.02,-.62]);
    for (const x of [-.055,.055]) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(.045,.045,.78,10),metal);
      barrel.rotation.x=Math.PI/2; barrel.position.set(x,.03,-1.18); g.add(barrel);
    }
    box(g,dark,[.12,.28,.2],[0,-.19,-.52]);
  }
  g.position.set(.03,-.5,-.17);
  g.rotation.x = -.12;
  g.userData.baseRotation = g.rotation.x;
  return g;
}
function equipCharacter(group, weapon) {
  const mount = group?.userData.weaponMount;
  if (!mount || group.userData.currentWeapon === weapon) return;
  if (group.userData.weaponMesh) mount.remove(group.userData.weaponMesh);
  group.userData.weaponMesh = makeWeaponModel(weapon);
  if (group.userData.weaponMesh) mount.add(group.userData.weaponMesh);
  group.userData.currentWeapon = weapon;
}
function makeBoard() {
  const board = new THREE.Group();
  const deck = new THREE.Mesh(new THREE.BoxGeometry(.78,.08,.27), new THREE.MeshStandardMaterial({color:'#c6a15b',metalness:.22,roughness:.48}));
  board.add(deck);
  const truckMat = new THREE.MeshStandardMaterial({color:'#343434',metalness:.65});
  for (const x of [-.25,.25]) {
    const axle = new THREE.Mesh(new THREE.BoxGeometry(.08,.08,.34),truckMat); axle.position.x=x; board.add(axle);
    for (const z of [-.15,.15]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(.055,.055,.07,10),new THREE.MeshStandardMaterial({color:'#171717'}));
      wheel.rotation.x=Math.PI/2; wheel.position.set(x,-.07,z); board.add(wheel);
    }
  }
  board.position.y=.12;
  return board;
}
function makeCharacter(data) {
  const group = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: data.avatar?.skin || '#c58a63', roughness: .8 });
  const cloth = new THREE.MeshStandardMaterial({ color: data.avatar?.outfit || '#283b5b', roughness: .9 });
  const dark = new THREE.MeshStandardMaterial({ color: '#171512', roughness: .8 });
  const gold = new THREE.MeshStandardMaterial({ color: '#c6a15b', metalness: .7, roughness: .25 });
  const root = new THREE.Group(); group.add(root);
  box(root, cloth, [.66,.65,.34], [0,1.35,0]);
  box(root, cloth, [.55,.32,.32], [0,.88,0]);
  const neck = new THREE.Group(); neck.position.set(0,1.72,0); root.add(neck);
  box(neck, skin, [.43,.48,.42], [0,.21,0]);
  const arms = [];
  for (const side of [-1,1]) {
    const shoulder = new THREE.Group(); shoulder.position.set(side*.43,1.58,0); root.add(shoulder);
    box(shoulder, cloth, [.24,.48,.25], [0,-.22,0]);
    const elbow = new THREE.Group(); elbow.position.set(0,-.43,0); shoulder.add(elbow);
    box(elbow, skin, [.21,.42,.22], [0,-.2,0]); arms.push(shoulder);
  }
  const legs = [];
  for (const side of [-1,1]) {
    const hip = new THREE.Group(); hip.position.set(side*.17,.72,0); root.add(hip);
    box(hip, cloth, [.27,.43,.3], [0,-.2,0]);
    const knee = new THREE.Group(); knee.position.set(0,-.4,0); hip.add(knee);
    box(knee, dark, [.25,.42,.28], [0,-.2,.02]); legs.push(hip);
  }
  // Body remains exactly 11 articulated cubes. Weapons and cosmetics are separate meshes.
  const hat = new THREE.Group(); hat.position.set(0,2.2,0); root.add(hat);
  if (data.avatar?.accessory === 'hat') {
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(.28,.28,.07,24), dark); hat.add(brim);
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(.17,.19,.32,20), dark); crown.position.y=.19; hat.add(crown);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(.192,.192,.045,20), gold); band.position.y=.12; hat.add(band);
  }
  if (data.avatar?.accessory === 'bowtie') {
    const left = new THREE.Mesh(new THREE.TetrahedronGeometry(.12), gold);
    const right = new THREE.Mesh(new THREE.TetrahedronGeometry(.12), gold);
    left.position.set(-.09,1.65,-.19); right.position.set(.09,1.65,-.19); left.scale.set(1.1,.65,.4); right.scale.set(1.1,.65,.4); root.add(left,right);
  }
  const mount = new THREE.Group(); mount.position.set(0,-.42,-.22); arms[1].add(mount);
  group.userData = {
    root, arms, legs, data, weaponMount: mount, weaponMesh: null, currentWeapon: null,
    boardMesh: null, recoil: 0, status: 'alive', deathBlend: 0,
    animate(t, moving, p) {
      if (this.status === 'dead') {
        this.deathBlend = Math.min(1,this.deathBlend+.045);
        root.rotation.z = THREE.MathUtils.lerp(root.rotation.z, Math.PI/2, .14);
        root.rotation.x = THREE.MathUtils.lerp(root.rotation.x, .08, .1);
        arms[0].rotation.x = THREE.MathUtils.lerp(arms[0].rotation.x,-.4,.1);
        arms[1].rotation.x = THREE.MathUtils.lerp(arms[1].rotation.x,-.4,.1);
        return;
      }
      if (this.status === 'victory') {
        root.rotation.z = Math.sin(t*5)*.07;
        arms[0].rotation.x = -2.35 + Math.sin(t*6)*.18;
        arms[1].rotation.x = -2.35 - Math.sin(t*6)*.18;
        legs[0].rotation.x = Math.sin(t*7)*.35; legs[1].rotation.x = -Math.sin(t*7)*.35;
        return;
      }
      if (p?.isDropping) {
        root.rotation.x = .18 + Math.sin(t*5)*.04;
        arms[0].rotation.x = -1.05; arms[1].rotation.x = -1.05;
        arms[0].rotation.z = -.55; arms[1].rotation.z = .55;
        legs[0].rotation.x = .5; legs[1].rotation.x = -.5;
      } else if (p?.vehicleId) {
        root.rotation.x = -.16;
        arms[0].rotation.x = -.8; arms[1].rotation.x = -.8;
        arms[0].rotation.z = -.12; arms[1].rotation.z = .12;
        legs[0].rotation.x = .9; legs[1].rotation.x = .9;
      } else {
        root.rotation.x = 0;
        root.rotation.z = moving ? Math.sin(t*9)*.035 : 0;
        const sprinting = moving && p?.sprint === true;
        const cadence = sprinting ? 14 : 9;
        const stride = sprinting ? .94 : .58;
        const swing = Math.sin(t * cadence);
        root.rotation.x = sprinting ? .13 : 0;
        root.rotation.z = moving ? Math.sin(t * cadence * .5) * (sprinting ? .065 : .035) : 0;
        legs[0].rotation.x = moving ? swing * stride : 0;
        legs[1].rotation.x = moving ? -swing * stride : 0;
        arms[0].rotation.x = moving ? -swing * (sprinting ? .62 : .36) : -.18;
        arms[1].rotation.x = moving ? swing * (sprinting ? .62 : .36) : -.18;
        arms[0].rotation.z = sprinting ? -.16 : -.08; arms[1].rotation.z = sprinting ? .16 : .08;
      }
      if (this.weaponMesh) {
        const kick = this.recoil > 0 ? Math.sin(this.recoil*Math.PI)*.34 : 0;
        this.weaponMesh.rotation.x = this.weaponMesh.userData.baseRotation + kick;
        this.recoil = Math.max(0,this.recoil-.11);
      } else if (this.recoil > 0) {
        // Positive X rotation swings the fist toward the avatar's local -Z front.
        arms[1].rotation.x = 1.2;
        arms[1].rotation.z = -.18;
        this.recoil = Math.max(0,this.recoil-.16);
      }
    }
  };
  if (data.weapon) equipCharacter(group,data.weapon);
  return group;
}

function makeHouse(h) {
  const g = new THREE.Group();
  const type = h.type || 'cottage';
  const w = h.width, d = h.depth, height = h.height || 7, t = h.wallThickness || .8;
  const door = Math.min(w - 2, h.doorWidth || 3.6), halfW = w / 2, halfD = d / 2;
  const segment = (w - door) / 2;
  const wallMat = new THREE.MeshStandardMaterial({ color: h.wall || '#b7a187', roughness: .88 });
  const roofMat = new THREE.MeshStandardMaterial({ color: h.roof || '#514139', roughness: .82 });
  const woodMat = new THREE.MeshStandardMaterial({ color: '#493327', roughness: .82 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#6b4a32', roughness: .72 });
  const glassMat = new THREE.MeshStandardMaterial({ color: '#83b8c5', emissive: '#24505a', emissiveIntensity: .28, roughness: .16, metalness: .22 });
  const metalMat = new THREE.MeshStandardMaterial({ color: '#89979a', metalness: .72, roughness: .3 });
  box(g, trimMat, [w - .7, .24, d - .7], [0, -.11, 0]);
  box(g, wallMat, [t, height, d], [-halfW, height / 2, 0]);
  box(g, wallMat, [t, height, d], [halfW, height / 2, 0]);
  box(g, wallMat, [w, height, t], [0, height / 2, halfD]);
  box(g, wallMat, [segment, height, t], [-(door / 2 + segment / 2), height / 2, -halfD]);
  box(g, wallMat, [segment, height, t], [(door / 2 + segment / 2), height / 2, -halfD]);
  const doorHeight = Math.min(4.6, height - 1.1);
  box(g, wallMat, [door, height - doorHeight, t], [0, doorHeight + (height - doorHeight) / 2, -halfD]);
  for (const x of [-door / 2, door / 2]) {
    box(g, trimMat, [.2, doorHeight + .2, .22], [x, doorHeight / 2, -halfD - .08]);
  }
  box(g, trimMat, [door + .2, .18, .22], [0, doorHeight + .08, -halfD - .08]);
  const hinge = new THREE.Group();
  hinge.position.set(-door / 2, 0, -halfD - .12);
  box(hinge, woodMat, [door, doorHeight, .2], [door / 2, doorHeight / 2, 0]);
  box(hinge, trimMat, [door - .16, .12, .035], [door / 2, doorHeight - .22, -.12]);
  const handle = new THREE.Mesh(new THREE.SphereGeometry(.1, 10, 8), metalMat);
  handle.position.set(door - .32, doorHeight * .52, -.16); hinge.add(handle);
  g.add(hinge);
  g.userData.doorHinge = hinge;
  g.userData.doorOpen = !!h.doorOpen;
  g.userData.doorTarget = h.doorOpen ? -Math.PI / 2 : 0;
  g.userData.doorWidth = door;
  g.userData.buildingDepth = d;
  if (h.doorOpen) hinge.rotation.y = -Math.PI / 2;
  if (type === 'cottage' || type === 'cabin') {
    const roofA = box(g, roofMat, [w * .62, .68, d + 1.5], [-w * .22, height + .18, 0]); roofA.rotation.z = -.38;
    const roofB = box(g, roofMat, [w * .62, .68, d + 1.5], [w * .22, height + .18, 0]); roofB.rotation.z = .38;
    box(g, trimMat, [1.2, Math.min(2.4, height * .38), 1.2], [w * .25, height + 1.05, d * .16]);
  } else if (type === 'shop') {
    box(g, roofMat, [w + 1.5, .45, d + 1.5], [0, height + .25, 0]);
    box(g, trimMat, [w * .58, 1.1, .32], [0, height - 1.6, -halfD - .18]);
    for (const x of [-w * .23, w * .23]) box(g, glassMat, [.12, 2.8, 2.7], [x, 3.4, -halfD - .05]);
  } else if (type === 'warehouse') {
    const roofA = box(g, roofMat, [w * .58, .6, d + 2], [-w * .2, height + .2, 0]); roofA.rotation.z = -.22;
    const roofB = box(g, roofMat, [w * .58, .6, d + 2], [w * .2, height + .2, 0]); roofB.rotation.z = .22;
    for (let x = -w / 2 + 3; x < w / 2; x += 6) box(g, metalMat, [.22, height, .24], [x, height / 2, -halfD - .04]);
  } else {
    box(g, roofMat, [w + 1.4, .45, d + 1.4], [0, height + .24, 0]);
    const windowTransforms = [];
    for (let y = 3.5; y < height - 1; y += 5.2) {
      for (let x = -halfW + 4; x < halfW - 1; x += 10) {
        windowTransforms.push([x, y, -halfD - .08, .16, 1.55, .28]);
        windowTransforms.push([x, y, halfD + .08, .16, 1.55, .28]);
      }
      for (let z = -halfD + 4; z < halfD - 1; z += 10) {
        windowTransforms.push([-halfW - .08, y, z, .28, 1.55, .16]);
        windowTransforms.push([halfW + .08, y, z, .28, 1.55, .16]);
      }
    }
    if (windowTransforms.length) {
      const windowMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), glassMat, windowTransforms.length);
      const transform = new THREE.Object3D();
      for (let i = 0; i < windowTransforms.length; i++) {
        const [x, y, z, sx, sy, sz] = windowTransforms[i];
        transform.position.set(x, y, z);
        transform.scale.set(sx, sy, sz);
        transform.updateMatrix();
        windowMesh.setMatrixAt(i, transform.matrix);
      }
      windowMesh.instanceMatrix.needsUpdate = true;
      windowMesh.castShadow = false;
      windowMesh.receiveShadow = false;
      g.add(windowMesh);
    }
    for (let y = 3.2; y < height; y += 4.8) {
      box(g, trimMat, [w + .4, .16, d + .4], [0, y, 0]);
    }
    if (type === 'tower') {
      const antenna = new THREE.Mesh(new THREE.CylinderGeometry(.08, .18, 7, 8), metalMat);
      antenna.position.set(0, height + 3.8, 0); g.add(antenna);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(.24, 10, 8), new THREE.MeshBasicMaterial({ color: '#ff604a' }));
      beacon.position.y = height + 7.5; g.add(beacon);
    }
  }
  g.position.set(h.x, 0, h.z);
  scene.add(g);
  buildingMeshes.set(h.id, g);
}
function setDoorState(id, open) {
  const group = buildingMeshes.get(id);
  if (!group?.userData.doorHinge) return;
  group.userData.doorOpen = !!open;
  group.userData.doorTarget = open ? -Math.PI / 2 : 0;
  animatedDoors.add(group);
}
function makeChest(c) {
  const g=new THREE.Group();
  const wood=new THREE.MeshStandardMaterial({color:'#69452a',roughness:.8});
  const gold=new THREE.MeshStandardMaterial({color:'#d2ad54',metalness:.72,roughness:.22});
  box(g,wood,[1.45,.82,1],[0,.44,0]);
  box(g,gold,[1.5,.11,1.04],[0,.48,0]);
  const lid=new THREE.Group(); lid.position.set(0,.85,-.46); g.add(lid);
  box(lid,wood,[1.48,.24,1],[0,.12,.46]);
  box(lid,gold,[1.52,.07,1.03],[0,.13,.46]);
  const lock=box(g,gold,[.2,.3,.08],[0,.58,-.54]);
  g.position.set(c.x,0,c.z);
  g.userData.lid=lid; g.userData.lock=lock; g.userData.opened=!!c.opened;
  if(c.opened) { lid.rotation.x=-1.1; lock.visible=false; }
  scene.add(g); chestMeshes.set(c.id,g);
}
function setChestOpened(id) {
  const g=chestMeshes.get(id);
  if(!g||g.userData.opened)return;
  g.userData.opened=true;
  g.userData.lid.rotation.x=-1.1;
  g.userData.lock.visible=false;
  const glow=new THREE.PointLight('#f0c36d',1.8,7); glow.position.set(0,1.1,0); g.add(glow);
}
function createBike(b) {
  const g=new THREE.Group();
  const black=new THREE.MeshStandardMaterial({color:'#17191b',roughness:.7});
  const rubber=new THREE.MeshStandardMaterial({color:'#101112',roughness:.96});
  const metal=new THREE.MeshStandardMaterial({color:'#9fa9ae',metalness:.8,roughness:.25});
  const paint=new THREE.MeshStandardMaterial({color:'#a33c2c',metalness:.4,roughness:.32});
  const wheels=[];
  for(const z of [-.88,.9]){
    const wheel=new THREE.Mesh(new THREE.CylinderGeometry(.43,.43,.17,16),rubber);
    wheel.rotation.z=Math.PI/2; wheel.position.set(0,.48,z); g.add(wheel); wheels.push(wheel);
    const hub=new THREE.Mesh(new THREE.CylinderGeometry(.14,.14,.19,12),metal); hub.rotation.z=Math.PI/2; hub.position.set(0,.48,z); g.add(hub);
  }
  box(g,metal,[.12,.12,1.7],[0,.74,0]);
  box(g,paint,[.54,.4,.7],[0,1.02,-.08]);
  box(g,black,[.45,.16,.64],[0,1.28,.34]);
  const fork=box(g,metal,[.1,.75,.12],[0,.77,-.72]); fork.rotation.x=-.25;
  box(g,black,[.65,.08,.12],[0,1.25,-.92]);
  const lamp=new THREE.Mesh(new THREE.SphereGeometry(.16,12,10),new THREE.MeshStandardMaterial({color:'#f9e3a8',emissive:'#eacb72',emissiveIntensity:.65})); lamp.position.set(0,1.05,-1.02); g.add(lamp);
  g.position.set(b.x,0,b.z); g.rotation.y=b.yaw;
  g.userData.wheels=wheels; g.userData.riderId=b.riderId;
  scene.add(g); bikeMeshes.set(b.id,g);
}
function createHelicopter(p) {
  const g=new THREE.Group();
  const bodyMat=new THREE.MeshStandardMaterial({color:'#38434a',metalness:.35,roughness:.55});
  const glass=new THREE.MeshStandardMaterial({color:'#8caeb7',metalness:.55,roughness:.16,transparent:true,opacity:.85});
  const rotorMat=new THREE.MeshStandardMaterial({color:'#1d2022',metalness:.65,roughness:.35});
  const body=new THREE.Mesh(new THREE.CapsuleGeometry(.9,.9,5,10),bodyMat); body.rotation.x=Math.PI/2; g.add(body);
  const cockpit=new THREE.Mesh(new THREE.SphereGeometry(.83,16,12),glass); cockpit.scale.set(1,.72,.7); cockpit.position.z=-.72; g.add(cockpit);
  box(g,bodyMat,[.2,.25,3.2],[0,.1,1.7]);
  const tailRotor=new THREE.Group(); tailRotor.position.set(0,.1,3.2); g.add(tailRotor);
  const rotor=new THREE.Group(); rotor.position.y=1.1; g.add(rotor);
  for(let i=0;i<4;i++){const blade=box(rotor,rotorMat,[.18,.05,5.5],[0,0,0]);blade.rotation.y=i*Math.PI/2;}
  const rotorHub=new THREE.Mesh(new THREE.CylinderGeometry(.18,.18,.28,10),metalLike()); rotor.add(rotorHub);
  const skidMat=new THREE.MeshStandardMaterial({color:'#202427',metalness:.75});
  for(const x of [-.85,.85]){const skid=box(g,skidMat,[.1,.1,2.3],[x,-1.05,.1]);}
  g.position.set(p.x-55,78,p.z+24); scene.add(g);
  return {group:g,rotor,tailRotor,startX:p.x-55,startZ:p.z+24,startedAt:clock.elapsedTime};
}
function metalLike(){return new THREE.MeshStandardMaterial({color:'#b7c0c3',metalness:.8,roughness:.2});}
function createZoneVisual() {
  const group=new THREE.Group();
  const wall=new THREE.Mesh(
    new THREE.CylinderGeometry(1,1,1,160,1,true),
    new THREE.MeshBasicMaterial({color:'#20bfff',transparent:true,opacity:.24,side:THREE.DoubleSide,depthWrite:false})
  );
  wall.position.y=28;group.add(wall);
  const ring=new THREE.Mesh(new THREE.TorusGeometry(1,.028,8,192),new THREE.MeshBasicMaterial({color:'#49d8ff',transparent:true,opacity:1}));
  ring.rotation.x=Math.PI/2;ring.position.y=.35;group.add(ring);
  const top=new THREE.Mesh(new THREE.TorusGeometry(1,.035,8,192),new THREE.MeshBasicMaterial({color:'#d2f7ff',transparent:true,opacity:.98}));
  top.rotation.x=Math.PI/2;top.position.y=56;group.add(top);
  const middle=new THREE.Mesh(new THREE.TorusGeometry(1,.018,8,192),new THREE.MeshBasicMaterial({color:'#52cfff',transparent:true,opacity:.8}));
  middle.rotation.x=Math.PI/2;middle.position.y=28;group.add(middle);
  const sparks=new THREE.Group();
  const sparkCount = settings.quality === 'low' ? 18 : settings.quality === 'medium' ? 32 : 64;
  for(let i=0;i<sparkCount;i++){
    const a=i/sparkCount*Math.PI*2;
    const material=new THREE.MeshBasicMaterial({color:i%2?'#e4fbff':'#40caff'});
    const spark=new THREE.Mesh(new THREE.SphereGeometry(.12+(i%4)*.035,7,7),material);
    spark.position.set(Math.cos(a),.3+(i%11)*5,Math.sin(a));sparks.add(spark);
  }
  group.add(sparks);
  const rays=new THREE.Group();
  const rayCount = settings.quality === 'low' ? 10 : settings.quality === 'medium' ? 18 : 32;
  for(let i=0;i<rayCount;i++){
    const a=i/rayCount*Math.PI*2;
    const geometry=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0,0,0),new THREE.Vector3(0,56,0)]);
    const line=new THREE.Line(geometry,new THREE.LineBasicMaterial({color:'#8ceaff',transparent:true,opacity:.78}));
    line.userData.angle=a;rays.add(line);
  }
  group.add(rays);
  group.userData={wall,ring,top,middle,sparks,rays};scene.add(group);return group;
}
function applyRenderQuality() {
  if (!renderer) return;
  const maxDeviceRatio = settings.quality === 'high' ? 1.5 : settings.quality === 'medium' ? 1.05 : .82;
  renderStats.basePixelRatio = Math.min(window.devicePixelRatio || 1, maxDeviceRatio);
  renderStats.currentPixelRatio = Math.min(renderStats.currentPixelRatio || renderStats.basePixelRatio, renderStats.basePixelRatio);
  renderer.setPixelRatio(renderStats.currentPixelRatio);
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.shadowMap.enabled = settings.shadows && settings.quality === 'high';
  renderer.shadowMap.type = THREE.BasicShadowMap;
  renderer.toneMapping = settings.quality === 'high' ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
  renderer.toneMappingExposure = 1;
  if (scene?.userData.sun) {
    scene.userData.sun.castShadow = renderer.shadowMap.enabled;
    scene.userData.sun.shadow.mapSize.set(1024, 1024);
    scene.userData.sun.shadow.needsUpdate = true;
  }
}
function adaptRenderQuality(now) {
  renderStats.frames++;
  if (!renderStats.startedAt) renderStats.startedAt = now;
  const elapsed = now - renderStats.startedAt;
  if (elapsed < 2200) return;
  const fps = renderStats.frames * 1000 / elapsed;
  renderStats.frames = 0;
  renderStats.startedAt = now;
  let nextRatio = renderStats.currentPixelRatio;
  if (fps < 30) nextRatio = Math.max(.55, nextRatio - .12);
  else if (fps < 40) nextRatio = Math.max(.62, nextRatio - .07);
  else if (fps > 56) nextRatio = Math.min(renderStats.basePixelRatio, nextRatio + .035);
  if (Math.abs(nextRatio - renderStats.currentPixelRatio) > .01) {
    renderStats.currentPixelRatio = nextRatio;
    renderer.setPixelRatio(nextRatio);
    renderer.setSize(innerWidth, innerHeight, false);
  }
  if (fps < 28 && settings.quality !== 'low' && renderer.shadowMap.enabled) {
    renderer.shadowMap.enabled = false;
    toast('Modo desempenho ativado');
  }
}
function startGame(data) {
  gameActive=true; resultShown=false;
  scene=new THREE.Scene();
  scene.background=new THREE.Color('#9ac4cf');
  scene.fog=new THREE.Fog('#9ac4cf',1050,3900);
  camera=new THREE.PerspectiveCamera(settings.fov,innerWidth/innerHeight,.1,5200);
  if(!renderer) renderer=new THREE.WebGLRenderer({canvas:$('world'),antialias:!lowEndDevice,powerPreference:'high-performance',stencil:false,depth:true});
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  applyRenderQuality();
  renderStats.startedAt=0; renderStats.frames=0;
  animatedDoors.clear();
  scene.add(new THREE.HemisphereLight('#d9f4ff','#344333',2.25));
  const sun=new THREE.DirectionalLight('#fff1d2',3.1);
  sun.position.set(520,780,360); sun.castShadow=settings.shadows;
  sun.castShadow=renderer.shadowMap.enabled;
  sun.shadow.mapSize.set(1024,1024);
  sun.shadow.camera.left=-1100; sun.shadow.camera.right=1100;
  sun.shadow.camera.top=1100; sun.shadow.camera.bottom=-1100;
  sun.shadow.camera.near=10; sun.shadow.camera.far=2200;
  scene.add(sun);
  scene.userData.sun=sun;
  const ocean=new THREE.Mesh(new THREE.PlaneGeometry(5600,5600),new THREE.MeshStandardMaterial({color:'#123f55',roughness:.24,metalness:.16}));
  ocean.rotation.x=-Math.PI/2; ocean.position.y=-1.1; scene.add(ocean);
  const beach=new THREE.Mesh(new THREE.CircleGeometry(1500,144),new THREE.MeshStandardMaterial({color:'#d2bd8c',roughness:.95}));
  beach.rotation.x=-Math.PI/2; beach.position.y=-.12; scene.add(beach);
  const land=new THREE.Mesh(new THREE.CircleGeometry(1405,144),new THREE.MeshStandardMaterial({color:'#688a5b',roughness:.98}));
  land.rotation.x=-Math.PI/2; land.position.y=0; land.receiveShadow=true; scene.add(land);
  const shore=new THREE.Mesh(new THREE.TorusGeometry(1488,9,8,192),new THREE.MeshStandardMaterial({color:'#b9e8e8',roughness:.32,transparent:true,opacity:.75}));
  shore.rotation.x=Math.PI/2; shore.position.y=-.04; scene.add(shore);
  const inlandEdge=new THREE.Mesh(new THREE.TorusGeometry(1406,2.5,6,192),new THREE.MeshBasicMaterial({color:'#a7c28c',transparent:true,opacity:.65}));
  inlandEdge.rotation.x=Math.PI/2; inlandEdge.position.y=.015; scene.add(inlandEdge);
  const lake=new THREE.Group();
  const lakeSurface=new THREE.Mesh(new THREE.CircleGeometry(1,72),new THREE.MeshStandardMaterial({color:'#287f99',roughness:.2,metalness:.18,transparent:true,opacity:.93}));
  lakeSurface.rotation.x=-Math.PI/2; lakeSurface.scale.set(205,145,1); lakeSurface.position.set(430,.03,-300); lake.add(lakeSurface);
  const lakeRim=new THREE.Mesh(new THREE.TorusGeometry(1,2.5,6,96),new THREE.MeshBasicMaterial({color:'#a6e2df',transparent:true,opacity:.65}));
  lakeRim.rotation.x=Math.PI/2; lakeRim.scale.set(205,145,1); lakeRim.position.set(430,.04,-300); lake.add(lakeRim);
  scene.add(lake); scene.userData.lake=lake;
  const riverMat=new THREE.MeshStandardMaterial({color:'#24778e',roughness:.24,metalness:.12,transparent:true,opacity:.92,side:THREE.DoubleSide});
  const riverPoints=[new THREE.Vector3(-1250,.03,360),new THREE.Vector3(-900,.03,300),new THREE.Vector3(-560,.03,370),new THREE.Vector3(-240,.03,280),new THREE.Vector3(40,.03,340),new THREE.Vector3(320,.03,260)];
  const riverCurve=new THREE.CatmullRomCurve3(riverPoints);
  const riverVertices=[],riverIndices=[],riverSegments=100;
  for(let i=0;i<=riverSegments;i++){
    const u=i/riverSegments,point=riverCurve.getPointAt(u),tangent=riverCurve.getTangentAt(u);
    const length=Math.hypot(tangent.x,tangent.z)||1;
    const nx=-tangent.z/length,nz=tangent.x/length;
    riverVertices.push(point.x+nx*23,.035,point.z+nz*23,point.x-nx*23,.035,point.z-nz*23);
    if(i<riverSegments){const a=i*2,b=a+1,cc=a+2,d=a+3;riverIndices.push(a,b,cc,b,d,cc);}
  }
  const riverGeometry=new THREE.BufferGeometry();
  riverGeometry.setAttribute('position',new THREE.Float32BufferAttribute(riverVertices,3));
  riverGeometry.setIndex(riverIndices);riverGeometry.computeVertexNormals();
  const river=new THREE.Mesh(riverGeometry,riverMat);scene.add(river);
  const bridge=new THREE.Group();
  const bridgeWood=new THREE.MeshStandardMaterial({color:'#76573b',roughness:.9});
  box(bridge,bridgeWood,[92,1.2,14],[0,.2,0]);
  for(let i=0;i<11;i++)box(bridge,bridgeWood,[.55,2.6,.6],[-44+i*8,1, -8]);
  bridge.position.set(-230,0,295); bridge.rotation.y=-.16; scene.add(bridge);
  const roadMat=new THREE.MeshStandardMaterial({color:'#353a3a',roughness:.94});
  const lineMat=new THREE.MeshBasicMaterial({color:'#d6c78a'});
  for(const [x,z,width,depth] of [[0,0,42,2750],[0,0,2750,42],[-760,-650,22,360],[760,-650,22,360],[-760,650,22,360],[760,650,22,360]]) {
    const road=new THREE.Mesh(new THREE.PlaneGeometry(width,depth),roadMat);
    road.rotation.x=-Math.PI/2; road.position.set(x,.025,z); scene.add(road);
  }
  for(let i=-13;i<=13;i++){
    const markA=new THREE.Mesh(new THREE.PlaneGeometry(1.2,22),lineMat);
    markA.rotation.x=-Math.PI/2; markA.position.set(0,.04,i*96); scene.add(markA);
    const markB=new THREE.Mesh(new THREE.PlaneGeometry(22,1.2),lineMat);
    markB.rotation.x=-Math.PI/2; markB.position.set(i*96,.04,0); scene.add(markB);
  }
  const trunkMat=new THREE.MeshStandardMaterial({color:'#4b3929',roughness:1});
  const foliageMat=new THREE.MeshStandardMaterial({color:'#466c42',roughness:1});
  const treeCount=settings.quality==='low'?105:settings.quality==='medium'?175:260;
  const treeInstances=[];
  for(let i=0;i<treeCount;i++){
    const angle=Math.random()*Math.PI*2;
    const radius=260+Math.sqrt(Math.random())*1080;
    const x=Math.cos(angle)*radius,z=Math.sin(angle)*radius;
    const nearDistrict=[[-760,-650],[760,-650],[-760,650],[760,650],[0,760],[0,-760]].some(([cx,cz])=>Math.abs(x-cx)<175&&Math.abs(z-cz)<165);
    if(nearDistrict||Math.hypot(x,z)>1350||Math.hypot(x,z)<310)continue;
    treeInstances.push({x,z,height:7+Math.random()*16,crown:3+Math.random()*2});
  }
  if(treeInstances.length){
    const transform=new THREE.Object3D();
    const trunks=new THREE.InstancedMesh(new THREE.CylinderGeometry(.3,.55,1,6),trunkMat,treeInstances.length);
    const crowns=new THREE.InstancedMesh(new THREE.ConeGeometry(1,1,6),foliageMat,treeInstances.length);
    for(let i=0;i<treeInstances.length;i++){
      const tree=treeInstances[i];
      transform.position.set(tree.x,tree.height/2,tree.z);
      transform.scale.set(1,tree.height,1); transform.updateMatrix(); trunks.setMatrixAt(i,transform.matrix);
      transform.position.set(tree.x,tree.height+2.5,tree.z);
      transform.scale.set(tree.crown,6+Math.random()*6,tree.crown); transform.updateMatrix(); crowns.setMatrixAt(i,transform.matrix);
    }
    trunks.instanceMatrix.needsUpdate=true; crowns.instanceMatrix.needsUpdate=true;
    trunks.castShadow=renderer.shadowMap.enabled; crowns.castShadow=renderer.shadowMap.enabled;
    trunks.receiveShadow=false; crowns.receiveShadow=false;
    scene.add(trunks,crowns);
  }
  players.clear(); structures.clear(); pickupMeshes.clear(); buildingMeshes.clear(); chestMeshes.clear(); bikeMeshes.clear(); animatedDoors.clear(); projectiles=[]; effects=[]; localState=null; helicopter=null;
  if(Array.isArray(data.buildings)) data.buildings.forEach(makeHouse);
  if(Array.isArray(data.chests)) data.chests.forEach(makeChest);
  if(Array.isArray(data.bikes)) data.bikes.forEach(createBike);
  const zone=createZoneVisual(); scene.userData.zone=zone;
  clock=new THREE.Clock();
  applyState(data);
  const me=(data.players||[]).find(p=>p.id===selfId);
  if(me){localState=me;yaw=me.yaw||0;localRig=players.get(selfId)?.group;}
  helicopter=me?createHelicopter(me):null;
  $('drop-banner').classList.remove('hidden'); $('drop-banner').textContent='SALTA DO HELICÓPTERO';
  $('world').onclick=()=>{if(!isTouch()){if(!pointerLocked)$('world').requestPointerLock?.();else fire();}};
  animate();
}
function isTouch(){return matchMedia('(pointer:coarse)').matches;}
function resize(){if(!renderer||!camera)return;camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);}
function applyState(state) {
  if(!scene||!state)return;
  if(Array.isArray(state.pickups)) syncPickups(state.pickups);
  if(Array.isArray(state.buildings)) state.buildings.forEach(h=>{if(!buildingMeshes.has(h.id))makeHouse(h);});
  if(Array.isArray(state.chests)) state.chests.forEach(c=>{if(!chestMeshes.has(c.id))makeChest(c);});
  if(Array.isArray(state.bikes)) syncBikes(state.bikes);
  for(const p of state.players||[]){
    let entry=players.get(p.id);
    if(!entry){const group=makeCharacter(p);scene.add(group);entry={group,target:p,status:p.alive?'alive':'dead',deadAt:0};players.set(p.id,entry);}
    const wasAlive=entry.target?.alive!==false;
    entry.target=p; entry.group.userData.data=p;
    if(wasAlive&&!p.alive){entry.status='dead';entry.deadAt=clock?.elapsedTime||0;entry.group.userData.status='dead';}
    if(entry.status==='dead'&&!p.alive) entry.group.userData.status='dead';
    equipCharacter(entry.group,p.weapon);
    if(p.id===selfId){localState=p;updateHud(p);renderInventory(p);localRig=entry.group;}
  }
  for(const s of state.structures||[])if(!structures.has(s.id))addStructure(s);
  const alive=(state.players||[]).filter(p=>p.alive).length;
  $('players-alive').textContent='SOBREVIVENTES: '+alive;
  if(state.zone)updateZone(state.zone);
}
function updateHud(p){
  $('health').textContent='♥ '+p.health+'　◆ '+p.shield;
  $('resources').textContent='MADEIRA '+(p.resources?.wood??0)+' · PEDRA '+(p.resources?.stone??0)+' · METAL '+(p.resources?.metal??0);
  $('weapon-label').textContent=WEAPON_NAMES[p.weapon]||'PUNHOS';
  $('kills-label').textContent='KILLS '+(p.kills??0);
  $('rank-label').textContent=currentMode==='ranked'?'RANQUEADA · '+rankTitle(p.rankedPoints||0)+' · '+(p.rankedPoints||0)+' RP':'MODO NORMAL';
  const ammo=p.weapon==='fists'?'SEM MUNIÇÃO':((p.ammo?.[p.weapon]??0)+' '+(AMMO_NAMES[p.weapon]||''));
  $('ammo-label').textContent=ammo.toUpperCase();
  if(p.isDropping){$('drop-banner').classList.remove('hidden');$('drop-banner').textContent=p.boardDeployed?'PRANCHA DE POUSO ATIVADA':'SALTA DO HELICÓPTERO';}
  else $('drop-banner').classList.add('hidden');
}
function renderInventory(p){
  if(!p?.inventory)return;
  const stamp=JSON.stringify([p.inventory,p.selectedSlot,p.ammo]);
  if(stamp===inventoryStamp)return; inventoryStamp=stamp;
  const host=$('inventory'); host.replaceChildren();
  for(let i=0;i<4;i++){
    const weapon=p.inventory[i],button=document.createElement('button');
    button.className='inventory-slot'+(weapon?'':' empty')+(p.selectedSlot===i?' active':'');
    button.type='button';
    const key=document.createElement('span');key.className='slot-key';key.textContent=String(i+1);
    const name=document.createElement('span');name.className='slot-name';name.textContent=weapon?(WEAPON_NAMES[weapon]||weapon):'VAZIO';
    const ammo=document.createElement('span');ammo.className='slot-ammo';ammo.textContent=weapon&&weapon!=='fists'?(p.ammo?.[weapon]??0)+' munições':'—';
    button.append(key,name,ammo);
    if(weapon)button.onclick=()=>socket.emit('player:select-slot',i);
    host.append(button);
  }
}
function updateZone(z){
  const group=scene?.userData.zone;if(!group)return;
  const radius=Math.max(1,z.radius);
  group.position.set(z.x,0,z.z);
  // All barrier geometries are unit-radius, so scale them to the actual world radius.
  group.userData.wall.scale.set(radius,56,radius);
  group.userData.ring.scale.set(radius,radius,radius);
  group.userData.top.scale.set(radius,radius,radius);
  group.userData.middle.scale.set(radius,radius,radius);
  group.userData.sparks.scale.set(radius,1,radius);
  for(const line of group.userData.rays.children){
    const a=line.userData.angle;
    line.position.set(Math.cos(a)*radius,0,Math.sin(a)*radius);
  }
}
function addStructure(s){
  if(!scene||structures.has(s.id))return;
  const group=new THREE.Group();
  const timber=new THREE.MeshStandardMaterial({color:'#9b7045',roughness:.9});
  const dark=new THREE.MeshStandardMaterial({color:'#54351f',roughness:.88});
  const metal=new THREE.MeshStandardMaterial({color:'#6a7779',metalness:.55,roughness:.38});
  if(s.type==='wall'){
    box(group,dark,[5.2,.22,.52],[0,.12,0]);
    box(group,timber,[.24,3.15,.42],[-2.35,1.65,0]);
    box(group,timber,[.24,3.15,.42],[2.35,1.65,0]);
    for(let i=0;i<5;i++)box(group,timber,[.92,2.65,.24],[-1.6+i*.8,1.55,0]);
    box(group,dark,[5.1,.24,.48],[0,3.15,0]);
    box(group,metal,[5.2,.08,.56],[0,2.9,.02]);
  }else{
    const deck=box(group,timber,[4.2,.22,5.2],[0,1.05,0]);deck.rotation.x=.34;
    for(const x of [-1.9,1.9]){
      const support=box(group,dark,[.22,.55,5],[x,.55,0]);support.rotation.x=.34;
      const rail=box(group,timber,[.18,.5,5],[x,1.38,0]);rail.rotation.x=.34;
    }
    for(let i=0;i<7;i++){
      const rung=box(group,dark,[4.05,.08,.12],[0,1.02,-2.35+i*.78]);rung.rotation.x=.34;
    }
    box(group,metal,[4.3,.07,.14],[0,1.88,-2.3]);
  }
  group.position.set(s.x,0,s.z);group.rotation.y=s.yaw;scene.add(group);structures.set(s.id,group);
}
function build(type){ack('build:place',{type,yaw}).then(result=>{if(!result?.ok)toast(result?.error||'Não foi possível construir');else toast(type==='wall'?'Parede construída':'Rampa construída');});}
function findNearbyDoor(maxDistance=8){
  if(!localState)return null;
  let nearest=null,best=maxDistance;
  for(const [id,group] of buildingMeshes){
    const h=group.userData,data=group.position;
    const dx=Math.abs(localState.x-data.x);
    const dz=Math.abs(localState.z-(data.z-(h.buildingDepth||30)/2));
    const distance=Math.hypot(dx,Math.max(0,dz-1.6));
    if(dx<=(h.doorWidth||5)/2+3.5&&dz<=7&&distance<best){best=distance;nearest=id;}
  }
  return nearest?{id:nearest,distance:best}:null;
}
function toggleNearbyDoor(){
  const nearest=findNearbyDoor(8);
  if(!nearest){toast('Aproxima-te de uma porta');return;}
  ack('door:toggle',{id:nearest.id}).then(result=>{if(!result?.ok)toast(result?.error||'Porta indisponível');else toast(result.doorOpen?'Porta aberta':'Porta fechada');});
}
function fire(){
  if(!gameActive||resultShown||!camera)return;
  const cameraForward=new THREE.Vector3();camera.getWorldDirection(cameraForward);
  cameraForward.y=0;
  if(cameraForward.lengthSq()<1e-8)return;
  cameraForward.normalize();
  const aimYaw=Math.atan2(-cameraForward.x,-cameraForward.z);
  socket.emit('combat:fire',{yaw:aimYaw});
  const e=players.get(selfId);if(e)e.group.userData.recoil=1;
}
function syncPickups(items){
  if(!scene||!Array.isArray(items))return;
  const live=new Set(items.map(i=>i.id));
  for(const [id,mesh]of pickupMeshes)if(!live.has(id)){scene.remove(mesh);pickupMeshes.delete(id);}
  for(const item of items){
    if(pickupMeshes.has(item.id))continue;
    const color={wood:'#b78345',stone:'#9ca3af',metal:'#d6b85c'}[item.resource]||'#fff';
    const mesh=new THREE.Mesh(new THREE.OctahedronGeometry(.7,0),new THREE.MeshStandardMaterial({color,roughness:.42,metalness:item.resource==='metal'?.7:.04,emissive:color,emissiveIntensity:.18}));
    mesh.position.set(item.x,.8,item.z);scene.add(mesh);pickupMeshes.set(item.id,mesh);
  }
}
function syncBikes(items){
  if(!scene||!Array.isArray(items))return;
  for(const b of items){
    let g=bikeMeshes.get(b.id);if(!g){createBike(b);g=bikeMeshes.get(b.id);}
    g.userData.riderId=b.riderId;g.position.set(b.x,0,b.z);g.rotation.y=b.yaw;
  }
}
function collectNearbyPickup(){
  const now=Date.now();if(now-lastCollect<250)return;const me=localState;if(!me)return;
  let nearest=null,best=3.5;
  for(const[id,mesh]of pickupMeshes){const d=Math.hypot(me.x-mesh.position.x,me.z-mesh.position.z);if(d<best){best=d;nearest=id;}}
  if(!nearest){toast('Não há recursos por perto');return;}
  lastCollect=now;ack('pickup:collect',{id:nearest}).then(r=>{if(!r?.ok)toast(r?.error||'Não foi possível recolher');});
}
function openNearbyChest(){
  const now=Date.now();if(now-lastLoot<300)return;const me=localState;if(!me)return;
  let nearest=null,best=6;
  for(const[id,g]of chestMeshes){if(g.userData.opened)continue;const d=Math.hypot(me.x-g.position.x,me.z-g.position.z);if(d<best){best=d;nearest=id;}}
  if(!nearest){toast('Aproxima-te de um baú fechado');return;}
  lastLoot=now;ack('loot:open',{id:nearest}).then(r=>{if(r?.ok)toast('Encontraste '+(WEAPON_NAMES[r.weapon]||r.weapon)+' e '+r.ammo+' munições!');else toast(r?.error||'Baú indisponível');});
}
function activateNearby(){
  if(!localState)return;
  if(localState.vehicleId){toggleVehicle();return;}
  const options=[];
  for(const [id,chest] of chestMeshes){
    if(chest.userData.opened)continue;
    const distance=Math.hypot(localState.x-chest.position.x,localState.z-chest.position.z);
    if(distance<=6)options.push({type:'chest',id,distance});
  }
  for(const [id,pickup] of pickupMeshes){
    const distance=Math.hypot(localState.x-pickup.position.x,localState.z-pickup.position.z);
    if(distance<=3.5)options.push({type:'pickup',id,distance});
  }
  for(const [id,bike] of bikeMeshes){
    if(bike.userData.riderId)continue;
    const distance=Math.hypot(localState.x-bike.position.x,localState.z-bike.position.z);
    if(distance<=5.5)options.push({type:'vehicle',id,distance});
  }
  const door=findNearbyDoor(8);
  if(door)options.push({type:'door',id:door.id,distance:door.distance});
  options.sort((a,b)=>a.distance-b.distance);
  const target=options[0];
  if(!target){toast('Nada para ativar por perto');return;}
  if(target.type==='chest')openNearbyChest();
  else if(target.type==='pickup')collectNearbyPickup();
  else if(target.type==='vehicle')toggleVehicle();
  else toggleNearbyDoor();
}
function toggleVehicle(){
  ack('vehicle:toggle',{}).then(r=>{if(r?.ok)toast(r.mounted?'Moto ligada — acelera!':'Saíste da moto');else toast(r?.error||'Moto indisponível');});
}
function showShot(shot){
  if(!scene)return;
  const start=new THREE.Vector3(shot.x,shot.y,shot.z);
  const dir=new THREE.Vector3(shot.dx,0,shot.dz).normalize();
  const color={fists:'#f4d18b',cane:'#ffd76b',duel:'#fff1b1',umbrella:'#8ce8ff',candelabra:'#ff823d'}[shot.weapon]||'#fff0c0';
  const length=Math.min(shot.range,shot.weapon==='cane'?18:shot.weapon==='fists'?2.8:55);
  const end=start.clone().addScaledVector(dir,length);
  const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints([start,end]),new THREE.LineBasicMaterial({color,transparent:true,opacity:.9}));
  scene.add(line);
  const flash=new THREE.Mesh(new THREE.SphereGeometry(.16,8,8),new THREE.MeshBasicMaterial({color,transparent:true,opacity:.95}));
  flash.position.copy(start);scene.add(flash);
  projectiles.push({line,flash,life:0,duration:shot.weapon==='fists'?.09:.16});
}
function createDropHelicopter(){
  const me=localState;if(!me)return;
  helicopter=createHelicopter(me);
}
function animate(){
  if(!gameActive||!scene)return;
  requestAnimationFrame(animate);
  const dt=Math.min(clock.getDelta(),.05),t=clock.elapsedTime;
  const forward=(keys.has('KeyW')?1:0)-(keys.has('KeyS')?1:0);
  const strafe=(keys.has('KeyD')?1:0)-(keys.has('KeyA')?1:0);
  const moving=forward!==0||strafe!==0;
  if(Date.now()-lastInput>45&&!resultShown){
    socket.emit('player:input',{forward,strafe,sprint:keys.has('ShiftLeft'),jump:keys.has('Space'),yaw});
    lastInput=Date.now();
  }
  for(const[id,entry]of players){
    const p=entry.target,g=entry.group;
    const drawY=p.y+(p.vehicleId ? .35 : 0);
    g.position.lerp(playerDrawTarget.set(p.x,drawY,p.z),.36);
    g.rotation.y=p.yaw;
    if(p.boardDeployed&&p.isDropping&&!g.userData.boardMesh){g.userData.boardMesh=makeBoard();g.add(g.userData.boardMesh);}
    if((!p.boardDeployed||!p.isDropping)&&g.userData.boardMesh){g.remove(g.userData.boardMesh);g.userData.boardMesh=null;}
    g.userData.animate(t,id===selfId?moving:Math.abs(p.vx||0)+Math.abs(p.vz||0)>.3,p);
    if(p.vehicleId){const bike=bikeMeshes.get(p.vehicleId);if(bike){for(const wheel of bike.userData.wheels)wheel.rotation.x-=dt*12;}}
  }
  if(helicopter){
    const age=t-helicopter.startedAt;
    helicopter.group.position.x=helicopter.startX+age*18;
    helicopter.group.position.z=helicopter.startZ+Math.sin(age*1.1)*5;
    helicopter.rotor.rotation.y+=dt*28;
    helicopter.tailRotor.rotation.z+=dt*24;
    if(age>6){scene.remove(helicopter.group);helicopter=null;}
  }
  for(let i=projectiles.length-1;i>=0;i--){
    const p=projectiles[i];p.life+=dt;const alpha=Math.max(0,1-p.life/p.duration);
    p.line.material.opacity=alpha;p.flash.scale.setScalar(1+ p.life*5);p.flash.material.opacity=alpha;
    if(p.life>=p.duration){scene.remove(p.line,p.flash);p.line.geometry.dispose();p.line.material.dispose();p.flash.geometry.dispose();p.flash.material.dispose();projectiles.splice(i,1);}
  }
  const zone=scene.userData.zone;
  if(zone){zone.userData.ring.rotation.z+=dt*.15;zone.userData.top.rotation.z-=dt*.1;zone.userData.sparks.rotation.y+=dt*.12;}
  /* Static shoreline water stays anchored to the map. */
  for(const building of animatedDoors){
    const door=building.userData.doorHinge;
    if(!door){animatedDoors.delete(building);continue;}
    const target=building.userData.doorTarget||0;
    door.rotation.y=THREE.MathUtils.lerp(door.rotation.y,target,Math.min(1,dt*7));
    if(Math.abs(door.rotation.y-target)<.012){door.rotation.y=target;animatedDoors.delete(building);}
  }
  const me=players.get(selfId)?.group;
  if(me){
    const riding=!!localState?.vehicleId;
    cameraDrawOffset.set(Math.sin(yaw)*(riding?8.5:5.8),riding?4.3:3.3+pitch*2,Math.cos(yaw)*(riding?8.5:5.8));
    playerDrawTarget.copy(me.position).add(cameraDrawOffset);
    camera.position.lerp(playerDrawTarget,.14);
    camera.lookAt(me.position.x,me.position.y+(riding?1.5:1.3),me.position.z);
  }
  adaptRenderQuality(performance.now());
  renderer.render(scene,camera);
}
function setupMobile(){
  let moving=false,moveOrigin={x:0,y:0},lookPointer=null,lookX=0,lookY=0;
  let fireTimer=null,buildTimer=null,buildLongPressed=false;
  const zone=$('stick-zone'),stick=$('stick'),world=$('world');
  const movementKeys=['KeyW','KeyS','KeyA','KeyD'];
  zone.addEventListener('pointerdown',e=>{
    if(!gameActive)return;
    moving=true;moveOrigin={x:e.clientX,y:e.clientY};
    zone.setPointerCapture(e.pointerId);
  });
  zone.addEventListener('pointermove',e=>{
    if(!moving)return;
    const dx=Math.max(-42,Math.min(42,e.clientX-moveOrigin.x));
    const dy=Math.max(-42,Math.min(42,e.clientY-moveOrigin.y));
    stick.style.transform='translate('+dx+'px,'+dy+'px)';
    movementKeys.forEach(k=>keys.delete(k));
    keys.delete('ShiftLeft');
    if(dy<-10)keys.add('KeyW');if(dy>10)keys.add('KeyS');
    if(dx<-10)keys.add('KeyA');if(dx>10)keys.add('KeyD');
    if(Math.hypot(dx,dy)>32)keys.add('ShiftLeft');
  });
  const stopMove=()=>{
    moving=false;stick.style.transform='';
    movementKeys.forEach(k=>keys.delete(k));
    keys.delete('ShiftLeft');
  };
  zone.addEventListener('pointerup',stopMove);
  zone.addEventListener('pointercancel',stopMove);
  world.addEventListener('pointerdown',e=>{
    if(!gameActive||!mobileDevice||e.clientX<innerWidth*.32)return;
    lookPointer=e.pointerId;lookX=e.clientX;lookY=e.clientY;
    world.setPointerCapture(e.pointerId);
  });
  world.addEventListener('pointermove',e=>{
    if(lookPointer!==e.pointerId)return;
    const dx=e.clientX-lookX,dy=e.clientY-lookY;
    lookX=e.clientX;lookY=e.clientY;
    yaw-=dx*.0042;
    pitch=Math.max(-.7,Math.min(.7,pitch-dy*.0034));
  });
  const stopLook=e=>{if(lookPointer===e.pointerId)lookPointer=null;};
  world.addEventListener('pointerup',stopLook);
  world.addEventListener('pointercancel',stopLook);

  const fireButton=document.querySelector('[data-action=fire]');
  fireButton.addEventListener('pointerdown',e=>{
    if(!gameActive)return;e.preventDefault();fire();
    fireTimer=setInterval(()=>{if(gameActive&&!resultShown)fire();},130);
  });
  const stopFire=()=>{if(fireTimer){clearInterval(fireTimer);fireTimer=null;}};
  fireButton.addEventListener('pointerup',stopFire);
  fireButton.addEventListener('pointercancel',stopFire);
  fireButton.addEventListener('pointerleave',stopFire);

  const buildButton=document.querySelector('[data-action=build]');
  const buildLabel=$('build-type');
  buildButton.addEventListener('pointerdown',e=>{
    if(!gameActive)return;e.preventDefault();
    buildLongPressed=false;
    buildTimer=setTimeout(()=>{
      mobileBuildType=mobileBuildType==='wall'?'ramp':'wall';
      buildLabel.textContent=mobileBuildType==='wall'?'PAREDE':'RAMPA';
      buildLongPressed=true;
      toast('Construção selecionada: '+(mobileBuildType==='wall'?'parede':'rampa'));
    },520);
  });
  const stopBuild=()=>{
    if(buildTimer){clearTimeout(buildTimer);buildTimer=null;}
    if(gameActive&&!buildLongPressed)build(mobileBuildType);
  };
  buildButton.addEventListener('pointerup',stopBuild);
  buildButton.addEventListener('pointercancel',()=>{if(buildTimer)clearTimeout(buildTimer);buildTimer=null;});

  const activateButton=document.querySelector('[data-action=activate]');
  activateButton.addEventListener('pointerdown',e=>{
    if(!gameActive)return;e.preventDefault();activateNearby();
  });
  const jumpButton=document.querySelector('[data-action=jump]');
  jumpButton.addEventListener('pointerdown',e=>{if(!gameActive)return;e.preventDefault();keys.add('Space');});
  const stopJump=()=>keys.delete('Space');
  jumpButton.addEventListener('pointerup',stopJump);
  jumpButton.addEventListener('pointercancel',stopJump);
}
function onKeyDown(e){
  if(!gameActive)return;
  if(['Space','ArrowUp','ArrowDown'].includes(e.code))e.preventDefault();
  keys.add(e.code);
  if(e.code==='KeyQ')build('wall');
  if(e.code==='KeyE')build('ramp');
  if(e.code==='KeyF'&&!e.repeat)collectNearbyPickup();
  if(e.code==='KeyG'&&!e.repeat)openNearbyChest();
  if(e.code==='KeyV'&&!e.repeat)toggleVehicle();
  if(e.code==='KeyR'&&!e.repeat)toggleNearbyDoor();
  if(/^Digit[1-4]$/.test(e.code))socket.emit('player:select-slot',Number(e.code.slice(-1))-1);
}
function onKeyUp(e){keys.delete(e.code);}
document.addEventListener('keydown',onKeyDown);
document.addEventListener('keyup',onKeyUp);
document.addEventListener('pointerlockchange',()=>pointerLocked=document.pointerLockElement===$('world'));
document.addEventListener('mousemove',e=>{if(pointerLocked&&gameActive){yaw-=e.movementX*settings.sensitivity;pitch=Math.max(-.7,Math.min(.7,pitch-e.movementY*settings.sensitivity));}});
window.addEventListener('resize',resize);
setupMobile();

let previewScene, previewCamera, previewRenderer, previewCharacter, previewFrame = false;
function initAvatarPreview() {
  const host=$('avatar-preview');
  previewRenderer=new THREE.WebGLRenderer({antialias:true,alpha:true});
  previewRenderer.setPixelRatio(Math.min(devicePixelRatio,1.5));previewRenderer.setSize(host.clientWidth||320,host.clientHeight||260);
  host.replaceChildren(previewRenderer.domElement);
  previewScene=new THREE.Scene();previewCamera=new THREE.PerspectiveCamera(35,(host.clientWidth||320)/(host.clientHeight||260),.1,30);
  previewCamera.position.set(3.2,2.4,5.2);previewCamera.lookAt(0,1.1,0);
  previewScene.add(new THREE.HemisphereLight('#fff0d9','#3a3028',2));
  const key=new THREE.DirectionalLight('#fff0d9',2.4);key.position.set(3,5,4);previewScene.add(key);
  const floor=new THREE.Mesh(new THREE.CircleGeometry(1.5,48),new THREE.MeshStandardMaterial({color:'#4b3b29',roughness:1}));floor.rotation.x=-Math.PI/2;floor.position.y=-.04;previewScene.add(floor);
  rebuildAvatarPreview();
  const render=()=>{if(!previewRenderer)return;if(previewCharacter)previewCharacter.rotation.y+=.006;previewRenderer.render(previewScene,previewCamera);requestAnimationFrame(render);};
  if(!previewFrame){previewFrame=true;render();}
}
function rebuildAvatarPreview(){if(!previewScene)return;if(previewCharacter)previewScene.remove(previewCharacter);previewCharacter=makeCharacter({id:'preview',name:'Preview',avatar,weapon:'fists'});previewScene.add(previewCharacter);}
function updateAvatar(){avatar={skin:$('skin-color').value,outfit:$('outfit-color').value,accessory:$('accessory').value};rebuildAvatarPreview();socket.emit('player:avatar',avatar);}
$('skin-color').oninput=updateAvatar;$('outfit-color').oninput=updateAvatar;$('accessory').onchange=updateAvatar;$('save-avatar').onclick=()=>{updateAvatar();toast('Avatar aplicado');};
$('sensitivity').oninput=e=>settings.sensitivity=Number(e.target.value)/10000;
$('fov').oninput=e=>{settings.fov=Number(e.target.value);if(camera){camera.fov=settings.fov;camera.updateProjectionMatrix();}};
$('quality').value=settings.quality;$('shadows').checked=settings.shadows;
$('quality').onchange=e=>{settings.quality=e.target.value;settings.shadows=settings.quality==='high'&&$('shadows').checked;if(renderer)applyRenderQuality();};
$('shadows').onchange=e=>{settings.shadows=e.target.checked;if(renderer)applyRenderQuality();};
$('weapon-label').textContent='PUNHOS';
initAvatarPreview();
