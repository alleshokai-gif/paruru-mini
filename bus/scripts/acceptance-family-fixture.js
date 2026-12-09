// Synthetic family data for local acceptance. This module never reads deployment settings.
import family from '../test/family-config.fixture.json' with { type: 'json' };
import { createHomeBusLoader } from '../journey/home-bus-loader.js';
import { compareHomeRoutes } from '../journey/home-route.js';
import { listRailTrains } from '../rail/static-provider.js';
import { createCommuteRouteService } from '../rail/commute-route-service.js';
import { createHubService } from '../hub/service.js';
import { createJourneyService } from '../journey/service.js';

const { rail, commute, hubs, journeys, destinationLabel, railDestinationLabel } = family;
const { templates, transferMinutes, rushTransferMinutes, routes, artifacts, trainIdKey } = rail;
const sourceIds = new Set(Object.values(templates).flatMap(places => places.flatMap(place => place.sourceIds)));
const bus = (provider, queryId, boardingAt, extraMinutes = 0) => ({
  provider, queryId, tripId: queryId, routeLabel: '試験バス', departureAt: boardingAt + 180,
  estimatedArrival: boardingAt + (15 + extraMinutes) * 60, timingQuality: 'static_only',
  departureState: 'scheduled', recommendable: true
});
const loadBuses = createHomeBusLoader(Object.fromEntries([...sourceIds].map((sourceId, index) => {
  const [provider, queryId] = sourceId.split(':');
  return [sourceId, ({ boardingAt }) => [bus(provider, queryId, boardingAt, index)]];
})));
const hubService = createHubService({ hubs, providerLoaders: { seibu: () => ({ provider: 'seibu', arrivals: [] }) } });
const journeyService = createJourneyService({ journeys, hubService });

export const options = {
  journeys: rail.journeys,
  commutes: Object.entries(commute.modes).map(([id, { label }]) => ({ id, label })),
  hubs: [...hubs.map(({ id, label, selectorLabel }) => ({ id, label, selectorLabel })),
    ...journeys.map(({ id, label }) => ({ id, label, kind: 'journey' }))],
  destinationLabel, railDestinationLabel
};
export const fixtureNow = Date.parse('2026-09-28T18:00:00+09:00') / 1000;

export function trainChoices(journeyId, now = fixtureNow, page = 0) {
  if (!Object.hasOwn(artifacts, journeyId)) return { trains: [], sample: true };
  return { ...listRailTrains({ trainIdKey, artifact: artifacts[journeyId], routes, journeyId, now, page }), sample: true };
}

export function evaluate(journeyId, selectedTrain, now = fixtureNow) {
  return compareHomeRoutes({ journeyId, selectedTrain, templates, transferMinutes, rushTransferMinutes, loadBuses, now });
}

export function evaluateCommute(mode, now = fixtureNow) {
  const service = createCommuteRouteService({ config: commute, clock: () => now,
    loadBuses: ({ terminal, boardingAt }) => commute.terminals[terminal].buses.map(({ queryId }) =>
      bus('kawasaki', queryId, boardingAt)) });
  return service.hasMode(mode) ? service.evaluate(mode) : null;
}

export function fixtureBoard(path, id) {
  if (path === 'hub' && hubService.hasHub(id)) return hubService.getHub(id);
  if (path === 'journey' && journeyService.hasJourney(id)) return journeyService.getJourney(id);
  return null;
}
