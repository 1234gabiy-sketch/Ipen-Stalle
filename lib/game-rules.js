'use strict';

const MAX_PLAYERS = 20;
const WORLD_LIMIT = 480;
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

function canPlaceStructure(player, type, yaw, worldLimit = WORLD_LIMIT) {
  if (!player || !Object.hasOwn(BUILD_COST, type) || !Number.isFinite(yaw)) return false;
  if (!player.resources || player.resources.wood < BUILD_COST[type]) return false;
  const x = player.x + Math.sin(yaw) * 3;
  const z = player.z + Math.cos(yaw) * 3;
  return Math.abs(x) <= worldLimit && Math.abs(z) <= worldLimit;
}

module.exports = {
  MAX_PLAYERS,
  WORLD_LIMIT,
  BUILD_COST,
  makePlayerState,
  normaliseInput,
  movementVelocity,
  shotDirection,
  canSelectInventorySlot,
  canCollectPickup,
  canPlaceStructure
};
