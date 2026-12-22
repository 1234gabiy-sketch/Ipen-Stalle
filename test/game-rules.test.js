'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MAX_PLAYERS,
  ISLAND_RADIUS,
  makePlayerState,
  normaliseInput,
  movementVelocity,
  shotDirection,
  shotMuzzlePosition,
  isTargetInShotArc,
  resolveBuildingCollision,
  clampToIsland,
  buildPlacementPosition,
  canSelectInventorySlot,
  canCollectPickup,
  canPlaceStructure
} = require('../lib/game-rules');

test('match slots are capped at twenty human players', () => {
  assert.equal(MAX_PLAYERS, 20);
});

test('all matchmaking paths receive a complete movement state', () => {
  const player = makePlayerState({ id: 'p1', socketId: 's1', name: 'Tester' }, 4);
  assert.equal(player.y, 0);
  assert.equal(player.vy, 0);
  assert.equal(player.vx, 0);
  assert.equal(player.vz, 0);
  assert.equal(player.alive, true);
  assert.deepEqual(player.resources, { wood: 100, stone: 50, metal: 0 });
});

test('movement input is bounded and non-finite fields are rejected safely', () => {
  const input = normaliseInput({ forward: 20, strafe: -20, yaw: NaN, sprint: 1, jump: true }, 0.75);
  assert.equal(input.forward, 1);
  assert.equal(input.strafe, -1);
  assert.equal(input.yaw, 0.75);
  assert.equal(input.sprint, false);
  assert.equal(input.jump, true);
});

test('pickup collection requires a valid resource and server-side proximity', () => {
  const player = { x: 0, z: 0 };
  assert.equal(canCollectPickup(player, { resource: 'wood', amount: 20, x: 2, z: 1 }), true);
  assert.equal(canCollectPickup(player, { resource: 'wood', amount: 20, x: 4, z: 0 }), false);
  assert.equal(canCollectPickup(player, { resource: 'gold', amount: 20, x: 0, z: 0 }), false);
  assert.equal(canCollectPickup(player, { resource: 'stone', amount: -1, x: 0, z: 0 }), false);
});

test('construction validates material, geometry and arena bounds', () => {
  const player = { x: 0, z: 0, resources: { wood: 10 } };
  assert.equal(canPlaceStructure(player, 'wall', 0), true);
  assert.equal(canPlaceStructure(player, 'ramp', Infinity), false);
  assert.equal(canPlaceStructure({ ...player, resources: { wood: 9 } }, 'wall', 0), false);
  assert.equal(canPlaceStructure({ ...player, x: -1549, resources: { wood: 10 } }, 'wall', Math.PI / 2), false);
  assert.equal(canPlaceStructure(player, 'unknown', 0), false);
});

test('forward movement follows the avatar front at every camera heading', () => {
  const north = movementVelocity({ forward: 1, strafe: 0, yaw: 0 }, 5.2);
  assert.ok(Math.abs(north.vx) < 1e-10);
  assert.ok(Math.abs(north.vz + 5.2) < 1e-10);

  const east = movementVelocity({ forward: 1, strafe: 0, yaw: Math.PI / 2 }, 5.2);
  assert.ok(Math.abs(east.vx + 5.2) < 1e-10);
  assert.ok(Math.abs(east.vz) < 1e-10);
});

test('strafe-right remains camera-relative after reversing forward', () => {
  const right = movementVelocity({ forward: 0, strafe: 1, yaw: 0 }, 5.2);
  assert.ok(Math.abs(right.vx - 5.2) < 1e-10);
  assert.ok(Math.abs(right.vz) < 1e-10);
});

test('shots leave the front of the avatar, not from behind', () => {
  const facingNorth = shotDirection(0);
  assert.ok(Math.abs(facingNorth.dx) < 1e-10);
  assert.ok(Math.abs(facingNorth.dz + 1) < 1e-10);
  const facingWest = shotDirection(Math.PI / 2);
  assert.ok(Math.abs(facingWest.dx + 1) < 1e-10);
  assert.ok(Math.abs(facingWest.dz) < 1e-10);
});

