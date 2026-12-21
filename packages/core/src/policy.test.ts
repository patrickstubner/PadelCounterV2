import { describe, expect, it } from '@rstest/core';
import { createMatch, matchReducer } from './reducer';
import {
  lastScoreChangeAt,
  HISTORY_RETAIN_MS,
  HOST_ACTOR,
  JOINS_PER_DEVICE,
  JOINS_PER_NETWORK,
  JOIN_WINDOW_MS,
  MATCHES_PER_DAY,
  MATCHES_PER_NETWORK_PER_DAY,
  MAX_PLAYER_ACTOR,
  QUOTA_RETAIN_MS,
  RECONNECT_WINDOW_MS,
  ROOM_CLOSE_MS,
  actorId,
  otherPhones,
  canReopen,
  isDeviceId,
  CARRY_LIMIT,
  carryDeviceIds,
  carryTokenHashes,
  credentialAllowsEvent,
  historyExpired,
  isOpenMatch,
  joinWindow,
  offerReconnect,
  planNewMatch,
  roomAcceptsScore,
  whoLabel,
} from './policy';

const NOW = 1_700_000_000_000;
const JOINED = 'a'.repeat(64);
const OUTSIDER = 'b'.repeat(64);

describe('device ids', () => {
  it('accepts 128 bits and rejects the old 32-bit form', () => {
    expect(isDeviceId(`d${'a'.repeat(32)}`)).toBe(true);
    expect(isDeviceId(`d${'a'.repeat(8)}`)).toBe(false);
    expect(isDeviceId('d00000000')).toBe(false);
    expect(actorId(`d${'b'.repeat(32)}`)).toBe(`d${'b'.repeat(32)}`);
    expect(actorId(`d${'b'.repeat(8)}`)).toBeUndefined();
  });
});

describe('reconnect offer', () => {
  const invites = [
    { tokenHash: JOINED, host: false, deviceId: 'd11111111000000000000000000000000' },
    { tokenHash: OUTSIDER, host: false, deviceId: 'd22222222000000000000000000000000' },
    { tokenHash: 'c'.repeat(64), host: true, deviceId: 'd33333333000000000000000000000000' },
  ];

  it('carries nobody when the member does not confirm', () => {
    expect(carryTokenHashes({ confirm: false, memberInitiated: true, joinedHashes: [JOINED], invites })).toEqual([]);
  });

  it('carries every joined device that shared one code, including the old host phone', () => {
    const shared = 'd'.repeat(64);
    const carried = carryTokenHashes({
      confirm: true,
      memberInitiated: true,
      joinedHashes: [shared, 'c'.repeat(64)],
      invites: [
        { tokenHash: shared, host: false, deviceId: 'd11111111000000000000000000000000' },
        { tokenHash: shared, host: false, deviceId: 'd22222222000000000000000000000000' },
        { tokenHash: shared, host: false, deviceId: null },
        { tokenHash: 'c'.repeat(64), host: true, deviceId: 'd33333333000000000000000000000000' },
      ],
    });
    expect(carried.map((row) => row.deviceId)).toEqual(['d11111111000000000000000000000000', 'd22222222000000000000000000000000', 'd33333333000000000000000000000000']);
  });

  it('does not carry an outsider or a request that did not come from a member', () => {
    const carried = carryTokenHashes({
      confirm: true,
      memberInitiated: true,
      joinedHashes: [JOINED],
      invites,
    });
    expect(carried.map((row) => row.tokenHash)).toEqual([JOINED]);
    expect(carryTokenHashes({ confirm: true, memberInitiated: false, joinedHashes: [JOINED], invites })).toEqual([]);
  });

  it('moves connected phones first, skips the starter, and stops at three others', () => {
    const members = [
      { deviceId: 'd00000001000000000000000000000000', connected: false },
      { deviceId: 'd00000002000000000000000000000000', connected: true },
      { deviceId: 'd00000003000000000000000000000000', connected: true },
      { deviceId: 'd00000004000000000000000000000000', connected: false },
      { deviceId: 'not-a-device', connected: true },
      { deviceId: 'd00000002000000000000000000000000', connected: true },
    ];
    expect(carryDeviceIds({
      confirm: true,
      memberInitiated: true,
      members,
      excludeDeviceId: 'd00000003000000000000000000000000',
    })).toEqual(['d00000002000000000000000000000000', 'd00000001000000000000000000000000', 'd00000004000000000000000000000000']);
    expect(CARRY_LIMIT).toBe(3);
    expect(carryDeviceIds({ confirm: false, memberInitiated: true, members })).toEqual([]);
    expect(carryDeviceIds({ confirm: true, memberInitiated: false, members })).toEqual([]);
  });

  it('is not offered more than an hour after the last change', () => {
    expect(offerReconnect(1_000, 1_000 + RECONNECT_WINDOW_MS)).toBe(true);
    expect(offerReconnect(1_000, 1_000 + RECONNECT_WINDOW_MS + 1)).toBe(false);
  });

  it('rejects an expired or revoked token on an event', () => {
    expect(credentialAllowsEvent({ role: 'player', expiresAt: 2_000, revokedAt: null, now: 2_000 })).toBe('expired');
    expect(credentialAllowsEvent({ role: 'player', expiresAt: 5_000, revokedAt: 1, now: 2_000 })).toBe('revoked');
    expect(credentialAllowsEvent({ role: 'player', expiresAt: 5_000, revokedAt: null, now: 2_000 })).toBeNull();
  });
});

