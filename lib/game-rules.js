'use strict';

const MAX_PLAYERS = 20;
const WORLD_LIMIT = 1550;
const ISLAND_RADIUS = 1500;
const BUILD_COST = Object.freeze({ wall: 10, ramp: 10 });

function wrapAngle(value) {
  let angle = value;
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle < -Math.PI) angle += Math.PI * 2;
  return angle;
}

function makePlayerState(source, index, slots = MAX_PLAYERS) {
  const angle = (index / Math.max(1, slots)) * Math.PI * 2;
  return {
    id: source.id,
    name: source.name || 'Convidado',
    socketId: source.socketId,
    x: Math.cos(angle) * 35,
    y: 0,
    z: Math.sin(angle) * 35,
    yaw: wrapAngle(angle + Math.PI),
    vx: 0,
    vy: 0,
    vz: 0,
    health: 100,
    shield: 50,
    kills: 0,
    rankedPoints: 0,
    sprint: false,
    ready: false,
    alive: true,
    avatar: source.avatar || { skin: '#c58a63', outfit: '#283b5b', accessory: 'none' },
    ammo: { cane: 24, duel: 48, umbrella: 8, clock: 3, candelabra: 80 },
    weapon: 'cane',
    lastShot: 0,
    lastInput: 0,
    lastBuildAt: 0,
    lastPickupAt: 0,
    resources: { wood: 100, stone: 50, metal: 0 },
    nextStormDamageAt: 0
  };
}

function normaliseInput(input, currentYaw = 0) {
  const numberOrZero = value => Number.isFinite(value) ? value : 0;
  const forward = Math.max(-1, Math.min(1, numberOrZero(input.forward)));
  const strafe = Math.max(-1, Math.min(1, numberOrZero(input.strafe)));
  const yaw = Number.isFinite(input.yaw) ? wrapAngle(input.yaw) : wrapAngle(currentYaw);
  return { forward, strafe, yaw, sprint: input.sprint === true, jump: input.jump === true };
}

function movementVelocity(input, speed) {
  const length = Math.hypot(input.forward, input.strafe) || 1;
  const forward = input.forward / length;
  const strafe = input.strafe / length;
  const yaw = input.yaw;
  // The avatar's front is local -Z; forward must move away from the trailing camera.
  return {
    vx: (-Math.sin(yaw) * forward + Math.cos(yaw) * strafe) * speed,
    vz: (-Math.cos(yaw) * forward - Math.sin(yaw) * strafe) * speed
  };
}

function shotDirection(yaw) {
  return { dx: -Math.sin(yaw), dz: -Math.cos(yaw) };
}

function shotMuzzlePosition(x, y, z, yaw, forwardOffset = 1.05, sideOffset = 0.42) {
  const { dx, dz } = shotDirection(yaw);
  return {
    x: x + dx * forwardOffset + Math.cos(yaw) * sideOffset,
    y: y + 1.55,
    z: z + dz * forwardOffset - Math.sin(yaw) * sideOffset
  };
}

function isTargetInShotArc(playerX, playerZ, targetX, targetZ, yaw, range, spread, targetRadius = 0.2) {
  const { dx, dz } = shotDirection(yaw);
  const tx = targetX - playerX;
  const tz = targetZ - playerZ;
  const along = tx * dx + tz * dz;
  if (along <= 0 || along > range) return false;
  const across = Math.abs(tx * dz - tz * dx);
  return across <= Math.max(targetRadius, along * Math.tan(spread));
}

function buildingWallRects(building) {
  const width = Number(building.width), depth = Number(building.depth);
  const x = Number(building.x), z = Number(building.z);
  if (![width, depth, x, z].every(Number.isFinite) || width <= 0 || depth <= 0) return [];
  const thickness = Number.isFinite(building.wallThickness) ? building.wallThickness : 0.75;
  const doorWidth = Math.min(width - 2, Math.max(2.4, Number(building.doorWidth) || 3.4));
  const halfW = width / 2, halfD = depth / 2, halfT = thickness / 2;
  const frontSegment = (width - doorWidth) / 2;
  const rect = (cx, cz, hx, hz) => ({ minX: cx - hx, maxX: cx + hx, minZ: cz - hz, maxZ: cz + hz });
  const walls = [
    rect(x - halfW, z, halfT, halfD + halfT),
    rect(x + halfW, z, halfT, halfD + halfT),
    rect(x, z + halfD, halfW + halfT, halfT),
    rect(x - (doorWidth / 2 + frontSegment / 2), z - halfD, frontSegment / 2, halfT),
    rect(x + (doorWidth / 2 + frontSegment / 2), z - halfD, frontSegment / 2, halfT)
  ];
  if (building.doorOpen === false) walls.push(rect(x, z - halfD, doorWidth / 2, halfT));
  return walls;
}

