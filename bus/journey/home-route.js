const fail = () => { throw Error('HOME_ROUTE_INPUT_INVALID'); };

const knownState = new Set(['scheduled', 'realtime', 'departure_pending', 'departure_overdue',
  'departure_uncertain', 'unknown']);
const uncertainty = new Set(['departure_uncertain', 'unknown']);
const validTime = (value) => Number.isFinite(value) && value >= 0;

export async function compareHomeRoutes({ journeyId, selectedTrain, stationId, templates, transferMinutes, rushTransferMinutes = {}, loadBuses, now } = {}) {
  const places = stationId
    ? Object.values(templates).flat().filter((place, index, all) =>
      place.stationId === stationId && all.findIndex((entry) => entry.placeId === place.placeId) === index)
    : templates[journeyId];
  if (!places?.length || (!stationId && !selectedTrain?.id) || !validTime(now) || typeof loadBuses !== 'function'
    || !transferMinutes || typeof transferMinutes !== 'object') fail();
  const stationTimes = selectedTrain?.effectiveStationTimes ?? selectedTrain?.stationTimes ?? selectedTrain?.arrivals;
  for (const place of places) {
    const stationTimeAt = stationId ? now : stationTimes?.[place.stationId], transfer = transferMinutes[place.placeId],
      rushTransfer = rushTransferMinutes[place.placeId] ?? transfer;
    if (!validTime(stationTimeAt) || !Number.isFinite(transfer) || !Number.isFinite(rushTransfer)
      || transfer < 0 || transfer > 60 || rushTransfer < 0 || rushTransfer > transfer) fail();
  }
  const tasks = places.map(async (place) => {
    const stationTimeAt = stationId ? now : stationTimes[place.stationId], transfer = transferMinutes[place.placeId],
      rushTransfer = rushTransferMinutes[place.placeId] ?? transfer;
    const stationTimeSource = stationId ? 'current_station' : selectedTrain.stationTimeSources?.[place.stationId] ?? 'arrival';
    // Never suggest a past bus. Load from the minimum viable transfer time so a
    // close-but-catchable bus remains visible instead of being erased by the
    // normal walking allowance.
    const transferBaseAt = Math.max(stationTimeAt, now);
    const boardingAt = transferBaseAt + rushTransfer * 60;
    const normalBoardingAt = transferBaseAt + transfer * 60;
    const loaded = await loadBuses({ placeId: place.placeId, boardingAt, sourceIds: place.sourceIds });
    const sourceStates = loaded?.sourceStates;
    if (!Array.isArray(loaded?.arrivals) || !sourceStates || typeof sourceStates !== 'object'
      || Array.isArray(sourceStates) || Object.keys(sourceStates).length !== place.sourceIds.length
      || place.sourceIds.some((id) => !['available', 'unavailable'].includes(sourceStates[id]))) fail();
    const unavailableSources = place.sourceIds.filter((id) => sourceStates[id] === 'unavailable');
    const options = loaded.arrivals.filter((bus) => {
      if (!place.sourceIds.includes(`${bus.provider}:${bus.queryId}`) || !validTime(bus.departureAt)
        || !knownState.has(bus.departureState) || bus.estimatedArrival !== null
          && !validTime(bus.estimatedArrival)
        || sourceStates[`${bus.provider}:${bus.queryId}`] !== 'available') fail();
      return bus.departureAt >= boardingAt;
    }).map((bus) => ({ placeId: place.placeId, stationId: place.stationId, stationLabel: place.label,
      railStationLabel: place.stationLabel ?? place.label, walkLabel: place.walkLabel ?? null,
      areaLabel: place.areaLabel ?? null,
      stationTimeAt, stationTimeSource,
      stationArrivalAt: stationTimeSource === 'arrival' ? stationTimeAt : null,
      railTimingQuality: selectedTrain?.railRealtimeState === 'confirmed_delay'
        && selectedTrain.delaySeconds > 0
        ? 'delay_projection' : 'static_only',
      railDelaySeconds: selectedTrain?.railRealtimeState === 'confirmed_delay'
        ? selectedTrain.delaySeconds : null,
      transferMinutes: transfer, rushTransferMinutes: rushTransfer, boardingAt, normalBoardingAt,
      transferMode: bus.departureAt < normalBoardingAt ? 'rush' : 'normal',
      provider: bus.provider, routeLabel: bus.routeLabel, tripId: bus.tripId,
      platform: bus.platform, departureAt: bus.departureAt, homeArrivalAt: bus.estimatedArrival,
      timingQuality: bus.timingQuality, departureState: bus.departureState,
      departureTimingQuality: Number.isFinite(bus.estimatedDeparture) ? 'realtime' : 'timetable',
      recommendable: bus.recommendable === true && !uncertainty.has(bus.departureState) }));
    return { options, unavailableSources };
  });
  const settled = await Promise.allSettled(tasks), options = [], unavailable = [], unavailableSources = [];
  for (let index = 0; index < settled.length; index++) {
    if (settled[index].status === 'fulfilled') {
      options.push(...settled[index].value.options);
      unavailableSources.push(...settled[index].value.unavailableSources);
      if (settled[index].value.unavailableSources.length === places[index].sourceIds.length)
        unavailable.push(places[index].placeId);
    } else {
      unavailable.push(places[index].placeId);
      unavailableSources.push(...places[index].sourceIds);
    }
  }
  const eligible = options.filter((option) => option.recommendable && validTime(option.homeArrivalAt)
    && option.homeArrivalAt >= option.departureAt);
  eligible.sort((a, b) => a.homeArrivalAt - b.homeArrivalAt
    || a.departureAt - b.departureAt || a.tripId.localeCompare(b.tripId));
  const fastest = eligible[0] ?? null, alternate = eligible.find((option) => option.stationId !== fastest?.stationId) ?? null;
  return Object.freeze({ journeyId: journeyId ?? null, selectedTrainId: selectedTrain?.id ?? null,
    ...(stationId ? { stationId } : {}),
    status: fastest ? unavailableSources.length ? 'partial' : 'available' : 'insufficient_data',
    fastest, alternate, differenceMinutes: fastest && alternate
      ? Math.round((alternate.homeArrivalAt - fastest.homeArrivalAt) / 60) : null,
    options, unavailablePlaces: unavailable, unavailableSources });
}