describe('new match while one is open', () => {
  it('asks the host to finish, with the reconnect toggle only inside the hour', () => {
    const recent = planNewMatch({ host: true, open: true, lastEventAt: NOW, now: NOW + 60_000, coPlayers: 2 });
    expect(recent).toEqual({ kind: 'finish', showReconnect: false, reconnectSelected: false, askCarry: true, carrySelected: true });
    const alone = planNewMatch({ host: true, open: true, lastEventAt: NOW, now: NOW + 60_000, coPlayers: 0 });
    expect(alone.reconnectSelected).toBe(false);
    expect(alone.showReconnect).toBe(true);
    expect(alone.askCarry).toBe(false);
    const stale = planNewMatch({
      host: true,
      open: true,
      lastEventAt: NOW,
      now: NOW + RECONNECT_WINDOW_MS + 1,
      coPlayers: 2,
    });
    expect(stale).toEqual({ kind: 'finish', showReconnect: false, reconnectSelected: false, askCarry: true, carrySelected: false });
  });

  it('ticks the carry boxes from the last score change, not the last event or the match start', () => {
    const scored = NOW;
    const renamedLater = NOW + RECONNECT_WINDOW_MS;
    const now = NOW + RECONNECT_WINDOW_MS + 1;
    const stale = planNewMatch({ host: true, open: true, lastEventAt: renamedLater, lastScoreAt: scored, now, coPlayers: 1 });
    expect(stale.carrySelected).toBe(false);
    expect(stale.askCarry).toBe(true);
    const fresh = planNewMatch({ host: true, open: true, lastEventAt: NOW, lastScoreAt: now - 10 * 60_000, now, coPlayers: 1 });
    expect(fresh.carrySelected).toBe(true);
    const edge = planNewMatch({ host: true, open: true, lastEventAt: NOW, lastScoreAt: NOW, now: NOW + RECONNECT_WINDOW_MS, coPlayers: 0 });
    expect(edge.carrySelected).toBe(true);
    const noScore = planNewMatch({ host: true, open: true, lastEventAt: NOW, lastScoreAt: null, now: NOW + 5_000, coPlayers: 0 });
    expect(noScore.carrySelected).toBe(true);
    expect(planNewMatch({ host: true, open: false, lastEventAt: NOW, lastScoreAt: NOW, now: now + RECONNECT_WINDOW_MS, coPlayers: 0 }).carrySelected).toBe(false);
  });

  it('finds the last plus or minus of the current match only', () => {
    expect(lastScoreChangeAt([])).toBeNull();
    expect(lastScoreChangeAt([
      { type: 'game/increment', at: 10 },
      { type: 'game/decrement', at: 30 },
      { type: 'team/rename', at: 50 },
      { type: 'set/select', at: 60 },
      { type: 'serve/set', at: 70 },
    ])).toBe(30);
    expect(lastScoreChangeAt([
      { type: 'game/increment', at: 10 },
      { type: 'match/new', at: 20 },
      { type: 'team/rename', at: 25 },
    ])).toBeNull();
    expect(lastScoreChangeAt([
      { type: 'game/increment', at: 10 },
      { type: 'match/new', at: 20 },
      { type: 'game/increment', at: 40 },
    ])).toBe(40);
  });

  it('lets a non-host leave without ending the shared match or moving the other phones', () => {
    expect(planNewMatch({ host: false, open: true, lastEventAt: NOW, now: NOW, coPlayers: 3 })).toEqual({
      kind: 'leave',
      showReconnect: false,
      reconnectSelected: false,
      askCarry: false,
      carrySelected: true,
    });
    expect(planNewMatch({ host: false, open: true, lastEventAt: NOW, now: NOW, coPlayers: 0 }).askCarry).toBe(false);
  });

  it('does not treat a blank court as an open match', () => {
    const blank = createMatch(NOW);
    expect(isOpenMatch(blank)).toBe(false);
    expect(otherPhones({ phones: [{ self: true }, { self: false }], onlinePlayers: 1 })).toBe(1);
    expect(otherPhones({ phones: [], onlinePlayers: 1 })).toBe(0);
    expect(otherPhones({ phones: [], onlinePlayers: 3 })).toBe(2);
    expect(planNewMatch({
      host: true,
      open: true,
      lastEventAt: NOW,
      now: NOW,
      coPlayers: otherPhones({ phones: [{ self: true }, { self: false }], onlinePlayers: 1 }),
    }).askCarry).toBe(true);
    expect(planNewMatch({ host: true, open: false, lastEventAt: NOW, now: NOW, coPlayers: 0 })).toMatchObject({
      kind: 'reset',
      askCarry: false,
    });
    const played = matchReducer(blank, { type: 'game/increment', team: 'a', at: NOW + 1 });
    expect(isOpenMatch(played)).toBe(true);
    expect(isOpenMatch({ ...played, ended: true })).toBe(false);
  });
});