function resolveBuildingCollision(x, z, buildings = [], radius = 0.7) {
  let px = x, pz = z, collided = false;
  const rects = buildings.flatMap(buildingWallRects);
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (const rect of rects) {
      const cx = Math.max(rect.minX, Math.min(rect.maxX, px));
      const cz = Math.max(rect.minZ, Math.min(rect.maxZ, pz));
      const dx = px - cx, dz = pz - cz;
      const distance = Math.hypot(dx, dz);
      if (distance >= radius) continue;
      collided = true; changed = true;
      if (distance > 1e-7) {
        const push = radius - distance + 1e-4;
        px += dx / distance * push;
        pz += dz / distance * push;
      } else {
        const exits = [
          { distance: px - (rect.minX - radius - 1e-4), axis: 'x', value: rect.minX - radius - 1e-4 },
          { distance: (rect.maxX + radius + 1e-4) - px, axis: 'x', value: rect.maxX + radius + 1e-4 },
          { distance: pz - (rect.minZ - radius - 1e-4), axis: 'z', value: rect.minZ - radius - 1e-4 },
          { distance: (rect.maxZ + radius + 1e-4) - pz, axis: 'z', value: rect.maxZ + radius + 1e-4 }
        ].sort((a, b) => a.distance - b.distance);
        if (exits[0].axis === 'x') px = exits[0].value;
        else pz = exits[0].value;
      }
    }
    if (!changed) break;
  }
  return { x: px, z: pz, collided };
}

function clampToIsland(x, z, radius = ISLAND_RADIUS - 18) {
  const distance = Math.hypot(x, z);
  if (distance <= radius || distance === 0) return { x, z };
  const scale = radius / distance;
  return { x: x * scale, z: z * scale };
}

function buildPlacementPosition(player, yaw, distance = 3.2) {
  const { dx, dz } = shotDirection(yaw);
  return { x: player.x + dx * distance, z: player.z + dz * distance };
}

function canSelectInventorySlot(inventory, slot) {
  return Array.isArray(inventory) && inventory.length === 4 &&
    Number.isInteger(slot) && slot >= 0 && slot < 4 &&
    typeof inventory[slot] === 'string' && inventory[slot].length > 0;
}

function canCollectPickup(player, pickup, radius = 3) {
  if (!player || !pickup || !['wood', 'stone', 'metal'].includes(pickup.resource)) return false;
  if (!Number.isFinite(pickup.x) || !Number.isFinite(pickup.z)) return false;
  if (!Number.isInteger(pickup.amount) || pickup.amount <= 0) return false;
  return Math.hypot(player.x - pickup.x, player.z - pickup.z) <= radius;
}

function canPlaceStructure(player, type, yaw, worldLimit = WORLD_LIMIT, buildings = [], structures = []) {
  if (!player || !Object.hasOwn(BUILD_COST, type) || !Number.isFinite(yaw)) return false;
  if (!player.resources || player.resources.wood < BUILD_COST[type]) return false;
  const position = buildPlacementPosition(player, yaw);
  if (Math.abs(position.x) > worldLimit || Math.abs(position.z) > worldLimit || Math.hypot(position.x, position.z) > ISLAND_RADIUS - 24) return false;
  if (buildings.some(h => Math.abs(position.x - h.x) < h.width / 2 + 2.4 && Math.abs(position.z - h.z) < h.depth / 2 + 2.4)) return false;
  if (structures.some(s => Math.hypot(position.x - s.x, position.z - s.z) < 4.2)) return false;
  return true;
}

module.exports = {
  MAX_PLAYERS,
  WORLD_LIMIT,
  ISLAND_RADIUS,
  BUILD_COST,
  makePlayerState,
  normaliseInput,
  movementVelocity,
  shotDirection,
  shotMuzzlePosition,
  isTargetInShotArc,
  buildingWallRects,
  resolveBuildingCollision,
  clampToIsland,
  buildPlacementPosition,
  canSelectInventorySlot,
  canCollectPickup,
  canPlaceStructure
};
