import directions from './public-directions.json' with { type: 'json' };

// P0 composition only. These corridors describe public stops.
export const P0_QUERIES = Object.freeze(directions.map(f => Object.freeze({ ...f,
  type: 'favorite', label: `${f.from} → ${f.to}`,
  fromStopIds: Object.freeze([...f.fromStopIds]), toStopIds: Object.freeze([...f.toStopIds]),
  routeIds: Object.freeze([...f.routeIds]) })));
