export function createHttpHandler(serviceFactory, { health = false, hubServiceFactory = null,
  familyServices = null, authorizeFamily = null,
  beforeRead = null, scheduleStatus = null } = {}) {
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      const origin = request.headers.get('Origin');
      const origins = String(env.ALLOWED_ORIGINS || '').split(',').map((v) => v.trim()).filter(Boolean);
      const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Vary': 'Origin' };
      const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers });
      if (origin && !origins.includes(origin)) return reply({ success: false, error: { code: 'BUS_ORIGIN_DENIED' } }, 403);
      if (origin) headers['Access-Control-Allow-Origin'] = origin;
      if (health && url.pathname === '/health' && !url.search) {
        if (request.method !== 'GET') return reply({ success: false, error: { code: 'BUS_METHOD_NOT_ALLOWED' } }, 405);
        return reply({ status: 'ok', service: 'paluru-bus-api' });
      }
      const arrivalsPath = url.pathname === '/api/bus/arrivals' && !url.search;
      const hubPath = url.pathname === '/api/bus/hub';
      const railTrainsPath = url.pathname === '/api/bus/trains';
      const homeRoutePath = url.pathname === '/api/bus/home-route';
      const commuteRoutePath = url.pathname === '/api/bus/commute-route';
      const familyHubPath = url.pathname === '/api/bus/family-hub';
      const familyJourneyPath = url.pathname === '/api/bus/family-journey';
      const familyLookup = familyHubPath || familyJourneyPath;
      const familyPath = railTrainsPath || homeRoutePath || commuteRoutePath || familyLookup;
      if (familyPath) {
        headers.Vary = 'Origin, Authorization';
        if (request.method === 'OPTIONS')
          return new Response(null, { status: 204, headers: { ...headers,
            'Access-Control-Allow-Methods': 'GET', 'Access-Control-Allow-Headers': 'Authorization',
            'Access-Control-Max-Age': '600' } });
        if (request.method !== 'GET') return reply({ success: false, error: { code: 'BUS_METHOD_NOT_ALLOWED' } }, 405);
        let status;
        try { status = await authorizeFamily?.(request) ?? 401; } catch { status = 503; }
        if (status !== 200) {
          const code = status === 401 ? 'BUS_AUTH_REQUIRED' : status === 403 ? 'BUS_MEMBER_REQUIRED' : 'BUS_NOT_CONFIGURED';
          return reply({ success: false, error: { code } }, status);
        }
      }
      const optionsQuery = homeRoutePath && url.search === '?options=1';
      const commuteMode = url.searchParams.get('mode');
      const commuteQuery = commuteRoutePath && [...url.searchParams.keys()].length === 1
        && /^[a-z][a-z0-9_-]{0,39}$/.test(commuteMode ?? '');
      const hubId = url.searchParams.get('id');
      const hubQuery = hubPath && [...url.searchParams.keys()].length === 1 && typeof hubId === 'string' && hubId.length > 0;
      const railKeys = [...url.searchParams.keys()];
      const familyId = url.searchParams.get('id');
      const familyQuery = familyLookup && railKeys.length === 1 && !!familyId;
      const stationId = url.searchParams.get('stationId');
      const stationHomeQuery = homeRoutePath && railKeys.length === 1
        && /^station_[a-z0-9_-]{1,40}$/.test(stationId ?? '');
      const schoolHomeQuery = homeRoutePath && railKeys.length === 2
        && url.searchParams.get('from') === 'school'
        && ['university', 'high_school'].includes(url.searchParams.get('journeyId'));
      const railQuery = (railTrainsPath || homeRoutePath)
        && railKeys.every((key) => ['journeyId', 'page', 'trainId'].includes(key))
        && railKeys.length === new Set(railKeys).size
        && ['university', 'high_school'].includes(url.searchParams.get('journeyId'))
        && (!railTrainsPath || !railKeys.includes('trainId'))
        && (!homeRoutePath || /^[a-zA-Z0-9:_-]{1,100}$/.test(url.searchParams.get('trainId') || ''))
        && (!railKeys.includes('page') || /^(?:0|-?[1-9]\d?)$/.test(url.searchParams.get('page'))
          && Math.abs(Number(url.searchParams.get('page'))) <= 50);
      if (!arrivalsPath && !hubQuery && !railQuery && !stationHomeQuery && !schoolHomeQuery && !commuteQuery && !optionsQuery && !familyQuery)
        return reply({ success: false, error: { code: 'BUS_NOT_FOUND' } }, 404);
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '600' } });
      if (request.method !== 'GET') return reply({ success: false, error: { code: 'BUS_METHOD_NOT_ALLOWED' } }, 405);
      if (!env.ODPT_ACCESS_TOKEN) return reply({ success: false, error: { code: 'BUS_NOT_CONFIGURED' } }, 503);
      try {
        if (familyPath) {
          const services = await familyServices?.();
          if (!services) return reply({ success: false, error: { code: 'BUS_NOT_CONFIGURED' } }, 503);
          if (optionsQuery) return reply(services.options);
          if (familyLookup) {
            const service = familyHubPath ? services.hubService : services.journeyService;
            const found = familyHubPath ? service?.hasHub(familyId) : service?.hasJourney(familyId);
            if (!found) return reply({ success: false, error: { code: 'BUS_NOT_FOUND' } }, 404);
            const data = familyHubPath ? await service.getHub(familyId) : await service.getJourney(familyId);
            const schedule = scheduleStatus?.();
            return reply(schedule ? { ...data, schedule } : data);
          }
          if (commuteQuery && services.commute.hasMode(commuteMode))
            return reply(await services.commute.evaluate(commuteMode));
          const railService = services.rail;
          const configuredStation = stationHomeQuery ? railService.stationForAlias(stationId) : null;
          if (configuredStation) return reply(await railService.evaluate({ stationId: configuredStation }));
          if (schoolHomeQuery) return reply(await railService.evaluate({
            journeyId: url.searchParams.get('journeyId'), from: 'school'
          }));
          if (railQuery) {
            const journeyId = url.searchParams.get('journeyId');
            const page = Number(url.searchParams.get('page') || 0);
            return reply(railTrainsPath
              ? await railService.getTrainChoices(journeyId, page)
              : await railService.evaluate({ journeyId, trainId: url.searchParams.get('trainId'), page }));
          }
          return reply({ success: false, error: { code: 'BUS_NOT_FOUND' } }, 404);
        }
        await beforeRead?.();
        const schedule = scheduleStatus?.();
        const withSchedule = body => schedule ? { ...body, schedule } : body;
        if (hubPath) {
          if (typeof hubServiceFactory !== 'function') return reply({ success: false, error: { code: 'BUS_NOT_FOUND' } }, 404);
          const hubService = hubServiceFactory(env);
          if (typeof hubService?.hasHub !== 'function' || !hubService.hasHub(hubId))
            return reply({ success: false, error: { code: 'BUS_NOT_FOUND' } }, 404);
          return reply(withSchedule(await hubService.getHub(hubId)));
        }
        return reply(withSchedule(await serviceFactory(env).getArrivals()));
      }
      catch { return reply({ success: false, error: { code: 'BUS_UNAVAILABLE' } }, 503); }
    }
  };
}
