// Cloud Run composition: no Worker globals, ZIP parser, build scripts, or secret files.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createScheduleStore, createScheduleReader, effectiveAt, sha } from './schedule-store.js';
import { validatePositionArtifact } from '../position/route-index.js';
import { TOKYU_HUB_DIRECTIONS, CALENDARS } from '../providers/tokyu/config.js';
import { fetchTokyuSnapshot } from '../providers/tokyu/static.js';
import { fetchTokyuJourneyTimetables } from '../providers/tokyu/journey-static.js';
import source from '../config/static-source.json' with { type: 'json' };
import { migrateDirectionIds, validateArtifact } from './static-artifact.js';
import { runtimeConfig } from './config.js';
import { createNodeServer } from './server.js';
import { recordStages } from './metrics.js';
import { createHttpHandler } from '../http/handler.js';
import { createBusService } from '../core/service.js';
import { prepareStatic, getArrivals } from '../core/arrivals.js';
import { createKawasakiAdapter } from '../providers/kawasaki/adapter.js';
import { KAWASAKI_CONTEXT } from '../providers/kawasaki/context.js';
import { P0_QUERIES } from '../config/queries.js';
import { KAWASAKI_JOURNEY_QUERIES } from '../providers/kawasaki/journey-config.js';
import { mergeKawasakiStatic, validateKawasakiJourneyArtifact } from '../providers/kawasaki/journey-static.js';
import { loadPosition } from './position.js';
import { loadShadowPosition } from './shadow-position.js';
import { createStopSequenceObserver } from '../position/stop-sequence.js';
import { createTurnaroundObserver } from '../departure/turnaround-observer.js';
import { createDepartureConfidence } from '../departure/confidence.js';
import { HUBS } from '../hub/config.js';
import { createHubService } from '../hub/service.js';
import { validateHub } from '../hub/aggregator.js';
import { normalizeKawasakiHubResult } from '../providers/kawasaki/hub.js';
import { createTokyuStaticProvider } from '../providers/tokyu/static.js';
import { createTokyuApproachSource, withTokyuApproaches } from '../providers/tokyu/approach.js';
import { createSeibuProvider, normalizeSeibuDirectionIds } from '../providers/seibu/provider.js';
import { SEIBU_INBOUND_SOURCE } from '../providers/seibu/config.js';
import { createJourneyService } from '../journey/service.js';
import { createRailHomeRouteService } from '../rail/home-route-service.js';
import { createCommuteRouteService } from '../rail/commute-route-service.js';
import { getFutureBuses } from '../journey/future-bus.js';
import { createFamilyAuthorizer } from './family-auth.js';
import { createFamilyConfigReader } from './family-config.js';

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
function kawasakiIndex({ p0, journey, position }) {
  const migrated = migrateDirectionIds(p0, position);
  const index = mergeKawasakiStatic(validateArtifact(migrated.index, p0.sourceDate),
    validateKawasakiJourneyArtifact(journey, p0.sourceDate));
  validatePositionArtifact(migrated.position, index, 'kawasaki');
  return { index, position: migrated.position };
}

