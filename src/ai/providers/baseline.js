// Rule-based "scripted model" (Lecture 10's stand-in brain). No API key, no cost.
// It speaks the same interface as the real adapters, so it runs through the SAME
// agent loop and tools. It is (1) the fallback when no key is configured and
// (2) the comparison baseline in the evaluation: keyword rules vs an LLM.
const { addDays, localDate } = require('../../lib/time');

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const SPORT_WORDS = [
  [/basket|hoops|\bball\b|5v5|3v3/, 'basketball'],
  [/volley/, 'volleyball'],
  [/soccer|futsal|football|7-a-side/, 'soccer'],
];

function parse(text, today) {
  const t = text.toLowerCase();
  const idMatch = t.match(/#\s*(\d+)|\bgame\s*(?:id\s*|number\s*|no\.?\s*)?(\d+)|\bid\s*(\d+)/);
  const id = idMatch ? Number(idMatch[1] || idMatch[2] || idMatch[3]) : null;
  const sport = (SPORT_WORDS.find(([re]) => re.test(t)) || [])[1] || null;
  let date = null;
  if (/\btoday\b|\btonight\b/.test(t)) date = today;
  else if (/\btomorrow\b/.test(t)) date = addDays(today, 1);
  else {
    const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
    WEEKDAYS.forEach((w, i) => { if (!date && new RegExp(`\\b${w}`).test(t)) date = addDays(today, (i - dow + 7) % 7); });
  }
  let timeOfDay = null;
  if (/morning|early/.test(t)) timeOfDay = 'morning';
  else if (/afternoon|lunch/.test(t)) timeOfDay = 'afternoon';
  else if (/evening|night|tonight/.test(t)) timeOfDay = 'evening';
  let intent = 'none';
  if (/withdraw|drop me|leave|remove me|take me off|cancel my|can'?t make|cannot make|get me out/.test(t)) intent = 'withdraw';
  else if (/\bjoin|sign me up|register me|add me|put me|sign up|count me in|i want to play|book me/.test(t)) intent = 'join';
  else if (/my schedule|my games|am i\b|signed up for|registered for|my registrations|waitlist|on my|do i have/.test(t)) intent = 'schedule';
  else if (id && /how many|when|where|who|tell me|details|confirmed|skill|status|spots|about/.test(t)) intent = 'details';
  else if (/facilit|where can i play|courts|venues|gyms/.test(t)) intent = 'facilities';
  else if (sport || date || /game|play|anything|happening|open spots/.test(t)) intent = 'search';
  return { intent, id, sport, date, timeOfDay, hasSpace: /open spot|space|free spot|still have/.test(t) || undefined };
}

const fmtGame = (g) => `• ${g.title} (#${g.id}) — ${g.when} at ${g.facility}, ${g.players}, ${g.status}${g.my_status ? `, you: ${g.my_status}${g.my_waitlist_position ? ` (position ${g.my_waitlist_position} in line)` : ''}` : ''}`;

function answerFrom(toolName, obs) {
  if (obs.error) return `I couldn't do that: ${obs.message}`;
  if (obs.pending) return `Ready: ${obs.summary}. Press Confirm to finish.`;
  switch (toolName) {
    case 'search_games':
      return obs.count ? `I found ${obs.count} game(s):\n${obs.games.map(fmtGame).join('\n')}` : 'I could not find any upcoming games that match.';
    case 'get_my_schedule':
      return obs.count ? `Your upcoming games:\n${obs.games.map(fmtGame).join('\n')}` : 'You are not registered or waitlisted for any upcoming games.';
    case 'get_game_details':
      return `${obs.title} (#${obs.id}): ${obs.when} at ${obs.facility}. Status ${obs.status}. Players ${obs.players}, waitlist ${obs.waitlisted}. Skill: ${obs.skill_level}. Organizer: ${obs.organizer}. Your status: ${obs.my_status}.`;
    case 'list_facilities':
      return `Facilities:\n${obs.facilities.map((f) => `• ${f.name}: ${f.sports.join(', ')} (up to ${f.capacity})`).join('\n')}`;
    default:
      return 'Done.';
  }
}

module.exports = function baselineProvider() {
  let counter = 0;
  const call = (name, args) => ({ text: '', toolCalls: [{ id: `b${++counter}`, name, args }], usage: { input: 0, output: 0 } });
  const say = (text) => ({ text, toolCalls: [], usage: { input: 0, output: 0 } });

  return {
    name: 'baseline',
    model: 'baseline-rules',
    async complete({ messages, context }) {
      const today = context?.today || localDate(Date.now());
      const lastUser = [...messages].reverse().find((m) => m.role === 'user');
      const p = parse(lastUser?.content || '', today);
      const last = messages[messages.length - 1];

      // Second step: we just got a tool result back.
      if (last.role === 'tool') {
        const obs = JSON.parse(last.content);
        if (last.name === 'search_games' && p.intent === 'join' && obs.count === 1) return call('join_game', { game_id: obs.games[0].id });
        if (last.name === 'search_games' && p.intent === 'join' && obs.count > 1) return say(`${answerFrom('search_games', obs)}\nWhich one should I join? Tell me the game number.`);
        return say(answerFrom(last.name, obs));
      }

      // First step: map keywords to one tool.
      const filters = { sport: p.sport || undefined, date: p.date || undefined, time_of_day: p.timeOfDay || undefined, has_space: p.hasSpace };
      Object.keys(filters).forEach((k) => filters[k] === undefined && delete filters[k]);
      switch (p.intent) {
        case 'withdraw': return p.id ? call('withdraw_from_game', { game_id: p.id }) : call('get_my_schedule', {});
        case 'join': return p.id ? call('join_game', { game_id: p.id }) : call('search_games', filters);
        case 'schedule': return call('get_my_schedule', {});
        case 'details': return call('get_game_details', { game_id: p.id });
        case 'facilities': return call('list_facilities', {});
        case 'search': return call('search_games', filters);
        default: return say('I can help you find basketball, volleyball and soccer games, check your schedule, and join or leave games.');
      }
    },
  };
};

module.exports.parse = parse;
