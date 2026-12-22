import * as THREE from 'three';

const socket = io();
const $ = id => document.getElementById(id);
let currentRoom = null, selfId = null, scene, camera, renderer, clock, localRig, players = new Map(), structures = new Map(), pickupMeshes = new Map(), keys = new Set(), yaw = 0, pitch = 0, lastInput = 0, lastCollect = 0, gameActive = false, pointerLocked = false;
let avatar = { skin: '#c58a63', outfit: '#283b5b', accessory: 'none' };
const settings = { sensitivity: 0.0008, fov: 75, quality: 'medium', shadows: true };
const toast = message => { $('toast').textContent = message; setTimeout(() => { if ($('toast').textContent === message) $('toast').textContent = ''; }, 2300); };
const ack = (event, payload) => new Promise(resolve => socket.emit(event, payload, resolve));
function showPanel(name) {
  document.querySelectorAll('.panel').forEach(p => p.classList.add('hidden'));
  $('panel-' + name).classList.remove('hidden');
  document.querySelectorAll('.main-button').forEach(b => b.classList.toggle('active', b.dataset.panel === name));
}
document.querySelectorAll('.main-button').forEach(b => b.addEventListener('click', () => showPanel(b.dataset.panel)));
$('create-room').onclick = async () => createRoom('public');
$('create-private').onclick = async () => createRoom('private');
async function createRoom(visibility) { const result = await ack('room:create', { name: playerName(), visibility }); if (!result?.ok) return toast(result?.error || 'Falha ao criar sala'); enterLobby(result.room); }
$('join-room').onclick = async () => { const result = await ack('room:join', { code: $('room-code').value, name: playerName() }); if (!result?.ok) return toast(result?.error || 'Não foi possível entrar'); enterLobby(result.room); };
$('refresh-rooms').onclick = () => socket.emit('room:list');
$('leave-room').onclick = () => socket.emit('room:leave');
$('ready-button').onclick = async () => { const result = await ack('room:ready', !document.querySelector('#ready-button').classList.contains('is-ready')); if (result?.ok) $('ready-button').classList.toggle('is-ready', ! $('ready-button').classList.contains('is-ready')); };
$('toggle-mode').onclick = async () => { if (!currentRoom) return; const mode = currentRoom.mode === 'normal' ? 'ranked' : 'normal'; const result = await ack('room:mode', mode); if (!result?.ok) toast(result?.error || 'Sem permissão'); };
function playerName() { let n = localStorage.getItem('ipen-name'); if (!n) { n = prompt('Nome do jogador?') || 'Convidado'; localStorage.setItem('ipen-name', n.slice(0,18)); } return n; }
function enterLobby(room) { currentRoom = room; $('lobby').classList.remove('hidden'); renderRoom(room); }
function renderRoom(room) {
  currentRoom = room; $('lobby-code').textContent = room.code; $('lobby-mode').textContent = room.mode === 'ranked' ? 'RANQUEADA' : 'NORMAL';
  $('lobby-players').innerHTML = room.players.map(p => '<span class="player-chip"></span>').join('');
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
socket.on('connect', () => $('connection').textContent = '● Ligado ao servidor');
socket.on('disconnect', () => $('connection').textContent = '○ Desligado');
socket.on('rooms:list', renderRooms);
socket.on('room:update', renderRoom);
socket.on('room:left', () => { currentRoom = null; $('lobby').classList.add('hidden'); });
socket.on('match:joined', data => { selfId = data.selfId; currentRoom = null; $('menu').classList.add('hidden'); $('game').classList.remove('hidden'); startGame(data); });
socket.on('world:state', state => applyState(state));
socket.on('match:state', state => applyState(state));
socket.on('zone:update', zone => { if (scene) updateZone(zone); toast('A zona segura está a encolher!'); });
socket.on('combat:damaged', data => toast('Atingido por ' + data.from + ' · ' + data.damage + ' dano'));
socket.on('combat:result', data => toast(data.hit ? 'ACERTO: ' + data.target : 'Disparo efetuado'));
socket.on('resource:update', data => $('resources').textContent = 'MADEIRA ' + data.wood + ' · PEDRA ' + data.stone + ' · METAL ' + data.metal);
socket.on('pickup:removed', data => { const mesh = pickupMeshes.get(data.id); if (mesh) { scene?.remove(mesh); pickupMeshes.delete(data.id); } });
socket.on('build:placed', s => addStructure(s));
socket.on('match:ended', data => toast(data.winner ? 'VITÓRIA DE ' + data.winner : 'PARTIDA TERMINADA'));
socket.on('player:left', data => { const item = players.get(data.id); if (item) { scene.remove(item.group); players.delete(data.id); } });

function makeCharacter(data) {
  const group = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: data.avatar?.skin || '#c58a63', roughness: .8 });
  const cloth = new THREE.MeshStandardMaterial({ color: data.avatar?.outfit || '#283b5b', roughness: .9 });
  const dark = new THREE.MeshStandardMaterial({ color: '#171512', roughness: .8 });
  const gold = new THREE.MeshStandardMaterial({ color: '#c6a15b', metalness: .7, roughness: .25 });
  const cube = (parent, material, size, pos) => { const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material); mesh.position.set(...pos); parent.add(mesh); return mesh; };
  const root = new THREE.Group(); group.add(root);
  cube(root, cloth, [.66,.65,.34], [0,1.35,0]);
  cube(root, cloth, [.55,.32,.32], [0,.88,0]);
  const neck = new THREE.Group(); neck.position.set(0,1.72,0); root.add(neck);
  cube(neck, skin, [.43,.48,.42], [0,.21,0]);
  const arms = [];
  for (const side of [-1,1]) {
    const shoulder = new THREE.Group(); shoulder.position.set(side*.43,1.58,0); root.add(shoulder);
    cube(shoulder, cloth, [.24,.48,.25], [0,-.22,0]);
    const elbow = new THREE.Group(); elbow.position.set(0,-.43,0); shoulder.add(elbow);
    cube(elbow, skin, [.21,.42,.22], [0,-.2,0]); arms.push(shoulder);
  }
  const legs = [];
  for (const side of [-1,1]) {
    const hip = new THREE.Group(); hip.position.set(side*.17,.72,0); root.add(hip);
    cube(hip, cloth, [.27,.43,.3], [0,-.2,0]);
    const knee = new THREE.Group(); knee.position.set(0,-.4,0); hip.add(knee);
    cube(knee, dark, [.25,.42,.28], [0,-.2,.02]); legs.push(hip);
  }
  // Exactly 11 articulated cubes: head 1, torso 2, arms 4, legs 4.
  const hat = new THREE.Group(); hat.position.set(0,2.2,0); root.add(hat);
  // Cosmetics use non-cube geometry: the articulated body remains exactly 11 cubes.
  if (data.avatar?.accessory === 'hat') {
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(.28,.28,.07,24), dark);
    brim.position.y = 0; hat.add(brim);
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(.17,.19,.32,20), dark);
    crown.position.y = .19; hat.add(crown);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(.192,.192,.045,20), gold);
    band.position.y = .12; hat.add(band);
  }
  if (data.avatar?.accessory === 'bowtie') {
    const left = new THREE.Mesh(new THREE.TetrahedronGeometry(.12), gold);
    const right = new THREE.Mesh(new THREE.TetrahedronGeometry(.12), gold);
    left.position.set(-.09,1.65,-.19); right.position.set(.09,1.65,-.19);
    left.scale.set(1.1,.65,.4); right.scale.set(1.1,.65,.4);
    root.add(left,right);
  }
  group.userData = { root, arms, legs, data, animate(t, moving) { legs[0].rotation.x = moving ? Math.sin(t*9)*.55 : 0; legs[1].rotation.x = moving ? -Math.sin(t*9)*.55 : 0; arms[0].rotation.x = moving ? -Math.sin(t*9)*.35 : -.25; arms[1].rotation.x = moving ? Math.sin(t*9)*.35 : -.25; } };
  return group;
}
function startGame(data) {
  gameActive = true; scene = new THREE.Scene(); scene.background = new THREE.Color('#a9b5b8'); scene.fog = new THREE.Fog('#a9b5b8', 90, 260);
  camera = new THREE.PerspectiveCamera(settings.fov, innerWidth/innerHeight,.1,500);
  renderer = new THREE.WebGLRenderer({ canvas: $('world'), antialias: settings.quality !== 'low' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, settings.quality === 'high' ? 2 : 1.4)); renderer.setSize(innerWidth,innerHeight);
  renderer.shadowMap.enabled = settings.shadows;
  scene.add(new THREE.HemisphereLight('#e4e9ee','#534838',2));
  const sun = new THREE.DirectionalLight('#fff0d2',2.5); sun.position.set(60,100,30); sun.castShadow = settings.shadows; scene.add(sun);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400,400), new THREE.MeshStandardMaterial({color:'#65715c',roughness:1})); ground.rotation.x=-Math.PI/2; ground.receiveShadow=true; scene.add(ground);
  for (let i=0;i<100;i++) { const h=3+Math.random()*10, tree=new THREE.Mesh(new THREE.CylinderGeometry(.3,.5,h,6),new THREE.MeshStandardMaterial({color:'#4c3b2a'})); tree.position.set((Math.random()-.5)*330,h/2,(Math.random()-.5)*330); scene.add(tree); }
  const grid = new THREE.GridHelper(400,80,'#8e977e','#77816e'); grid.position.y=.02; scene.add(grid);
  const zone = new THREE.Mesh(new THREE.CylinderGeometry(150,150,.2,96,1,true),new THREE.MeshBasicMaterial({color:'#54b8ff',wireframe:true,transparent:true,opacity:.35})); zone.position.y=.2; scene.add(zone); scene.userData.zone=zone;
  clock = new THREE.Clock(); players.clear(); structures.clear(); pickupMeshes.clear();
  applyState({players:data.players,zone:data.zone,structures:[]});
  localRig = players.get(selfId)?.group || makeCharacter({id:selfId,name:'Tu',avatar});
  document.addEventListener('pointerlockchange',()=>pointerLocked=document.pointerLockElement===$('world'));
  $('world').addEventListener('click',()=>{ if (!isTouch() && !pointerLocked) $('world').requestPointerLock?.(); else fire(); });
  document.addEventListener('mousemove',e=>{ if(pointerLocked){yaw-=e.movementX*settings.sensitivity;pitch=Math.max(-.7,Math.min(.7,pitch-e.movementY*settings.sensitivity));}});
  document.addEventListener('keydown',e=>{keys.add(e.code); if(e.code==='KeyQ') build('wall'); if(e.code==='KeyE') build('ramp'); if(e.code==='KeyF'&&!e.repeat) collectNearbyPickup(); if(e.code==='Space') e.preventDefault();});
  document.addEventListener('keyup',e=>keys.delete(e.code));
  $('exit-match').onclick=()=>{ gameActive=false; document.exitPointerLock?.(); $('game').classList.add('hidden'); $('menu').classList.remove('hidden'); };
  window.addEventListener('resize',resize);
  setupMobile(); animate();
}
function isTouch(){return matchMedia('(pointer:coarse)').matches;}
function resize(){if(!renderer||!camera)return;camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);}
function applyState(state) {
  if (!scene || !state) return;
  syncPickups(state.pickups);
  for (const p of state.players || []) {
    let entry=players.get(p.id);
    if(!entry){const group=makeCharacter(p);scene.add(group);entry={group,target:p};players.set(p.id,entry);}
    entry.target=p;
    entry.group.userData.data=p;
  }
  for (const s of state.structures || []) if(!structures.has(s.id)) addStructure(s);
  const alive=(state.players||[]).filter(p=>p.alive).length;
  $('players-alive').textContent='SOBREVIVENTES: '+alive;
  const me=(state.players||[]).find(p=>p.id===selfId);
  if(me){$('health').textContent='♥ '+me.health+'　◆ '+me.shield;$('resources').textContent='MADEIRA '+me.resources?.wood+' · PEDRA '+me.resources?.stone+' · METAL '+me.resources?.metal;$('weapon-label').textContent=({cane:'BENGALA-ESPINGARDA',duel:'PISTOLA DE DUELO',umbrella:'GUARDA-CHUVA BALÍSTICO',clock:'RELÓGIO DE BOLSO',candelabra:'CANDELABRO'}[me.weapon]||'ARSENAL');}
  if(state.zone) updateZone(state.zone);
}
function updateZone(z){const zone=scene?.userData.zone;if(zone){zone.scale.set(z.radius/150,1,z.radius/150);zone.position.set(z.x,.2,z.z);}}
function addStructure(s){if(!scene||structures.has(s.id))return;const mesh=new THREE.Mesh(new THREE.BoxGeometry(s.type==='wall'?5:4, s.type==='wall'?3:0.35, s.type==='wall'?.35:5),new THREE.MeshStandardMaterial({color:'#9b7045'}));mesh.position.set(s.x,s.type==='wall'?1.5:.5,s.z);mesh.rotation.y=s.yaw;scene.add(mesh);structures.set(s.id,mesh);}
function build(type){socket.emit('build:place',{type,yaw});}
function fire(){socket.emit('combat:fire',{yaw});}
function syncPickups(items){if(!scene||!Array.isArray(items))return;const live=new Set(items.map(item=>item.id));for(const [id,mesh] of pickupMeshes){if(!live.has(id)){scene.remove(mesh);pickupMeshes.delete(id);}}for(const item of items){if(pickupMeshes.has(item.id))continue;const color={wood:'#b78345',stone:'#9ca3af',metal:'#d6b85c'}[item.resource]||'#ffffff';const mesh=new THREE.Mesh(new THREE.OctahedronGeometry(.55,0),new THREE.MeshStandardMaterial({color,roughness:.45,metalness:item.resource==='metal' ? 0.65 : 0.05,emissive:color,emissiveIntensity:.12}));mesh.position.set(item.x,.65,item.z);mesh.userData.pickupId=item.id;scene.add(mesh);pickupMeshes.set(item.id,mesh);}}
function collectNearbyPickup(){const now=Date.now();if(now-lastCollect<250)return;const me=players.get(selfId)?.target;if(!me)return;let nearest=null,best=3.2;for(const [id,mesh] of pickupMeshes){const d=Math.hypot(me.x-mesh.position.x,me.z-mesh.position.z);if(d<best){best=d;nearest=id;}}if(!nearest){toast('Não há recursos por perto');return;}lastCollect=now;ack('pickup:collect',{id:nearest}).then(result=>{if(!result?.ok)toast(result?.error||'Não foi possível recolher');});}
function animate(){
  if(!gameActive)return;requestAnimationFrame(animate);const dt=Math.min(clock.getDelta(),.05),t=clock.elapsedTime;
  const forward=(keys.has('KeyW')?1:0)-(keys.has('KeyS')?1:0),strafe=(keys.has('KeyD')?1:0)-(keys.has('KeyA')?1:0);
  const moving=forward!==0||strafe!==0;
  if(Date.now()-lastInput>45){socket.emit('player:input',{forward,strafe,sprint:keys.has('ShiftLeft'),jump:keys.has('Space'),yaw});lastInput=Date.now();}
  for(const [id,entry] of players){const p=entry.target;const g=entry.group;g.position.lerp(new THREE.Vector3(p.x,p.y,p.z),.35);g.rotation.y=p.yaw;g.userData.animate(t,id===selfId?moving:Math.abs(p.x-(g.position.x||0))>.02);}
  const me=players.get(selfId)?.group;
  if(me){const offset=new THREE.Vector3(Math.sin(yaw)*5,3.2,Math.cos(yaw)*5);camera.position.lerp(me.position.clone().add(offset),.15);camera.lookAt(me.position.x,me.position.y+1.3,me.position.z);}
  renderer.render(scene,camera);
}
function setupMobile(){
  let active=false,origin={x:0,y:0};const zone=$('stick-zone'),stick=$('stick');
  zone.addEventListener('pointerdown',e=>{active=true;origin={x:e.clientX,y:e.clientY};zone.setPointerCapture(e.pointerId);});
  zone.addEventListener('pointermove',e=>{if(!active)return;const dx=Math.max(-38,Math.min(38,e.clientX-origin.x)),dy=Math.max(-38,Math.min(38,e.clientY-origin.y));stick.style.transform='translate('+dx+'px,'+dy+'px)';keys.delete('KeyW');keys.delete('KeyS');keys.delete('KeyA');keys.delete('KeyD');if(dy<-10)keys.add('KeyW');if(dy>10)keys.add('KeyS');if(dx<-10)keys.add('KeyA');if(dx>10)keys.add('KeyD');});
  const stop=()=>{active=false;stick.style.transform='';['KeyW','KeyS','KeyA','KeyD'].forEach(k=>keys.delete(k));};zone.addEventListener('pointerup',stop);zone.addEventListener('pointercancel',stop);
  document.querySelectorAll('[data-action]').forEach(b=>b.addEventListener('pointerdown',e=>{e.preventDefault();const a=b.dataset.action;if(a==='fire')fire();if(a==='jump')keys.add('Space');if(a==='wall')build('wall');if(a==='ramp')build('ramp');if(a==='collect')collectNearbyPickup();}));
  document.querySelector('[data-action=jump]').addEventListener('pointerup',()=>keys.delete('Space'));
}
let previewScene, previewCamera, previewRenderer, previewCharacter, previewFrame = false;
function initAvatarPreview() {
  const host = $('avatar-preview');
  previewRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  previewRenderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  previewRenderer.setSize(host.clientWidth || 320, host.clientHeight || 260);
  host.replaceChildren(previewRenderer.domElement);
  previewScene = new THREE.Scene();
  previewCamera = new THREE.PerspectiveCamera(35, (host.clientWidth || 320) / (host.clientHeight || 260), .1, 30);
  previewCamera.position.set(3.2, 2.4, 5.2); previewCamera.lookAt(0, 1.1, 0);
  previewScene.add(new THREE.HemisphereLight('#fff0d9','#3a3028',2));
  const key = new THREE.DirectionalLight('#fff0d9',2.4); key.position.set(3,5,4); previewScene.add(key);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1.5,48),new THREE.MeshStandardMaterial({color:'#4b3b29',roughness:1})); floor.rotation.x=-Math.PI/2; floor.position.y=-.04; previewScene.add(floor);
  rebuildAvatarPreview();
  const render = () => { if (!previewRenderer) return; if (previewCharacter) previewCharacter.rotation.y += .006; previewRenderer.render(previewScene,previewCamera); requestAnimationFrame(render); };
  if (!previewFrame) { previewFrame = true; render(); }
}
function rebuildAvatarPreview() {
  if (!previewScene) return;
  if (previewCharacter) previewScene.remove(previewCharacter);
  previewCharacter = makeCharacter({ id:'preview', name:'Preview', avatar });
  previewScene.add(previewCharacter);
}
function updateAvatar() {
  avatar={skin:$('skin-color').value,outfit:$('outfit-color').value,accessory:$('accessory').value};
  rebuildAvatarPreview();
  socket.emit('player:avatar',avatar);
}
$('skin-color').oninput=updateAvatar;$('outfit-color').oninput=updateAvatar;$('accessory').onchange=updateAvatar;$('save-avatar').onclick=()=>{updateAvatar();toast('Avatar aplicado');};
$('sensitivity').oninput=e=>settings.sensitivity=Number(e.target.value)/10000;
$('fov').oninput=e=>{settings.fov=Number(e.target.value);if(camera){camera.fov=settings.fov;camera.updateProjectionMatrix();}};
$('quality').onchange=e=>settings.quality=e.target.value;$('shadows').onchange=e=>settings.shadows=e.target.checked;
$('weapon-label').textContent='BENGALA-ESPINGARDA';
document.addEventListener('keydown',e=>{if(e.code==='Digit1')socket.emit('player:weapon','cane');if(e.code==='Digit2')socket.emit('player:weapon','duel');if(e.code==='Digit3')socket.emit('player:weapon','umbrella');if(e.code==='Digit4')socket.emit('player:weapon','clock');if(e.code==='Digit5')socket.emit('player:weapon','candelabra');});

initAvatarPreview();