describe('end and reopen', () => {
  const end = (by?: string) => ({ type: 'match/end' as const, by });

  it('ends at any score and limits who may reopen', () => {
    let state = createMatch(NOW);
    state = matchReducer(state, { type: 'match/end', at: NOW + 1, by: HOST_ACTOR });
    expect(state.sets[0]).toEqual({ a: 0, b: 0 });
    expect(state.ended).toBe(true);
    const mid = matchReducer(matchReducer(createMatch(NOW), { type: 'game/increment', team: 'b', at: NOW + 1 }), {
      type: 'match/end',
      at: NOW + 2,
    });
    expect(mid.ended).toBe(true);
    expect(mid.sets[0]).toEqual({ a: 0, b: 1 });

    const byHost = [end(HOST_ACTOR)];
    expect(canReopen({ events: byHost, actorId: HOST_ACTOR, actorIsHost: true })).toBe(true);
    expect(canReopen({ events: byHost, actorId: 'p2', actorIsHost: false })).toBe(false);

    const byPlayer = [end('p2')];
    expect(canReopen({ events: byPlayer, actorId: 'p2', actorIsHost: false })).toBe(true);
    expect(canReopen({ events: byPlayer, actorId: HOST_ACTOR, actorIsHost: true })).toBe(true);
    expect(canReopen({ events: byPlayer, actorId: 'p3', actorIsHost: false })).toBe(false);
    expect(canReopen({ events: [], actorId: HOST_ACTOR, actorIsHost: true })).toBe(false);
    expect(canReopen({ events: byPlayer, actorId: 'p5', actorIsHost: false })).toBe(false);
    expect(actorId('p5')).toBe('p5');
    expect(actorId('p32')).toBe('p32');
    expect(actorId('p33')).toBeUndefined();
    expect(actorId('p4')).toBe('p4');
    expect(whoLabel('p5')).toBe('Player 5');
    expect(whoLabel('p4')).toBe('Player 4');
  });
});

describe('retention and daily creates', () => {
  it('closes scoring one day after the last event and keeps history for two years', () => {
    expect(roomAcceptsScore(NOW, NOW + ROOM_CLOSE_MS - 1)).toBe(true);
    expect(roomAcceptsScore(NOW, NOW + ROOM_CLOSE_MS)).toBe(false);
    expect(roomAcceptsScore(NOW + 60_000, NOW)).toBe(false);
    expect(offerReconnect(NOW + 60_000, NOW)).toBe(false);
    expect(historyExpired(NOW, NOW + HISTORY_RETAIN_MS - 1)).toBe(false);
    expect(historyExpired(NOW, NOW + HISTORY_RETAIN_MS)).toBe(true);
    expect(MATCHES_PER_DAY).toBe(10);
    expect(MATCHES_PER_NETWORK_PER_DAY).toBe(100);
    expect(JOINS_PER_DEVICE).toBe(20);
    expect(JOINS_PER_NETWORK).toBe(60);
    expect(joinWindow(NOW)).toBe(Math.floor(NOW / JOIN_WINDOW_MS));
    expect(joinWindow(NOW + JOIN_WINDOW_MS)).toBe(joinWindow(NOW) + 1);
    expect(MAX_PLAYER_ACTOR).toBe(32);
    expect(QUOTA_RETAIN_MS).toBe(2 * 24 * 60 * 60 * 1000);
  });
});
