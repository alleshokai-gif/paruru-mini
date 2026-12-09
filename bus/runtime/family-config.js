export function createFamilyConfigReader(store, objectKey, validate = () => {}) {
  if (!store || !/^private\/bus\/[a-zA-Z0-9_-]+\.json$/.test(objectKey ?? ''))
    return async () => null;
  let config, pending;
  return async () => {
    if (config) return config;
    pending ??= store.read(objectKey, 4 * 1024 * 1024).then(({ body }) => {
      if (!body) return null;
      const parsed = JSON.parse(body);
      if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.rail?.journeys)
        || !parsed.commute?.modes || !parsed.commute?.terminals
        || (parsed.hubs !== undefined && (!Array.isArray(parsed.hubs)
          || parsed.hubs.some(hub => !hub?.id || !hub.label || !Array.isArray(hub.decisionGroups)
            || !Array.isArray(hub.sources))))
        || (parsed.journeys !== undefined && (!Array.isArray(parsed.journeys)
          || parsed.journeys.some(journey => !journey?.id || !journey.label || !Array.isArray(journey.children)))))
        return null;
      validate(parsed);
      config = parsed;
      return config;
    }).catch(() => null).finally(() => { pending = null; });
    return pending;
  };
}