test('inventory selection is constrained to four occupied weapon slots', () => {
  const inventory = ['fists', 'duel', null, 'cane'];
  assert.equal(inventory.length, 4);
  assert.equal(canSelectInventorySlot(inventory, 0), true);
  assert.equal(canSelectInventorySlot(inventory, 1), true);
  assert.equal(canSelectInventorySlot(inventory, 2), false);
  assert.equal(canSelectInventorySlot(inventory, 4), false);
  assert.equal(canSelectInventorySlot(['fists'], 0), false);
});

test('shot arc uses the avatar front and rejects targets behind it', () => {
  assert.equal(isTargetInShotArc(0, 0, 0, -10, 0, 30, 0.1), true);
  assert.equal(isTargetInShotArc(0, 0, 0, 10, 0, 30, 0.1), false);
  assert.equal(isTargetInShotArc(0, 0, -10, 0, Math.PI / 2, 30, 0.1), true);
  assert.equal(isTargetInShotArc(0, 0, 10, 0, Math.PI / 2, 30, 0.1), false);
});

test('players collide with house walls but can enter through the doorway', () => {
  const house = { x: 0, z: 0, width: 20, depth: 16, doorWidth: 3.4, wallThickness: 0.75 };
  const doorway = resolveBuildingCollision(0, -8.1, [house], 0.7);
  assert.equal(doorway.collided, false);
  assert.equal(doorway.x, 0);
  assert.equal(doorway.z, -8.1);

  const wall = resolveBuildingCollision(-6, -8.1, [house], 0.7);
  assert.equal(wall.collided, true);
  assert.ok(Math.hypot(wall.x + 6, wall.z + 8.1) > 0.1);

  const side = resolveBuildingCollision(-10, 0, [house], 0.7);
  assert.equal(side.collided, true);
  assert.ok(side.x < -10);
});

test('house interiors remain walkable for players and loot', () => {
  const house = { x: 0, z: 0, width: 20, depth: 16, doorWidth: 3.4, wallThickness: 0.75 };
  const inside = resolveBuildingCollision(4, 3, [house], 0.7);
  assert.equal(inside.collided, false);
});

test('new construction is placed in front of the player', () => {
  const position = buildPlacementPosition({ x: 0, z: 0 }, 0);
  assert.equal(position.x, 0);
  assert.ok(position.z < 0);
});

test('shot muzzle starts beside the body and ahead of the avatar', () => {
  const muzzle = shotMuzzlePosition(0, 0, 0, 0);
  assert.ok(muzzle.x > 0.3);
  assert.ok(muzzle.z < -1);
  assert.ok(muzzle.y > 1.4);
  const turned = shotMuzzlePosition(0, 0, 0, Math.PI / 2);
  assert.ok(turned.x < -1);
  assert.ok(turned.z < -0.3);
});

test('expanded arena keeps players inside the circular island', () => {
  assert.equal(ISLAND_RADIUS, 1500);
  assert.deepEqual(clampToIsland(0, 0), { x: 0, z: 0 });
  const edge = clampToIsland(2000, 0);
  assert.ok(Math.hypot(edge.x, edge.z) <= ISLAND_RADIUS - 18 + 1e-8);
  const diagonal = clampToIsland(1200, 1200);
  assert.ok(Math.hypot(diagonal.x, diagonal.z) <= ISLAND_RADIUS - 18 + 1e-8);
});

test('closed house doors block entry until the server opens them', () => {
  const closed = { x: 0, z: 0, width: 20, depth: 16, doorWidth: 3.4, wallThickness: .75, doorOpen: false };
  const blocked = resolveBuildingCollision(0, -8.1, [closed], .7);
  assert.equal(blocked.collided, true);
  const opened = resolveBuildingCollision(0, -8.1, [{ ...closed, doorOpen: true }], .7);
  assert.equal(opened.collided, false);
});
