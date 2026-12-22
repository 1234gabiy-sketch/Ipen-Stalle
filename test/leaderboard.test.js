'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  recordPlayerKill,
  recordBarrierKill,
  recordMatchPlayed,
  rankForPoints,
  leaderboardRows
} = require('../lib/leaderboard');

test('ranked kills award points while normal kills only increase total kills', () => {
  const entries = new Map();
  recordPlayerKill(entries, 'Duque', 'normal', 100);
  recordPlayerKill(entries, 'Duque', 'ranked', 200);
  assert.equal(entries.get('player:duque').kills, 2);
  assert.equal(entries.get('player:duque').rankedPoints, 25);
});

test('the storm barrier is counted as a killer in the global kills board', () => {
  const entries = new Map();
  recordBarrierKill(entries, 100);
  const [row] = leaderboardRows(entries);
  assert.equal(row.name, 'A Barreira');
  assert.equal(row.kind, 'barrier');
  assert.equal(row.kills, 1);
});

test('rank points advance tiers and ranked wins add progression', () => {
  const entries = new Map();
  recordMatchPlayed(entries, 'Duque', 'ranked', true, 100);
  const row = entries.get('player:duque');
  assert.equal(row.wins, 1);
  assert.equal(row.rankedPoints, 100);
  assert.equal(rankForPoints(700), 'Ouro');
});

test('kills ranking displays no more than the top 150 players', () => {
  const entries = new Map();
  for (let i = 0; i < 160; i++) {
    for (let k = 0; k < i; k++) recordPlayerKill(entries, 'Jogador ' + i);
  }
  const rows = leaderboardRows(entries);
  assert.equal(rows.length, 150);
  assert.equal(rows[0].name, 'Jogador 159');
  assert.equal(rows[149].name, 'Jogador 10');
});
