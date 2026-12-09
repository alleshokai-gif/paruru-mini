export function createFamilyConfigReader(store, objectKey) {
  if (!store || !/^private\/bus\/[a-zA-Z0-9_-]+\.json$/.test(objectKey ?? ''))
    return async () => null;
  let config, pending;
  return async () => {
    if (config) return config;
    pending ??= store.read(objectKey, 4 * 1024 * 1024).then(({ body }) => {
      if (!body) return null;
      const parsed = JSON.parse(body);
      if (parsed?.schemaVersion !== 1 || !parsed.rail || !parsed.commute) return null;
      config = parsed;
      return config;
    }).catch(() => null).finally(() => { pending = null; });
    return pending;
  };
}
