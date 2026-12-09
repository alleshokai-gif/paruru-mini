import { LIMITS } from '../../config/policy.js';
import { serviceActive } from '../../core/arrivals.js';
import { ATTRIBUTION } from './attribution.js';
import { ARTIFACT_SCHEMA_VERSION, DIRECTIONS, PROVIDER_ID, RT_CACHE_SEC, SEIBU_INBOUND_SOURCE, SEIBU_OUTBOUND_SOURCE, STOPS } from './config.js';
import { fetchSeibuRealtime } from './realtime.js';
import { seibuStopPosition } from './position.js';

const DAY = 86400, JST = 9 * 3600, RT_JOIN_WINDOW_SEC = 6 * 3600;
const fail = (code) => { throw new Error(code); };
const dayStart = (seconds) => Math.floor((seconds + JST) / DAY) * DAY - JST;
const dateKey = (seconds) => new Date((seconds + JST) * 1000).toISOString().slice(0, 10).replaceAll('-', '');
const fresh = (timestamp, now, maxAge) => Number.isFinite(timestamp) && timestamp <= now + 5 && now - timestamp <= maxAge;

export function normalizeSeibuDirectionIds(artifact) {
  const directions = artifact?.directions;
  if (!directions || (directions[SEIBU_OUTBOUND_SOURCE] && directions[SEIBU_INBOUND_SOURCE]))
    return artifact;
  const rows = Object.values(directions);
  if (rows.length !== 2 || rows.some(list => !Array.isArray(list) || !list.length)) return artifact;
  const inbound = rows.find(list => list.every(row => row.toStopId === STOPS.tachikawaArrival));
  const outbound = rows.find(list => list !== inbound
    && list.every(row => [STOPS.stop70191Outbound, STOPS.stop70181Outbound].includes(row.toStopId)));
  if (!inbound || !outbound) return artifact;
  return { ...artifact, directions: { [SEIBU_OUTBOUND_SOURCE]: outbound, [SEIBU_INBOUND_SOURCE]: inbound },
    stats: { ...artifact.stats, selectedTrips: { [SEIBU_OUTBOUND_SOURCE]: outbound.length,
      [SEIBU_INBOUND_SOURCE]: inbound.length } } };
}

function validateArtifact(value) {
  if (value?.schemaVersion !== ARTIFACT_SCHEMA_VERSION || value.provider !== PROVIDER_ID
    || !value.feedInfo || !value.directions || !Array.isArray(value.calendar) || !Array.isArray(value.calendarDates))
    fail('BUS_SEIBU_ARTIFACT_INVALID');
  for (const direction of DIRECTIONS) if (!Array.isArray(value.directions[direction.id]) || !value.directions[direction.id].length)
    fail('BUS_SEIBU_ARTIFACT_INVALID');
  return value;
}

function eventTime(event, scheduled) {
  if (event?.time != null) return event.time;
  if (event?.delay != null) return scheduled + event.delay;
  return null;
}

function unsupportedPosition() {
  return { supported: false, state: null, stopsAway: null, previousStop: null, nextStop: null, confidence: null };
}

