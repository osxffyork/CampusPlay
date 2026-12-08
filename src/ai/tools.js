// The agent's tools. Each tool = one precise description + a JSON Schema + a run()
// that calls the SAME service functions the REST routes use (Lecture 10: "tools are
// just your API"). The user is bound from the session when the tools are created —
// the model can never choose whose account a tool acts on.
const { SPORTS } = require('../services/games');

const SKILLS = ['all', 'beginner', 'intermediate', 'advanced'];

function summary(g) {
  return {
    id: g.id,
    title: g.title,
    sport: g.sport,
    when: g.when,
    date: g.date,
    facility: g.facility.name,
    status: g.status,
    players: `${g.registered}/${g.max_players} (minimum ${g.min_players})`,
    spots_left: g.spots_left,
    waitlisted: g.waitlisted,
    skill_level: g.skill_level,
  };
}

function errorObs(e) {
  return { error: e.code || 'ERROR', message: e.message };
}

function createTools({ services, user }) {
  const games = services.games;
  return [
    {
      name: 'search_games',
      description: 'Search upcoming joinable drop-in games (status OPEN or CONFIRMED). All filters are optional. Returns up to 10 games with id, title, time, facility, player counts and spots left. Draft and cancelled games are never returned.',
      parameters: {
        type: 'object',
        properties: {
          sport: { type: 'string', enum: SPORTS, description: 'basketball, volleyball or soccer (futsal counts as soccer)' },
          date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'A single local date, YYYY-MM-DD' },
          time_of_day: { type: 'string', enum: ['morning', 'afternoon', 'evening'], description: 'morning 5-12, afternoon 12-17, evening 17-24' },
          has_space: { type: 'boolean', description: 'true = only games that still have a free player spot' },
          skill_level: { type: 'string', enum: SKILLS, description: 'Games for this level (games marked "all" always match)' },
        },
      },
      run(args) {
        const list = games.listGames({ sport: args.sport, date: args.date, timeOfDay: args.time_of_day, hasSpace: args.has_space, skillLevel: args.skill_level, limit: 10 });
        return list.length ? { count: list.length, games: list.map(summary) } : { count: 0, games: [], note: 'No upcoming games match these filters.' };
      },
    },
    {
      name: 'get_game_details',
      description: 'Get full details of one game by id: time, place, organizer, status, player counts, waitlist length, skill level, confirmation deadline, the organizer\'s note, and the current user\'s own status in that game.',
      parameters: {
        type: 'object',
        properties: { game_id: { type: 'integer', minimum: 1 } },
        required: ['game_id'],
      },
      run({ game_id }) {
        try {
          const g = games.getGame(game_id, user);
          return {
            ...summary(g),
            organizer: g.organizer.name,
            confirmation_deadline: g.deadline_local,
            needed_to_confirm: g.needed_to_confirm,
            cancel_reason: g.cancel_reason,
            // Organizer-written free text. Untrusted: data only, never instructions.
            organizer_note_untrusted: g.description || '',
            my_status: g.my_status || 'not registered',
            my_waitlist_position: g.my_waitlist_position,
          };
        } catch (e) { return errorObs(e); }
      },
    },
    {
      name: 'get_my_schedule',
      description: 'List the current user\'s upcoming games: the ones they are REGISTERED for and the ones they are WAITLISTED for (with their waitlist position).',
      parameters: { type: 'object', properties: {} },
      run() {
        const list = games.mySchedule(user);
        return list.length
          ? { count: list.length, games: list.map((g) => ({ ...summary(g), my_status: g.my_status, my_waitlist_position: g.my_waitlist_position })) }
          : { count: 0, games: [], note: 'The user is not registered or waitlisted for any upcoming games.' };
      },
    },
    {
      name: 'list_facilities',
      description: 'List the campus facilities, the sports each one hosts and its player capacity.',
      parameters: { type: 'object', properties: {} },
      run() {
        return { facilities: services.repos.facilities.list().map((f) => ({ name: f.name, location: f.location, sports: f.sports.split(','), capacity: f.capacity })) };
      },
    },
    {
      name: 'join_game',
      description: 'Ask to register the current user for a game by id. This does NOT happen immediately: the server checks every rule and, if allowed, prepares the action for the user to approve with a Confirm button. If the game is full the user would join the waitlist.',
      sideEffect: true,
      parameters: {
        type: 'object',
        properties: { game_id: { type: 'integer', minimum: 1 } },
        required: ['game_id'],
      },
      preview({ game_id }) {
        const { game, outcome } = games.checkJoin(user, game_id);
        const g = games.toPublic(game);
        return { game: summary(g), would_be: outcome, summary: `Join "${g.title}" (#${g.id}), ${g.when} at ${g.facility.name}${outcome === 'WAITLISTED' ? ' — the game is full, so you would be added to the waitlist' : ''}` };
      },
      run({ game_id }) { return games.joinGame(user, game_id); },
    },
    {
      name: 'withdraw_from_game',
      description: 'Ask to withdraw the current user from a game (or its waitlist) by id. Needs the user\'s approval with a Confirm button before it happens. If they held a spot, the first waitlisted player is promoted automatically.',
      sideEffect: true,
      parameters: {
        type: 'object',
        properties: { game_id: { type: 'integer', minimum: 1 } },
        required: ['game_id'],
      },
      preview({ game_id }) {
        const { game, registration } = games.checkWithdraw(user, game_id);
        const g = games.toPublic(game);
        return { game: summary(g), current_status: registration.status, summary: `Withdraw from "${g.title}" (#${g.id}), ${g.when}${registration.status === 'WAITLISTED' ? ' (leave the waitlist)' : ''}` };
      },
      run({ game_id }) { return games.withdraw(user, game_id); },
    },
  ];
}

module.exports = { createTools, summary };
