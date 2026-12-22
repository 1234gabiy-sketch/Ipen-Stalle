'use strict';

const LEADERBOARD_LIMIT = 150;
const RANKS = Object.freeze([
  { name: 'Bronze', min: 0 },
  { name: 'Prata', min: 250 },
  { name: 'Ouro', min: 650 },
  { name: 'Platina', min: 1300 },
  { name: 'Diamante', min: 2200 },
  { name: 'Elite', min: 3600 }
]);

function playerKey(name) {
  const clean = String(name || 'Convidado').trim().replace(/[<>]/g, '').slice(0, 18) || 'Convidado';
  return 'player:' + clean.toLocaleLowerCase('pt-PT');
}

function getOrCreate(entries, key, name, kind = 'player') {
  let entry = entries.get(key);
  if (!entry) {
    entry = { key, name, kind, kills: 0, rankedPoints: 0, wins: 0, matchesPlayed: 0, lastSeen: 0 };
    entries.set(key, entry);
  }
  return entry;
}

function recordPlayerKill(entries, name, mode = 'normal', now = Date.now()) {
  const entry = getOrCreate(entries, playerKey(name), String(name || 'Convidado').trim().slice(0, 18) || 'Convidado');
  entry.kills += 1;
  if (mode === 'ranked') entry.rankedPoints += 25;
  entry.lastSeen = now;
  return entry;
}

function recordBarrierKill(entries, now = Date.now()) {
  const entry = getOrCreate(entries, 'system:barrier', 'A Barreira', 'barrier');
  entry.kills += 1;
  entry.lastSeen = now;
  return entry;
}

function recordMatchPlayed(entries, name, mode = 'normal', won = false, now = Date.now()) {
  const entry = getOrCreate(entries, playerKey(name), String(name || 'Convidado').trim().slice(0, 18) || 'Convidado');
  entry.matchesPlayed += 1;
  if (won) {
    entry.wins += 1;
    if (mode === 'ranked') entry.rankedPoints += 100;
  }
  entry.lastSeen = now;
  return entry;
}

function rankForPoints(points = 0) {
  let rank = RANKS[0].name;
  for (const tier of RANKS) if (points >= tier.min) rank = tier.name;
  return rank;
}

function leaderboardRows(entries, limit = LEADERBOARD_LIMIT) {
  const safeLimit = Math.max(0, Math.min(LEADERBOARD_LIMIT, Number.isInteger(limit) ? limit : LEADERBOARD_LIMIT));
  return [...entries.values()]
    .sort((a, b) => b.kills - a.kills || b.rankedPoints - a.rankedPoints || a.name.localeCompare(b.name, 'pt-PT'))
    .slice(0, safeLimit)
    .map((entry, index) => ({
      position: index + 1,
      name: entry.name,
      kind: entry.kind,
      kills: entry.kills,
      rankedPoints: entry.rankedPoints,
      rank: rankForPoints(entry.rankedPoints),
      wins: entry.wins,
      matchesPlayed: entry.matchesPlayed
    }));
}

module.exports = {
  LEADERBOARD_LIMIT,
  playerKey,
  recordPlayerKill,
  recordBarrierKill,
  recordMatchPlayed,
  rankForPoints,
  leaderboardRows
};
