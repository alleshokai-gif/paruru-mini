import { YEAR_END_DATES, YEAR_END_PATTERNS, YEAR_END_TRIPS } from './year-end.js';

const fail = () => { throw new Error('BUS_SEIBU_YEAR_END_INVALID'); };
const STOP_NAMES = Object.freeze({ 70131: '立川駅北口', 70181: '昭和第一学園西門', 70191: '昭和第一学園' });

function seconds(value) {
  const match = /^(\d{2}):([0-5]\d)$/.exec(value);
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 : fail();
}

function expand(name) {
  const lines = YEAR_END_TRIPS[name], directions = Object.create(null);
  if (lines?.length !== YEAR_END_PATTERNS.length) fail();
  YEAR_END_PATTERNS.forEach(([direction, routeId, routeLabel, headsign, platform, fromStopId, toStopId, directionId,
    stopSequence, alightSequence], pattern) => {
    const rows = directions[direction] ??= [];
    lines[pattern].split(' ').filter(Boolean).forEach((trip, index) => {
      const [scheduledSeconds, scheduledArrivalSeconds] = trip.split('-').map(seconds);
      if (!(scheduledArrivalSeconds > scheduledSeconds)) fail();
      // This ID never exists in GTFS-RT, so no delay or vehicle can be joined to these trips by mistake.
      rows.push(Object.freeze({ tripId: `year-end:${name}:${pattern}:${index}`, serviceId: `year-end:${name}`,
        routeId, routeLabel, headsign, platform, fromStopId, toStopId, directionId, stopSequence, alightSequence,
        fromStopName: STOP_NAMES[fromStopId.slice(0, 5)] ?? fail(), scheduledSeconds, scheduledArrivalSeconds }));
    });
  });
  for (const rows of Object.values(directions)) rows.sort((a, b) => a.scheduledSeconds - b.scheduledSeconds);
  return directions;
}

// Expanded on first use, so ordinary days never depend on this data.
const schedules = new Map();

// Rows for a special service date (YYYYMMDD), or null when the GTFS calendar applies.
export function yearEndRows(directionId, date) {
  if (!Object.hasOwn(YEAR_END_DATES, date)) return null;
  const name = YEAR_END_DATES[date];
  if (!schedules.has(name)) schedules.set(name, expand(name));
  return schedules.get(name)[directionId] ?? fail();
}