export function buildSeibuArrivals({ artifact, realtime = null, now, realtimeError = false, limit = 3,
  access = null }) {
  validateArtifact(artifact);
  if (!Number.isFinite(now) || !Number.isInteger(limit) || limit < 1 || limit > 10) fail('BUS_SEIBU_BUILD_INVALID');
  const today = dateKey(now);
  if (today > artifact.feedInfo.feed_end_date || dateKey(now + DAY) < artifact.feedInfo.feed_start_date)
    fail('BUS_SEIBU_STATIC_OUT_OF_RANGE');
  const feedFresh = realtime && fresh(realtime.timestamp, now, LIMITS.feedMaxAgeSec);
  const updates = new Map();
  for (const update of realtime?.updates || []) {
    if (!updates.has(update.trip.tripId)) updates.set(update.trip.tripId, []);
    updates.get(update.trip.tripId).push(update);
  }
  const vehicles = new Map();
  for (const vehicle of realtime?.vehicles || []) {
    if (!vehicles.has(vehicle.tripId)) vehicles.set(vehicle.tripId, []);
    vehicles.get(vehicle.tripId).push(vehicle);
  }
  const active = new Map(), result = [];
  for (const direction of DIRECTIONS) {
    if (access && direction.id !== access.sourceId) continue;
    const candidates = [];
    for (const offset of [-1, 0, 1]) {
      const day = dayStart(now) + offset * DAY, date = dateKey(day);
      if (date < artifact.feedInfo.feed_start_date || date > artifact.feedInfo.feed_end_date) continue;
      for (const row of artifact.directions[direction.id]) {
        const serviceKey = `${row.serviceId}|${date}`;
        if (!active.has(serviceKey)) active.set(serviceKey, serviceActive(artifact, row.serviceId, day));
        if (!active.get(serviceKey)) continue;
        const scheduledDeparture = day + row.scheduledSeconds;
        const matches = (updates.get(row.tripId) || []).filter((update) => !update.trip.routeId || update.trip.routeId === row.routeId)
          .filter((update) => !update.trip.startDate || update.trip.startDate === date);
        const update = matches.length === 1 ? matches[0] : null;
        const updateFresh = feedFresh && update && fresh(update.timestamp ?? realtime.timestamp, now, LIMITS.tripMaxAgeSec);
        if (updateFresh && update.trip.relationship === 3) continue;
        const matchingStop = (id, sequence) => {
          const matches = (update?.stops || []).filter((stop) =>
            (stop.stopId === id || stop.stopId == null) && (stop.sequence === sequence || stop.sequence == null)
              && (stop.stopId != null || stop.sequence != null));
          return matches.length === 1 ? matches[0] : null;
        };
        const stop = matchingStop(row.fromStopId, row.stopSequence);
        if (updateFresh && stop?.relationship === 1) continue;
        let estimatedDeparture = updateFresh && Math.abs(scheduledDeparture - now) <= RT_JOIN_WINDOW_SEC
          ? eventTime(stop?.departure || stop?.arrival, scheduledDeparture) : null;
        if (estimatedDeparture != null && Math.abs(estimatedDeparture - scheduledDeparture) > RT_JOIN_WINDOW_SEC)
          estimatedDeparture = null;
        if (estimatedDeparture != null && estimatedDeparture < now) continue;
        if (estimatedDeparture == null && scheduledDeparture < now) continue;
        if (access) {
          const walkMinutes = access.walkMinutes[row.fromStopId];
          const departureAt = estimatedDeparture ?? scheduledDeparture;
          if (!Number.isFinite(walkMinutes) || departureAt < now + walkMinutes * 60
            || departureAt > access.until || !Number.isFinite(row.scheduledArrivalSeconds)) continue;
          const alight = matchingStop(row.toStopId, row.alightSequence);
          if (updateFresh && alight?.relationship === 1) continue;
          const scheduledArrivalAt = day + row.scheduledArrivalSeconds;
          const estimatedArrivalAt = updateFresh && Math.abs(scheduledDeparture - now) <= RT_JOIN_WINDOW_SEC
            ? eventTime(alight?.arrival, scheduledArrivalAt) : null;
          const validEstimate = estimatedArrivalAt != null
            && Math.abs(estimatedArrivalAt - scheduledArrivalAt) <= RT_JOIN_WINDOW_SEC;
          // If the bus is late and the feed has no arrival, carry its delay forward as a projection.
          const delay = Math.max(0, departureAt - scheduledDeparture);
          const arrivalAt = validEstimate ? estimatedArrivalAt : scheduledArrivalAt + delay;
          if (arrivalAt <= departureAt) continue;
          candidates.push({ tripId: row.tripId, serviceDate: date, stopId: row.fromStopId,
            stopName: artifact.stops[row.fromStopId].name, routeLabel: row.routeLabel, walkMinutes,
            departureAt, arrivalAt, departureTiming: estimatedDeparture == null ? 'scheduled' : 'realtime',
            arrivalTiming: validEstimate ? 'realtime' : delay > 0 ? 'delay_projection' : 'scheduled' });
          continue;
        }
        const realtimeState = estimatedDeparture != null ? 'realtime'
          : realtime && !feedFresh || update && !updateFresh ? 'realtime_stale'
            : realtimeError || realtime ? 'static_fallback' : 'static_only';
        const vehicleMatches = (vehicles.get(row.tripId) || []).filter((vehicle) =>
          (!vehicle.routeId || vehicle.routeId === row.routeId)
          && (!vehicle.startDate || vehicle.startDate === date));
        const position = vehicleMatches.length === 1 && (vehicles.get(row.tripId) || []).length === 1
          ? seibuStopPosition({ row, vehicle: vehicleMatches[0], now, scheduledDeparture,
            vehicleFeedTimestamp: realtime.vehicleTimestamp }) : unsupportedPosition();
        candidates.push({
          id: `seibu:${date}:${row.tripId}`, sourceId: direction.id, provider: PROVIDER_ID,
          routeId: row.routeId, routeLabel: row.routeLabel, destination: row.headsign,
          originStop: { id: row.fromStopId, name: artifact.stops[row.fromStopId].name },
          targetStop: { id: row.fromStopId, name: artifact.stops[row.fromStopId].name },
          scheduledDeparture, estimatedDeparture, effectiveDeparture: null,
          etaMinutes: estimatedDeparture == null ? null : Math.max(0, Math.ceil((estimatedDeparture - now) / 60)),
          delayMinutes: estimatedDeparture == null ? null : Math.round((estimatedDeparture - scheduledDeparture) / 60),
          platform: row.platform ? `${row.platform}${row.platform.endsWith('番') ? '' : '番'}` : null, realtimeState,
          departureState: estimatedDeparture == null ? 'scheduled' : 'realtime',
          actionability: estimatedDeparture == null ? null : 'catchable', confidence: null,
          position
        });
      }
    }
    if (access) return candidates.sort((a, b) => a.arrivalAt - b.arrivalAt
      || a.departureAt - b.departureAt || a.tripId.localeCompare(b.tripId));
    candidates.sort((a, b) => (a.estimatedDeparture ?? a.scheduledDeparture) - (b.estimatedDeparture ?? b.scheduledDeparture)
      || a.scheduledDeparture - b.scheduledDeparture || a.id.localeCompare(b.id));
    result.push(...candidates.slice(0, limit));
  }
  return result;
}

