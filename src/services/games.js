// Business-logic layer: every CampusPlay rule lives here, once.
// Routes call it for HTTP users; the AI agent's tools call the SAME functions,
// so the assistant can never bypass a rule that a normal user cannot bypass.
const { badRequest, forbidden, notFound, conflict } = require('../lib/errors');
const { formatLocal, formatTime, localDate, localHour, weekday, dayRange } = require('../lib/time');

const ACTIVE = ['DRAFT', 'OPEN', 'CONFIRMED'];
const JOINABLE = ['OPEN', 'CONFIRMED'];
const SPORTS = ['basketball', 'volleyball', 'soccer'];
// The game lifecycle as a state machine. Anything not listed is an invalid transition.
const TRANSITIONS = {
  DRAFT: ['OPEN', 'CANCELLED'],
  OPEN: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['COMPLETED', 'CANCELLED'],
  CANCELLED: [],
  COMPLETED: [],
};
const TIME_OF_DAY = { morning: [5, 12], afternoon: [12, 17], evening: [17, 24] };

function canTransition(from, to) { return (TRANSITIONS[from] || []).includes(to); }

function shortName(name) {
  const [first, ...rest] = name.split(' ');
  return rest.length ? `${first} ${rest[rest.length - 1][0]}.` : first;
}

function toPublic(g) {
  if (!g) return null;
  return {
    id: g.id,
    title: g.title,
    sport: g.sport,
    description: g.description,
    skill_level: g.skill_level,
    status: g.status,
    starts_at: g.starts_at,
    ends_at: g.ends_at,
    date: localDate(g.starts_at),
    weekday: weekday(g.starts_at),
    when: `${formatLocal(g.starts_at)} – ${formatTime(g.ends_at)}`,
    facility: { id: g.facility_id, name: g.facility_name, location: g.facility_location },
    organizer: { id: g.organizer_id, name: g.organizer_name },
    min_players: g.min_players,
    max_players: g.max_players,
    registered: g.registered_count,
    waitlisted: g.waitlist_count,
    spots_left: Math.max(0, g.max_players - g.registered_count),
    needed_to_confirm: Math.max(0, g.min_players - g.registered_count),
    confirm_deadline: g.confirm_deadline,
    deadline_local: formatLocal(g.confirm_deadline),
    cancel_reason: g.cancel_reason || null,
  };
}