export function start({ env = process.env, log = (v) => console.log(JSON.stringify(v)) } = {}) {
  const started = performance.now(), config = runtimeConfig(env), token = config.env.ODPT_ACCESS_TOKEN;
  const p0 = read('../generated/p0-static.json');
  validateArtifact(p0, source.sourceDate);
  const bundledSeibu = normalizeSeibuDirectionIds(read('../generated/seibu-p2-4-static.json'));
  let assets = { kawasaki:{p0,journey:read('../generated/kawasaki-p2-5-static.json'),
    position:read('../generated/p1-position-static.json')},
    seibu:{artifact:bundledSeibu}, tokyu:null };
  let stopReference;
  try { stopReference=read('../generated/shadow-stop-reference.json'); } catch { /* Old build support. */ }
  const fallbackRef = artifact => ({version:artifact.sourceVersion,sourceHash:artifact.sourceHash,
    effectiveAt:effectiveAt(artifact.sourceDate || artifact.feedInfo.feed_start_date),endDate:artifact.feedInfo.feed_end_date,
    fetchedAt:Date.parse(artifact.generatedAt) || (artifact.generatedAtEpoch || 0) * 1000});
  const fallback = {kawasaki:fallbackRef(p0),seibu:fallbackRef(assets.seibu.artifact)};
  const adapter = createKawasakiAdapter({token,measure:recordStages});
  const tokyuApproach = createTokyuApproachSource();
  const store = env.BUS_SCHEDULE_BUCKET ? createScheduleStore(env.BUS_SCHEDULE_BUCKET) : null;
  const readFamilyConfig = createFamilyConfigReader(store, env.BUS_FAMILY_CONFIG_OBJECT,
    settings => current.composeFamily(settings));
  function compose(inputs) {
  const { index, position: positionArtifact } = kawasakiIndex(inputs.kawasaki);
  const queries = Object.freeze([...P0_QUERIES, ...KAWASAKI_JOURNEY_QUERIES]), providerContext = KAWASAKI_CONTEXT;
  prepareStatic(index, queries, providerContext);
  // An expired image seed must not prevent cold startup from loading the durable snapshot.
  // Only composition is probed at a valid date; live queries still enforce calendar expiry.
  const wallNow = Date.now() / 1000;
  const validationTime = env.BUS_SCHEDULE_BUCKET
    ? Math.min(wallNow,effectiveAt(index.feedInfo.feed_end_date)/1000) : wallNow;
  getArrivals({ index, queries, providerContext, now:validationTime });
  const staticStartupMs = performance.now() - started;
  const positionStarted=performance.now(),position=loadPosition({index,provider:providerContext.id,read:()=>JSON.stringify(positionArtifact)});
  const shadowPosition=loadShadowPosition({index,positionStatic:position.staticData,stopReference});
  const stopSequenceObserver=createStopSequenceObserver({index,positionStatic:position.staticData});
  const turnaroundObserver=createTurnaroundObserver({index,positionStatic:position.staticData});
  const positionStartupMs=performance.now()-positionStarted;
  const departureConfidence=createDepartureConfidence({index,positionStatic:position.staticData});
  // One provider instance owns its memory cache and pending fetches. No per-direction adapter construction.
  const allKawasakiService = createBusService({ index, adapter, queries, providerContext, version: index.sourceHash, measure: recordStages,
    positionObserver:position.observer,shadowPositionObserver:shadowPosition.observer,
    stopSequenceObserver,turnaroundObserver,
    departureObserver:departureConfidence,
    originDepartureResolver:value=>departureConfidence.evaluate(value) });
  const p0Ids = new Set(P0_QUERIES.map((query) => query.id));
  const service = { async getArrivals() {
    const data = await allKawasakiService.getArrivals();
    return { ...data, directions: data.directions.filter((direction) => p0Ids.has(direction.id)) };
  } };
  const tokyuProvider = createTokyuStaticProvider({ token,
    ...(inputs.tokyu ? {loadSnapshot:async()=>inputs.tokyu.snapshot} : {}) });
  const seibuProvider = createSeibuProvider({ artifact:inputs.seibu.artifact, token });
  const providerLoaders = {
    kawasaki: async () => {
      const { data, shadowPositions, stopSequencePositions, turnarounds } = await allKawasakiService.getArrivals({ forHub: true });
      return normalizeKawasakiHubResult(data, { index, queries,
        shadowPositions, stopSequencePositions, turnarounds, shadowArtifact: shadowPosition.stats });
    },
    tokyu: async () => {
      const [staticResult, approaches] = await Promise.all([tokyuProvider.getArrivals(), tokyuApproach.getApproaches()]);
      return withTokyuApproaches(staticResult, approaches);
    },
    seibu: () => seibuProvider.getArrivals()
  };
  const hubService = createHubService({ hubs: HUBS, providerLoaders });
  let family;
  function composeFamily(settings) {
    if (family) return family;
    const rail = createRailHomeRouteService({ config: settings.rail, futureIndex: index,
      futureQueries: queries, providerContext, adapter, odptToken: token, challengeEnv: env,
      loadAccessBuses: query => seibuProvider.getAccessBuses(query),
      loadTokyuIndex: () => inputs.tokyu?.journey ?? fetchTokyuJourneyTimetables(token) });
    const commute = createCommuteRouteService({ config: settings.commute,
      loadBuses: async ({ terminal, boardingAt, now }) => {
        const rows = settings.commute.terminals[terminal].buses;
        let realtime = null;
        try { realtime = await adapter.getRealtime(); }
        catch { /* Future Bus keeps its scheduled candidates. */ }
        return rows.flatMap(({ queryId, transferMinutes }) => getFutureBuses({ index,
          queries: queries.filter(query => query.id === queryId), providerContext, realtime,
          now, boardingAt: boardingAt + (transferMinutes - settings.commute.transferMinutes[terminal]) * 60,
          limit: 100 }).results.flatMap(group => group.arrivals));
      } });
    const options = { journeys: settings.rail.journeys.map(({ id, label, hubId, stationHubs }) =>
      ({ id, label, hubId, stationHubs })), commutes: Object.entries(settings.commute.modes)
      .map(([id, { label }]) => ({ id, label })) };
    if (Object.values(settings.commute.terminals).some(({ buses }) => buses.some(({ queryId, transferMinutes, boardingPlace }) =>
      !queries.some(query => query.id === queryId) || !Number.isFinite(transferMinutes) || !boardingPlace)))
      throw Error('BUS_FAMILY_CONFIG_INVALID');
    const privateHubs = settings.hubs ?? [];
    const journeys = settings.journeys ?? [];
    privateHubs.forEach(validateHub);
    const hubs = [...HUBS, ...privateHubs];
    const hubIds = new Set(hubs.map(({ id }) => id));
    if (journeys.some(({ id, children }) => hubIds.has(id) || children.length !== 2
      || children.some(child => !hubs.find(hub => hub.id === child?.hubId)
        ?.decisionGroups.some(group => group.id === child.decisionGroupId))))
      throw Error('BUS_FAMILY_CONFIG_INVALID');
    const familyHubService = createHubService({ hubs, providerLoaders });
    const journeyService = journeys.length
      ? createJourneyService({ journeys, hubService: familyHubService }) : null;
    options.hubs = [
      ...privateHubs.map(({ id, label, selectorLabel }) => ({ id, label, selectorLabel, kind: 'hub' })),
      ...journeys.map(({ id, label, selectorLabel }) => ({ id, label, selectorLabel, kind: 'journey' }))
    ];
    options.destinationLabel = settings.destinationLabel;
    options.railDestinationLabel = settings.railDestinationLabel;
    family = { rail, commute, options, hubService: familyHubService, journeyService };
    return family;
  }
  return { service, hubService, composeFamily,
    staticStartupMs, positionStartupMs, position, shadowPosition };
  }
  let current = compose(assets);
  const schedule = env.BUS_SCHEDULE_BUCKET ? createScheduleReader({
    store,log,
    accept(provider, payload, ref) {
      if (provider === 'tokyu') {
        const snap = payload.snapshot;
        if (!Number.isFinite(snap?.fetchedAt) || snap.directions?.length !== TOKYU_HUB_DIRECTIONS.length)
          throw Error('SCHEDULE_TOKYU_INVALID');
        const directions = TOKYU_HUB_DIRECTIONS.map(query => {
          const row = snap.directions.find(d => d.query?.sourceId === query.sourceId);
          if (!row || JSON.stringify(row.query) !== JSON.stringify(query) ||
            Object.values(CALENDARS).some(calendar => !row.calendars?.[calendar]?.length
              || row.calendars[calendar].some((t,i,list)=>!Number.isInteger(t)||t<0||t>=86400||i>0&&t<=list[i-1])))
            throw Error('SCHEDULE_TOKYU_INVALID');
          return {...row,query};
        });
        if (sha(JSON.stringify([directions.map(d=>[d.query.sourceId,d.calendars]),payload.journey])) !== ref.sourceHash)
          throw Error('SCHEDULE_TOKYU_INVALID');
        payload = {...payload,snapshot:{...snap,directions}};
      } else {
        const artifact = provider === 'kawasaki' ? payload.p0 : payload.artifact;
        if (artifact?.sourceHash !== ref.sourceHash || artifact.sourceVersion !== ref.version
          || artifact.feedInfo.feed_end_date !== ref.endDate || effectiveAt(artifact.feedInfo.feed_start_date) > Date.now())
          throw Error('SCHEDULE_ARTIFACT_MISMATCH');
      }
      // An older durable snapshot with the exact same GTFS hash has the
      // same trips, but predates the destination-arrival field.
      if (provider === 'seibu') payload = { ...payload, artifact: normalizeSeibuDirectionIds(payload.artifact) };
      if (provider === 'seibu' && payload.artifact.sourceHash === bundledSeibu.sourceHash
        && !payload.artifact.directions[SEIBU_INBOUND_SOURCE]?.some(
          (row) => Number.isFinite(row.scheduledArrivalSeconds))) {
        payload = {...payload,artifact:bundledSeibu};
      }
      const next = {...assets,[provider]:payload};
      const composition = compose(next);
      assets = next; current = composition;
    }
  }) : null;
  let initialRead;
  async function beforeRead() {
    if (!schedule) return;
    const poll = schedule.poll();
    initialRead ??= Promise.race([poll, new Promise(resolve => setTimeout(resolve, 1200).unref())]);
    await initialRead;
  }
  const handler = createHttpHandler(() => current.service, { health: true,
    hubServiceFactory: () => current.hubService,
    authorizeFamily: createFamilyAuthorizer(env), beforeRead,
    async familyServices() {
      await beforeRead();
      const settings = await readFamilyConfig();
      if (!settings) return null;
      return current.composeFamily(settings);
    },
    scheduleStatus: () => schedule?.status(fallback) ?? null });
  const server = createNodeServer({ handler, env: config.env, measure: log });
  const {staticStartupMs,positionStartupMs,position,shadowPosition} = current;
  server.listen(config.port, config.host, () => log({ event: 'bus_startup', build: 'bus-static-refresh-v1',
    startupMs: performance.now() - started, staticStartupMs, positionStartupMs, positionStatus:position.status,
    positionIndex:position.stats, shadowPositionStatus:shadowPosition.status, staticVersion:p0.sourceVersion,
    seibuVersion:assets.seibu.artifact.sourceVersion, rssBytes: process.memoryUsage().rss, port: config.port }));
  const shutdown = () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 9000).unref();
  };
  process.once('SIGTERM', shutdown); process.once('SIGINT', shutdown);
  server.on('error', () => { log({ event: 'bus_startup_error', code: 'BUS_LISTEN_FAILED' }); process.exitCode = 1; });
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { start(); } catch { console.error('{"event":"bus_startup_error","code":"BUS_STARTUP_INVALID"}'); process.exitCode = 1; }
}