export function createSeibuProvider({ artifact, token, fetcher = fetch, now = () => Date.now() / 1000,
  cacheSeconds = RT_CACHE_SEC } = {}) {
  validateArtifact(artifact);
  if (!token || /\s/.test(token) || !Number.isFinite(cacheSeconds) || cacheSeconds < 0) fail('BUS_SEIBU_PROVIDER_INVALID');
  let cached = null, pending = null;
  async function realtime() {
    if (cached && now() - cached.fetchedAt >= 0 && now() - cached.fetchedAt < cacheSeconds) return cached;
    if (pending) return pending;
    pending = fetchSeibuRealtime(token, fetcher, now).then((value) => { cached = value; return value; });
    try { return await pending; } finally { pending = null; }
  }
  return {
    async getAccessBuses({ at, until, sourceId, walkMinutes }) {
      const snapshot = await realtime().catch(() => null);
      return buildSeibuArrivals({ artifact, realtime: snapshot, now: at,
        access: { sourceId, until, walkMinutes } });
    },
    async getArrivals() {
      let snapshot = null, realtimeError = false;
      try { snapshot = await realtime(); } catch { realtimeError = true; }
      return { provider: PROVIDER_ID,
        arrivals: buildSeibuArrivals({ artifact, realtime: snapshot, realtimeError, now: now() }),
        retrievedAt: snapshot?.fetchedAt ?? null,
        sourceUpdatedAt: artifact.generatedAtEpoch,
        attribution: ATTRIBUTION };
    },
    // Research/test boundary. The Hub response only receives the arrival allowlist above.
    getInternalVehicles() { return cached?.vehicles ? structuredClone(cached.vehicles) : []; }
  };
}