module.exports = function createGameService({ repos, clock, bus }) {
  const emit = (gameId, type) => {
    if (!bus) return;
    const g = repos.games.findById(gameId);
    bus.emit('game', { type, game: toPublic(g) });
  };

  function getRow(id) {
    const g = repos.games.findById(id);
    if (!g) throw notFound('Game');
    return g;
  }

  // Single place where a game's status changes; validates the state machine and audits it.
  function transition(game, to, reason) {
    if (!canTransition(game.status, to)) {
      throw conflict('INVALID_TRANSITION', `A ${game.status} game cannot become ${to}.`);
    }
    const now = clock.now();
    repos.games.setStatus(game.id, to, to === 'CANCELLED' ? reason : null, now);
    repos.games.addEvent({ gameId: game.id, from: game.status, to, reason, now });
    game.status = to;
  }

  function assertCanManage(user, game) {
    if (user.role === 'admin') return;
    if (user.role === 'organizer' && game.organizer_id === user.id) return;
    throw forbidden('NOT_ORGANIZER', 'Only this game\'s organizer or an admin can do that.');
  }

  // ---------- reads ----------
  function listGames({ sport, date, from, to, timeOfDay, hasSpace, skillLevel, status, includeAll = false, limit = 50 } = {}) {
    const now = clock.now();
    const statuses = status ? [status] : includeAll ? undefined : JOINABLE;
    if (date) {
      const [a, b] = dayRange(date);
      from = Math.max(from ?? a, a);
      to = Math.min(to ?? b, b);
    }
    if (!includeAll) from = Math.max(from ?? now, now);
    let rows = repos.games.list({ sport, statuses, from, to, limit: 500 });
    if (timeOfDay && TIME_OF_DAY[timeOfDay]) {
      const [a, b] = TIME_OF_DAY[timeOfDay];
      rows = rows.filter((g) => { const h = localHour(g.starts_at); return h >= a && h < b; });
    }
    if (date) rows = rows.filter((g) => localDate(g.starts_at) === date);
    if (skillLevel) rows = rows.filter((g) => g.skill_level === skillLevel || g.skill_level === 'all');
    if (hasSpace) rows = rows.filter((g) => g.registered_count < g.max_players);
    return rows.slice(0, limit).map(toPublic);
  }

  function getGame(id, viewer) {
    const g = getRow(id);
    const game = toPublic(g);
    if (g.status === 'DRAFT' && !(viewer && (viewer.role === 'admin' || viewer.id === g.organizer_id))) throw notFound('Game');
    const roster = repos.registrations.roster(id);
    game.players = roster.filter((r) => r.status === 'REGISTERED').map((r) => shortName(r.name));
    game.events = repos.games.events(id);
    if (viewer) {
      const mine = repos.registrations.findActive(id, viewer.id);
      game.my_status = mine ? mine.status : null;
      game.my_waitlist_position = mine && mine.status === 'WAITLISTED' ? repos.registrations.waitlistPosition(id, mine.id) : null;
      game.can_manage = viewer.role === 'admin' || viewer.id === g.organizer_id;
    }
    return game;
  }

  function mySchedule(user) {
    const now = clock.now();
    return repos.registrations.listForUser(user.id, { from: now }).map((r) => {
      const g = toPublic(repos.games.findById(r.game_id));
      return {
        ...g,
        my_status: r.registration_status,
        my_waitlist_position: r.registration_status === 'WAITLISTED' ? repos.registrations.waitlistPosition(r.game_id, r.registration_id) : null,
        registered_at: r.registered_at,
      };
    }).filter((g) => g.status !== 'CANCELLED' || g.ends_at > now);
  }

  // ---------- joining ----------
  // Checks every rule WITHOUT writing anything. Used by joinGame and by the AI agent
  // to tell the user up-front whether a join would work (and if it lands on the waitlist).
  function checkJoin(user, gameId) {
    const g = getRow(gameId);
    const now = clock.now();
    if (!user.verified) throw forbidden('NOT_VERIFIED', 'Only verified students can register. Ask an admin to verify your account.');
    if (g.status === 'DRAFT') throw notFound('Game');
    if (!JOINABLE.includes(g.status)) throw conflict('GAME_NOT_JOINABLE', `This game is ${g.status.toLowerCase()} and is not accepting players.`);
    if (g.starts_at <= now) throw conflict('GAME_STARTED', 'This game has already started.');
    if (repos.registrations.findActive(gameId, user.id)) throw conflict('ALREADY_REGISTERED', 'You are already registered or waitlisted for this game.');
    const clash = repos.registrations.findOverlapping(user.id, g.starts_at, g.ends_at, gameId);
    if (clash.length) {
      const c = clash[0];
      throw conflict('SCHEDULE_OVERLAP', `This overlaps with "${c.title}" (#${c.game_id}, ${formatLocal(c.starts_at)}) that you are already in.`, { overlapping_game_id: c.game_id });
    }
    const full = g.registered_count >= g.max_players;
    return { game: g, outcome: full ? 'WAITLISTED' : 'REGISTERED' };
  }

  function joinGame(user, gameId) {
    const result = repos.transaction(() => {
      const { game, outcome } = checkJoin(user, gameId);
      const now = clock.now();
      const reg = repos.registrations.create({ gameId, userId: user.id, status: outcome, now });
      let confirmed = false;
      if (outcome === 'REGISTERED' && game.status === 'OPEN' && repos.registrations.countRegistered(gameId) >= game.min_players) {
        transition(game, 'CONFIRMED', 'Minimum players reached');
        confirmed = true;
      }
      const position = outcome === 'WAITLISTED' ? repos.registrations.waitlistPosition(gameId, reg.id) : null;
      return { status: outcome, waitlist_position: position, game_confirmed: confirmed };
    });
    emit(gameId, 'joined');
    return { ...result, game: getGame(gameId, user) };
  }

  function checkWithdraw(user, gameId) {
    const g = getRow(gameId);
    const reg = repos.registrations.findActive(gameId, user.id);
    if (!reg) throw conflict('NOT_REGISTERED', 'You are not registered or waitlisted for this game.');
    if (!ACTIVE.includes(g.status)) throw conflict('GAME_CLOSED', `This game is already ${g.status.toLowerCase()}.`);
    if (g.starts_at <= clock.now()) throw conflict('GAME_STARTED', 'You cannot withdraw after the game has started.');
    return { game: g, registration: reg };
  }

  // Withdraw; if a registered player leaves, the first waitlisted player is promoted automatically.
  function withdraw(user, gameId) {
    const result = repos.transaction(() => {
      const { registration } = checkWithdraw(user, gameId);
      const now = clock.now();
      repos.registrations.setStatus(registration.id, 'WITHDRAWN', now);
      let promoted = null;
      if (registration.status === 'REGISTERED') {
        const next = repos.registrations.nextWaitlisted(gameId);
        if (next) {
          repos.registrations.setStatus(next.id, 'REGISTERED', now);
          promoted = repos.users.findById(next.user_id);
        }
      }
      return { withdrawn_from: registration.status, promoted_user: promoted ? shortName(promoted.name) : null };
    });
    emit(gameId, 'withdrawn');
    return { ...result, game: getGame(gameId, user) };
  }

  // ---------- organizer actions ----------
  function createGame(user, input) {
    if (!['organizer', 'admin'].includes(user.role)) throw forbidden('NOT_ORGANIZER', 'Only organizers can create games.');
    if (!user.verified) throw forbidden('NOT_VERIFIED', 'Your account must be verified first.');
    const now = clock.now();
    const id = repos.transaction(() => {
      const slot = repos.facilities.findSlot(input.slot_id);
      if (!slot) throw notFound('Slot');
      if (slot.starts_at <= now) throw badRequest('SLOT_IN_PAST', 'That slot has already started.');
      if (!slot.sports.split(',').includes(input.sport)) throw badRequest('SPORT_NOT_SUPPORTED', `${slot.facility_name} does not host ${input.sport}.`);
      if (input.max_players > slot.capacity) throw badRequest('OVER_CAPACITY', `${slot.facility_name} holds at most ${slot.capacity} players.`);
      if (input.min_players > input.max_players) throw badRequest('MIN_OVER_MAX', 'Minimum players cannot exceed maximum players.');
      const deadline = slot.starts_at - (input.deadline_minutes_before ?? 120) * 60000;
      if (deadline <= now) throw badRequest('DEADLINE_IN_PAST', 'The confirmation deadline must be in the future.');
      if (deadline > slot.starts_at) throw badRequest('DEADLINE_AFTER_START', 'The confirmation deadline must be at or before the start time.');
      if (slot.active_game_id) throw conflict('SLOT_TAKEN', 'That slot already has an active game.');
      try {
        const gameId = repos.games.create({
          slotId: slot.id, organizerId: user.id, sport: input.sport, title: input.title.trim(),
          description: (input.description || '').trim(), skillLevel: input.skill_level || 'all',
          minPlayers: input.min_players, maxPlayers: input.max_players, confirmDeadline: deadline,
          status: input.publish ? 'OPEN' : 'DRAFT', now,
        });
        repos.games.addEvent({ gameId, from: null, to: input.publish ? 'OPEN' : 'DRAFT', reason: 'Created', now });
        return gameId;
      } catch (e) {
        // The partial unique index is the last line of defence against double-booking.
        if (String(e.code).startsWith('SQLITE_CONSTRAINT')) throw conflict('SLOT_TAKEN', 'That slot already has an active game.');
        throw e;
      }
    });
    emit(id, 'created');
    return getGame(id, user);
  }

  function publishGame(user, gameId) {
    repos.transaction(() => {
      const g = getRow(gameId);
      assertCanManage(user, g);
      if (g.confirm_deadline <= clock.now()) throw conflict('DEADLINE_PASSED', 'The confirmation deadline has passed.');
      transition(g, 'OPEN', 'Published');
    });
    emit(gameId, 'published');
    return getGame(gameId, user);
  }

  function cancelGame(user, gameId, reason) {
    repos.transaction(() => {
      const g = getRow(gameId);
      assertCanManage(user, g);
      transition(g, 'CANCELLED', reason || 'Cancelled by organizer');
    });
    emit(gameId, 'cancelled');
    return getGame(gameId, user);
  }

  // ---------- the deadline job ----------
  // Compares stored times with the clock (not timers), so a late or missed run
  // simply catches up on the next run. Also exposed as an admin button.
  function runDeadlineCheck() {
    const now = clock.now();
    const out = { confirmed: [], cancelled: [], completed: [] };
    repos.transaction(() => {
      for (const g of repos.games.dueForDeadline(now)) {
        if (g.status === 'OPEN' && g.registered_count >= g.min_players) {
          transition(g, 'CONFIRMED', 'Minimum players reached');
          out.confirmed.push(g.id);
        } else {
          transition(g, 'CANCELLED', g.status === 'DRAFT' ? 'Never published before the deadline' : 'Minimum players not reached by the deadline');
          out.cancelled.push(g.id);
        }
      }
      for (const g of repos.games.dueForCompletion(now)) {
        transition(g, 'COMPLETED', 'Game finished');
        out.completed.push(g.id);
      }
    });
    for (const id of [...out.confirmed, ...out.cancelled, ...out.completed]) emit(id, 'status');
    return out;
  }

  return { listGames, getGame, mySchedule, checkJoin, joinGame, checkWithdraw, withdraw, createGame, publishGame, cancelGame, runDeadlineCheck, toPublic };
};

module.exports.SPORTS = SPORTS;
module.exports.TRANSITIONS = TRANSITIONS;
module.exports.canTransition = canTransition;
module.exports.TIME_OF_DAY = TIME_OF_DAY;
