(function(root) {
  'use strict';

  const MODES = Object.freeze({ GAS: 'GAS', DIRECT_V2: 'DIRECT_V2' });
  const ROUTES = Object.freeze({
    projects: Object.freeze({ key: 'projects', path: '/v2/read/projects', action: 'kazOs.projects.get' }),
    work: Object.freeze({ key: 'work', path: '/v2/read/work', action: 'kazOs.work.get' }),
    today: Object.freeze({ key: 'today', path: '/poc/read-v2/today', action: 'kazOs.today.get' }),
    inbox: Object.freeze({ key: 'inbox', path: '/poc/read-v2/inbox', action: 'kazOs.inbox.get' }),
    dashboardV3: Object.freeze({ key: 'dashboardV3', path: '/v3/dashboard', action: 'kazOs.v3.dashboard.get' }),
    inboxV3: Object.freeze({ key: 'inboxV3', path: '/v3/inbox', action: 'kazOs.v3.inbox.get' }),
    developmentMetrics: Object.freeze({ key: 'developmentMetrics', path: '/v3/development-metrics', action: 'kazOs.developmentMetrics.get' }),
    context: Object.freeze({ key: 'context', path: '/v2/read/context', action: 'kazOs.context.get' }),
    aiEngine: Object.freeze({ key: 'aiEngine', path: '/v2/read/ai-engine', action: 'kazOs.aiEngine.get' }),
    aiObservation: Object.freeze({ key: 'aiObservation', path: '/v2/ai-engine/progress', action: 'kazOs.progress.submit' }),
    aiProgressStatus: Object.freeze({ key: 'aiObservation', path: '/v2/ai-engine/progress/status', action: 'kazOs.progress.status' })
    ,overview: Object.freeze({key:'overview',path:'/v2/read/overview',action:'kazOs.overview.get'})
    ,routines: Object.freeze({key:'routines',path:'/v2/read/routines',action:'kazOs.routines.get'})
    ,autonomousWork: Object.freeze({key:'autonomousWork',path:'/v2/read/autonomous-work',action:'kazOs.autonomousWork.get'})
    ,autonomousReview: Object.freeze({key:'autonomousReview',path:'/v2/autonomous-work/review',action:'kazOs.autonomousWork.review'})
  });

  function codedError_(code, details) {
    const error = new Error(String(code || 'DIRECT_READ_FAILED'));
    error.code = String(code || 'DIRECT_READ_FAILED');
    const input = details && typeof details === 'object' ? details : {};
    if (Number.isFinite(Number(input.httpStatus))) error.httpStatus = Number(input.httpStatus);
    if (input.cause) error.cause = input.cause;
    if (input.transportClassification) error.transportClassification = String(input.transportClassification);
    return error;
  }

  function normalizeConfig_(input) {
    const source = input && typeof input === 'object' ? input : {};
    const mode = source.mode === MODES.DIRECT_V2 ? MODES.DIRECT_V2 : MODES.GAS;
    const baseUrl = String(source.baseUrl || '').replace(/\/+$/, '');
    const v3BaseUrl = String(source.v3BaseUrl || baseUrl).replace(/\/+$/, '');
    const canaryCapability = String(source.canaryCapability || '');
    if (mode === MODES.DIRECT_V2 && !/^https:\/\/[^/]+(?:\/[^?#]*)?$/.test(baseUrl)) {
      throw codedError_('DIRECT_READ_CONFIG_INVALID', { transportClassification: 'business' });
    }
    if (mode === MODES.DIRECT_V2 && !/^https:\/\/[^/]+(?:\/[^?#]*)?$/.test(v3BaseUrl)) {
      throw codedError_('DIRECT_READ_CONFIG_INVALID', { transportClassification: 'business' });
    }
    if (mode === MODES.DIRECT_V2 && canaryCapability
        && !/^[a-z][a-z0-9_.-]{2,79}$/.test(canaryCapability)) {
      throw codedError_('DIRECT_READ_CONFIG_INVALID', { transportClassification: 'business' });
    }
    const requestedRoutes = source.routeModes && typeof source.routeModes === 'object'
      ? source.routeModes : {};
    const routeModes = Object.freeze({
      projects: requestedRoutes.projects === MODES.GAS ? MODES.GAS : mode,
      work: requestedRoutes.work === MODES.GAS ? MODES.GAS : mode,
      today: requestedRoutes.today === MODES.DIRECT_V2 ? MODES.DIRECT_V2 : MODES.GAS,
      inbox: requestedRoutes.inbox === MODES.DIRECT_V2 ? MODES.DIRECT_V2 : MODES.GAS,
      dashboardV3: requestedRoutes.dashboardV3 === MODES.DIRECT_V2 ? MODES.DIRECT_V2 : MODES.GAS,
      inboxV3: requestedRoutes.inboxV3 === MODES.DIRECT_V2 ? MODES.DIRECT_V2 : MODES.GAS,
      developmentMetrics: requestedRoutes.developmentMetrics === MODES.DIRECT_V2 ? MODES.DIRECT_V2 : MODES.GAS,
      context: requestedRoutes.context === MODES.DIRECT_V2 ? MODES.DIRECT_V2 : MODES.GAS,
      aiEngine: requestedRoutes.aiEngine === MODES.DIRECT_V2 ? MODES.DIRECT_V2 : MODES.GAS,
      aiObservation: requestedRoutes.aiObservation === MODES.DIRECT_V2 ? MODES.DIRECT_V2 : MODES.GAS,
      routines: requestedRoutes.routines === MODES.DIRECT_V2 ? MODES.DIRECT_V2 : MODES.GAS,
      overview: requestedRoutes.overview === MODES.DIRECT_V2 ? MODES.DIRECT_V2 : MODES.GAS,
      autonomousWork: requestedRoutes.autonomousWork === MODES.DIRECT_V2 ? MODES.DIRECT_V2 : MODES.GAS,
      autonomousReview: requestedRoutes.autonomousReview === MODES.DIRECT_V2 ? MODES.DIRECT_V2 : MODES.GAS
    });
    return Object.freeze({ mode, baseUrl, v3BaseUrl, canaryCapability, routeModes });
  }

  function selectMode(input, membership, routeKey) {
    const config = normalizeConfig_(input);
    const context = membership && typeof membership === 'object' ? membership : {};
    const capabilities = Array.isArray(context.capabilities) ? context.capabilities : [];
    const selected = routeKey && Object.hasOwn(config.routeModes, routeKey)
      ? config.routeModes[routeKey] : config.mode;
    if (selected !== MODES.DIRECT_V2) return MODES.GAS;
    return context.role === 'admin'
      && (!config.canaryCapability || capabilities.includes(config.canaryCapability))
      ? MODES.DIRECT_V2 : MODES.GAS;
  }

  function validateSource_(value, sourceName) {
    const source = value && value.sources && value.sources[sourceName];
    const rows = value && value[sourceName];
    return value && value.mode === 'read_only'
      && value.fixture_only === false
      && source && source.status === 'ok' && source.complete === true
      && Array.isArray(rows);
  }

  function validateProjects_(value) {
    if (!validateSource_(value, 'projects')) throw codedError_('PROJECTS_CONTRACT_INVALID', { transportClassification: 'parse' });
    return value;
  }

  function validateWork_(value) {
    const writes = value && value.writes;
    if (!validateSource_(value, 'work_items') || !writes
        || writes.notion !== 0 || writes.calendar !== 0 || writes.context !== 0) {
      throw codedError_('WORK_CONTRACT_INVALID', { transportClassification: 'parse' });
    }
    return value;
  }

  function zeroWrites_(value) {
    const writes = value && value.writes;
    return writes && writes.notion === 0 && writes.calendar === 0 && writes.context === 0;
  }

  function healthySource_(value) {
    return value && value.status === 'ok' && value.complete === true
      && typeof value.source_revision === 'string' && value.source_revision;
  }

  function validTodaySelection_(value, maxItems) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
        || Object.keys(value).sort().join(',') !== 'basis,items,kind'
        || !['none', 'single', 'multiple'].includes(value.kind)
        || !Array.isArray(value.items) || value.items.length > maxItems
        || !value.items.every(item => item && typeof item === 'object' && !Array.isArray(item))
        || !Array.isArray(value.basis) || value.basis.length > 8
        || !value.basis.every(reason => typeof reason === 'string' && reason.length <= 80)) {
      return false;
    }
    if ((value.kind === 'none') !== (value.items.length === 0)) return false;
    if (value.kind === 'single' && value.items.length !== 1) return false;
    return value.kind !== 'multiple' || value.items.length >= 2;
  }

  function validateToday_(value) {
    const sources = value && value.sources;
    const today = value && value.today;
    if (!value || value.schema_version !== 'kaz-today-plan-v1'
        || value.origin !== 'real_operational_sources' || value.mode !== 'read_only'
        || value.fixture_only !== false || !zeroWrites_(value)
        || !healthySource_(sources && sources.work_items)
        || !healthySource_(sources && sources.calendar)
        || !today || !validTodaySelection_(today.now, 100)
        || !validTodaySelection_(today.next, 2)
        || !Array.isArray(today.waiting) || !Array.isArray(today.availability)
        || !today.calendar_state || !Array.isArray(today.calendar_state.unknown)) {
      throw codedError_('TODAY_CONTRACT_INVALID', { transportClassification: 'parse' });
    }
    return value;
  }

  function validateContext_(value) {
    const totals = value && value.totals;
    const source = value && value.source;
    const writes = value && value.writes;
    const required = ['raw','raw_hold','decision_candidate','pain_point','lesson','experience','core_candidate'];
    if (!value || value.schema_version !== 'kaz-context-observatory-v1'
        || value.mode !== 'read_only'
        || !totals || required.some(key => !Number.isInteger(totals[key]) || totals[key] < 0)
        || !Array.isArray(value.by_topic) || value.by_topic.length > 20
        || !Array.isArray(value.by_route) || value.by_route.length > 20
        || !Array.isArray(value.recent) || value.recent.length > 20
        || value.recent.some(item => !item || typeof item.text !== 'string' || item.text.length > 280)
        || !source || source.status !== 'ok' || source.complete !== true
        || typeof source.source_revision !== 'string' || !source.source_revision
        || !writes || writes.raw !== 0 || writes.intermediate !== 0 || writes.canonical !== 0
        || writes.notion !== 0 || writes.calendar !== 0) {
      throw codedError_('CONTEXT_OBSERVATORY_CONTRACT_INVALID', { transportClassification: 'parse' });
    }
    return value;
  }

  function validateDevelopmentMetrics_(value) {
    if (!value || !['kaz-development-metrics-view-0.1', 'kaz-development-metrics-view-0.2', 'kaz-development-metrics-view-0.3', 'kaz-development-metrics-view-0.4'].includes(value.schema_version)
        || !value.totals || typeof value.totals !== 'object'
        || !Array.isArray(value.sessions) || value.sessions.length > 30
        || !value.api_ledger || value.api_ledger.status !== 'unknown'
        || (value.schema_version === 'kaz-development-metrics-view-0.3'
          && !Array.isArray(value.context_comparison))
        || (value.schema_version === 'kaz-development-metrics-view-0.4'
          && (!Array.isArray(value.context_comparison) || !Array.isArray(value.tasks))))
      throw codedError_('DEVELOPMENT_METRICS_RESPONSE_INVALID', { transportClassification: 'parse' });
    return value;
  }

  function validateInbox_(value) {
    const sources = value && value.sources;
    const sourceKeys = ['inbox', 'projects', 'tasks', 'calendar', 'resolution'];
    if (!value || value.schema_version !== 'kaz-secretary-inbox-0.1'
        || value.origin !== 'real_operational_sources'
        || !['read_only_display', 'controlled_proposal'].includes(value.mode)
        || value.fixture_only !== false || value.fixture_fallback !== false
        || !zeroWrites_(value) || !sources
        || sourceKeys.some(key => !healthySource_(sources[key]))
        || !Array.isArray(value.projects) || value.projects.length > 20
        || !Array.isArray(value.work_items) || value.work_items.length > 50
        || !Array.isArray(value.calendar_events) || value.calendar_events.length > 200
        || !Array.isArray(value.inbox_items) || value.inbox_items.length > 30
        || value.inbox_items.some(item => !item || item.owner !== 'kaz'
          || item.decision_requested !== true || item.decision_status !== 'pending'
          || item.write_allowed !== false || typeof item.question_revision !== 'string'
          || !item.source_revision_references || !item.answer_contract
          || item.answer_contract.question_revision !== item.question_revision
          || (item.kind === 'generic_candidate_review'
            && !validCandidateReview_(item, value.sources)))) {
      throw codedError_('INBOX_CONTRACT_INVALID', { transportClassification: 'parse' });
    }
    return value;
  }

  function validateAiEngine_(value) {
    const features = new Set(['daily_planner', 'check_in', 'night_review',
      'gardener', 'feedback', 'capa']);
    const codes = {
      daily_planner: ['FOCUS_REVIEW', 'BLOCKER_REVIEW', 'NO_ADVICE'],
      check_in: ['REPLAN_REVIEW', 'PROGRESS_REVIEW', 'NEEDS_INPUT', 'NO_ADVICE'],
      night_review: ['CARRY_FORWARD_REVIEW', 'LESSON_REVIEW', 'NO_ADVICE'],
      gardener: ['DUPLICATE_REVIEW', 'CONFLICT_REVIEW', 'NO_ADVICE'],
      feedback: ['CONTEXT_GAP_REVIEW', 'WORKFLOW_REVIEW', 'NO_ADVICE'],
      capa: ['RECURRENCE_REVIEW', 'EFFECTIVENESS_REVIEW', 'NO_ADVICE']
    };
    const rows = value && value.judgments;
    if (!value || value.schema_version !== 'kaz-ai-engine-shadow-day-v1'
        || value.raw_payload_stored !== false
        || !/^\d{4}-\d{2}-\d{2}$/.test(String(value.day || ''))
        || !Array.isArray(rows) || rows.length > 60
        || rows.some(row => !row || row.schema_version !== 'kaz-ai-engine-judgment-v1'
          || !features.has(row.feature) || !codes[row.feature].includes(row.judgment)
          || row.auto_apply_allowed !== false || row.raw_payload_stored !== false
          || Object.keys(row).sort().join(',') !== [
            'as_of', 'auto_apply_allowed', 'confidence', 'cost_basis', 'cost_usd',
            'evidence', 'feature', 'input_tokens', 'judgment', 'judgment_id',
            'latency_ms', 'model', 'output_tokens', 'raw_payload_stored',
            'schema_version', 'status',
            ...(Object.prototype.hasOwnProperty.call(row, 'reason') ? ['reason'] : []),
            ...(Object.prototype.hasOwnProperty.call(row, 'recommendation') ? ['recommendation'] : [])].sort().join(',')
          || (Object.prototype.hasOwnProperty.call(row, 'reason')
            && (typeof row.reason !== 'string' || row.reason.length > 1000))
          || (Object.prototype.hasOwnProperty.call(row, 'recommendation')
            && row.recommendation !== null
            && (!row.recommendation || typeof row.recommendation !== 'object'
              || Object.keys(row.recommendation).sort().join(',')
                !== 'action_origin,estimate_min,first_step,reason'
                && !(root.KazWorkTimeFit?.validateProposal(row.recommendation)
                  && Object.hasOwn(row.recommendation, 'estimate_origin'))
              || typeof row.recommendation.first_step !== 'string'
              || row.recommendation.first_step.length > 300
              || !['work_record', 'ai_generated'].includes(row.recommendation.action_origin)
              || typeof row.recommendation.reason !== 'string'
              || row.recommendation.reason.length > 500
              || (row.recommendation.estimate_min !== null
                && (!Number.isInteger(row.recommendation.estimate_min)
                  || row.recommendation.estimate_min < 1
                  || row.recommendation.estimate_min > 1440))
              || row.feature !== 'daily_planner'))
          || !['review_pending', 'no_advice'].includes(row.status)
          || typeof row.confidence !== 'number' || row.confidence < 0
          || row.confidence > 1 || !Number.isFinite(Date.parse(row.as_of))
          || !/^[a-f0-9]{64}$/.test(String(row.judgment_id || '')))) {
      throw codedError_('AI_ENGINE_CONTRACT_INVALID', { transportClassification: 'parse' });
    }
    return value;
  }

  function validateSnapshotV3_(value, schema, sections) {
    const sourceKeys = ['projects', 'work', 'capa', 'calendar', 'work_busy',
      'decision_ledger', 'gardener', 'today', 'inbox'];
    const humanKinds = new Set(['human_review', 'acceptance', 'blocker_decision',
      'idea_triage', 'context_candidate', 'classification_required',
      'conflict_resolution', 'stale_state_confirmation', 'calendar_event_impact',
      'calendar_partial_window', 'calendar_impact_triage', 'calendar_event_selection',
      'CONTEXT_CANDIDATE', 'CONFLICT_RESOLUTION',
      'GARDENER_IMPROVEMENT', 'GARDENER_CONTROLLED_APPLY',
      'GARDENER_APPLIED_CHANGE', 'GARDENER_PULL_REQUEST',
      'today_focus', 'daily_estimate', 'generic_candidate_review']);
    if (!value || value.schema_version !== schema
        || !['CURRENT', 'STALE', 'DEGRADED'].includes(value.status)
        || !Number.isFinite(Date.parse(value.generated_at))
        || !value.sources || sourceKeys.some(key => {
          const item = value.sources[key];
          return !item || !['current', 'stale', 'failed', 'not_connected'].includes(item.status)
            || (item.status === 'current' && (!Number.isFinite(Date.parse(item.updated_at))
              || (item.valid_until !== null && !Number.isFinite(Date.parse(item.valid_until)))
              || typeof item.revision !== 'string'
              || !item.revision));
        })
        || sections.some(key => !Array.isArray(value[key]))) {
      throw codedError_('V3_SNAPSHOT_CONTRACT_INVALID', { transportClassification: 'parse' });
    }
    if (schema === 'kaz-os-dashboard-v3') {
      const today = value.today;
      if (!today || ['now', 'next', 'scheduled', 'kaz_free_windows', 'company_free_windows',
        'personal_free_windows', 'waiting', 'confirmations'].some(key => !Array.isArray(today[key])
          || today[key].length > 200)
          || today.confirmations.length > 30
          || today.confirmations.some(item => !item || !humanKinds.has(item.kind)
            || item.decision_status !== 'pending')
          || ['kaz_free_windows', 'company_free_windows', 'personal_free_windows'].some(key =>
            today[key].some(window => !window
              || typeof window.start !== 'string' || !Number.isFinite(Date.parse(window.start))
              || typeof window.end !== 'string' || !Number.isFinite(Date.parse(window.end))
              || Date.parse(window.start) >= Date.parse(window.end)
              || !Number.isInteger(window.duration_min) || window.duration_min <= 0
              || !Array.isArray(window.suggestions) || window.suggestions.length > 3
              || (key === 'kaz_free_windows' && (!window.constraints
                || typeof window.constraints !== 'object' || Array.isArray(window.constraints)
                || Object.keys(window.constraints).sort().join(',') !== 'company_busy,personal_busy'
                || ['company_busy', 'personal_busy'].some(source =>
                  typeof window.constraints[source] !== 'string'
                  || !window.constraints[source])))
              || window.suggestions.some(item => !item || typeof item.title !== 'string'
                || !Number.isInteger(item.estimate_min) || item.estimate_min <= 0
                || item.estimate_min > window.duration_min)))) {
        throw codedError_('V3_SNAPSHOT_CONTRACT_INVALID', { transportClassification: 'parse' });
      }
    } else if (value.inbox_items.length > 30 || value.inbox_items.some(item =>
      !item || !humanKinds.has(item.kind) || item.decision_status !== 'pending')) {
      throw codedError_('V3_SNAPSHOT_CONTRACT_INVALID', { transportClassification: 'parse' });
    }
    return value;
  }

  function validCandidateReview_(item, sources) {
    if (item.contract !== 'generic-candidate-review-0.1'
        || !/^question-sha256:[a-f0-9]{64}$/.test(item.question_revision)
        || !Array.isArray(item.answer_contract.choices)
        || item.answer_contract.choices.map(choice => choice?.value).join(',')
          !== 'CONTEXT,WORK,PROJECT,HOLD,REJECT,MERGE'
        || item.entity_ref !== item.candidate_ref) return false;
    const paluru = /^paluru-inbox:\/\//i.test(String(item.candidate_ref || ''));
    const source = sources[paluru ? 'paluru_candidates' : 'github_candidates'];
    if (!source || source.status !== 'ok' || source.complete !== true
        || typeof source.source_revision !== 'string' || !source.source_revision) return false;
    if (paluru) {
      const ref = /^paluru-inbox:\/\/([0-9a-f-]{36})@sha256:([a-f0-9]{64})$/i.exec(item.candidate_ref);
      const revision = /^paluru-inbox-sha256:([a-f0-9]{64})$/.exec(item.candidate_revision);
      return !!ref && !!revision && ref[1] === ref[1].toLowerCase()
        && ref[2] === revision[1] && source.source_revision.startsWith('paluru-inbox-source-sha256:');
    }
    const revision = /^([a-f0-9]{40}):([a-f0-9]{40})$/.exec(item.candidate_revision);
    return !!revision && source.source_revision === revision[1]
      && /^github:\/\/.+\/inbox\/.+\.md@[a-f0-9]{40}$/.test(item.candidate_ref);
  }

  function parseTiming_(value) {
    const result = {};
    String(value || '').split(',').forEach(function(part) {
      const match = /^\s*([a-z]+);dur=([0-9]+(?:\.[0-9]+)?)\s*$/.exec(part);
      if (match) result[match[1]] = Math.max(0, Number(match[2]));
    });
    return result;
  }

  function retryable_(error) {
    if (!error) return false;
    if (error.code === 'AUTH_ENVELOPE_TIMEOUT') return true;
    if (Number.isFinite(error.httpStatus)) return error.httpStatus >= 500;
    const name = String(error.name || error.cause && error.cause.name || '');
    return name === 'AbortError' || error instanceof TypeError || error.cause instanceof TypeError;
  }

  function getAuthEnvelopeWithTimeout_(getAuthEnvelope, timeoutMs) {
    let timer = null;
    const authPromise = Promise.resolve().then(function() { return getAuthEnvelope(false); });
    const timeoutPromise = new Promise(function(resolve, reject) {
      timer = setTimeout(function() {
        reject(codedError_('AUTH_ENVELOPE_TIMEOUT', { transportClassification: 'timeout' }));
      }, timeoutMs);
    });
    return Promise.race([authPromise, timeoutPromise]).finally(function() {
      if (timer !== null) clearTimeout(timer);
    });
  }

  function create(options) {
    const source = options && typeof options === 'object' ? options : {};
    const config = normalizeConfig_(source.config);
    const fetchImpl = source.fetchImpl || root.fetch;
    const getAuthEnvelope = source.getAuthEnvelope;
    const diagnostics = source.diagnostics || null;
    const timeoutMs = Number(source.timeoutMs);
    const retryDelayMs = Number(source.retryDelayMs);
    if (typeof fetchImpl !== 'function' || typeof getAuthEnvelope !== 'function'
        || !Number.isInteger(timeoutMs) || timeoutMs <= 0
        || !Number.isInteger(retryDelayMs) || retryDelayMs < 0) {
      throw codedError_('DIRECT_READ_CONFIG_INVALID', { transportClassification: 'business' });
    }

    async function read_(route, validator, suppliedRequestId) {
      if (config.mode !== MODES.DIRECT_V2 || config.routeModes[route.key] !== MODES.DIRECT_V2) {
        throw codedError_('DIRECT_READ_NOT_SELECTED', { transportClassification: 'business' });
      }
      const requestId = String(suppliedRequestId || (diagnostics && diagnostics.requestId ? diagnostics.requestId() : ''));
      if (!requestId) throw codedError_('DIRECT_READ_REQUEST_ID_UNAVAILABLE', { transportClassification: 'business' });
      const diagnostic = diagnostics && diagnostics.start
        ? diagnostics.start('kaz_read', route.action, requestId)
        : null;
      let lastError = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const startedAt = Date.now();
        let controller = null;
        let timer = null;
        let stage = 'AUTHENTICATION';
        try {
          const auth = await getAuthEnvelopeWithTimeout_(getAuthEnvelope, timeoutMs);
          const token = String(auth && auth.provider === 'firebase' && auth.idToken || '');
          if (!token) throw codedError_('AUTHENTICATION_REQUIRED', { transportClassification: 'business' });
          stage = 'HTTP_REQUEST';
          controller = new AbortController();
          timer = setTimeout(function() { controller.abort(); }, timeoutMs);
          const baseUrl = route.key === 'dashboardV3' || route.key === 'inboxV3' || route.key === 'developmentMetrics'
            || route.key === 'aiEngine' || route.key === 'autonomousWork' || route.key === 'overview'
            || route.key === 'routines'
            ? config.v3BaseUrl : config.baseUrl;
          const response = await fetchImpl(baseUrl + route.path, {
            method: 'GET',
            cache: 'no-store',
            redirect: 'error',
            headers: {
              Authorization: 'Bearer ' + token,
              'X-Paluru-Request-Id': requestId
            },
            signal: controller.signal
          });
          stage = 'HTTP_RESPONSE';
          const timings = parseTiming_(response.headers && response.headers.get('Server-Timing'));
          if (!response.ok) {
            let code = response.status === 401 ? 'AUTHENTICATION_REQUIRED'
              : response.status === 403 ? 'FORBIDDEN' : 'DIRECT_READ_FAILED';
            try {
              const body = await response.clone().json();
              if (body && body.error && /^[A-Z0-9_]{1,80}$/.test(String(body.error.code || ''))) code = body.error.code;
            } catch (_) {}
            throw codedError_(code, { httpStatus: response.status, transportClassification: 'http' });
          }
          let value;
          stage = 'JSON_PARSE';
          try { value = await response.json(); }
          catch (cause) { throw codedError_('DIRECT_READ_RESPONSE_INVALID', { httpStatus: response.status, cause, transportClassification: 'parse' }); }
          stage = 'CONTRACT_VALIDATION';
          value = validator(value);
          stage = 'COMPLETE';
          if (diagnostics && diagnostics.record) diagnostics.record(diagnostic, {
            attempt: attempt + 1,
            elapsedMs: Date.now() - startedAt,
            classification: 'none',
            httpStatus: response.status,
            backendStage: 'DIRECT_COMPLETE',
            transportType: MODES.DIRECT_V2,
            serverTotalMs: timings.total,
            firebaseVerifyMs: timings.firebase,
            actorResolveMs: timings.actor,
            upstreamMs: timings.upstream,
            serializeMs: timings.serialize,
            outcome: 'success'
          });
          return value;
        } catch (error) {
          lastError = error instanceof Error ? error : codedError_('DIRECT_READ_FAILED', { transportClassification: 'unknown' });
          const shouldRetry = attempt === 0 && retryable_(lastError);
          if (diagnostics && diagnostics.record) diagnostics.record(diagnostic, {
            attempt: attempt + 1,
            elapsedMs: Date.now() - startedAt,
            classification: diagnostics.classifyError ? diagnostics.classifyError(lastError) : 'unknown',
            httpStatus: Number.isFinite(lastError.httpStatus) ? lastError.httpStatus : null,
            backendStage: `DIRECT_${stage}`,
            transportType: MODES.DIRECT_V2,
            outcome: shouldRetry ? 'retry' : 'unresolved',
            errorCode: lastError.code || null
          });
          if (!shouldRetry) throw lastError;
          await new Promise(function(resolve) { setTimeout(resolve, retryDelayMs); });
        } finally {
          if (timer !== null) clearTimeout(timer);
        }
      }
      throw lastError || codedError_('DIRECT_READ_FAILED', { transportClassification: 'unknown' });
    }

    async function submitObservation_(payload) {
      if (config.mode !== MODES.DIRECT_V2 || config.routeModes.aiObservation !== MODES.DIRECT_V2)
        throw codedError_('AI_OBSERVATION_NOT_SELECTED');
      if (!payload || !['check_in', 'night_review'].includes(payload.feature)
          || typeof payload.work_id !== 'string' || typeof payload.observed_at !== 'string'
          || typeof payload.note !== 'string' || payload.note.length > 300
          || !({ check_in: ['on_track', 'delayed', 'blocked', 'done'],
            night_review: ['carry_forward'] }[payload.feature] || []).includes(payload.action))
        throw codedError_('AI_PROGRESS_INVALID');
      const requestId = String(diagnostics && diagnostics.requestId ? diagnostics.requestId() : '');
      if (!requestId) throw codedError_('DIRECT_READ_REQUEST_ID_UNAVAILABLE');
      const auth = await getAuthEnvelopeWithTimeout_(getAuthEnvelope, timeoutMs);
      const token = String(auth && auth.provider === 'firebase' && auth.idToken || '');
      if (!token) throw codedError_('AUTHENTICATION_REQUIRED');
      const controller = new AbortController();
      const timer = setTimeout(function() { controller.abort(); }, timeoutMs);
      try {
        // Deliberately no retry: a timeout may follow a durable save or Job run.
        const response = await fetchImpl(config.v3BaseUrl + ROUTES.aiObservation.path, {
          method: 'POST', cache: 'no-store', redirect: 'error',
          headers: { Authorization: 'Bearer ' + token,
            'X-Paluru-Request-Id': requestId, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload), signal: controller.signal
        });
        if (!response.ok) {
          let code = 'AI_PROGRESS_UNAVAILABLE';
          try {
            const body = await response.clone().json();
            if (/^[A-Z0-9_]{1,80}$/.test(String(body?.error?.code || ''))) code = body.error.code;
          } catch (_) {}
          throw codedError_(code, { httpStatus: response.status });
        }
        const value = await response.json();
        if (!value || value.schema_version !== 'kaz-ai-engine-progress-receipt-v1'
              || value.feature !== payload.feature || value.action !== payload.action
              || !['saved', 'already_saved'].includes(value.status)
              || value.work_updated !== ['done', 'carry_forward'].includes(payload.action)
              || value.provider_calls !== 0
              || value.raw_payload_stored !== false)
            throw codedError_('AI_PROGRESS_RECEIPT_INVALID');
        return value;
      } catch (error) {
        if (error?.code) throw error;
        throw codedError_('AI_PROGRESS_RESULT_UNKNOWN');
      } finally {
        clearTimeout(timer);
      }
    }

    async function progressStatus_(payload) {
      if (config.mode !== MODES.DIRECT_V2 || config.routeModes.aiObservation !== MODES.DIRECT_V2)
        throw codedError_('AI_OBSERVATION_NOT_SELECTED');
      if (!payload || !['check_in', 'night_review'].includes(payload.feature)
          || typeof payload.work_id !== 'string' || typeof payload.observed_at !== 'string'
          || Object.keys(payload).some(key => !['feature', 'work_id', 'observed_at', 'action'].includes(key))
          || !({ check_in: ['on_track', 'delayed', 'blocked', 'done'],
            night_review: ['carry_forward'] }[payload.feature] || []).includes(payload.action))
        throw codedError_('AI_PROGRESS_STATUS_INVALID');
      const requestId = String(diagnostics && diagnostics.requestId ? diagnostics.requestId() : '');
      if (!requestId) throw codedError_('DIRECT_READ_REQUEST_ID_UNAVAILABLE');
      const auth = await getAuthEnvelopeWithTimeout_(getAuthEnvelope, timeoutMs);
      const token = String(auth && auth.provider === 'firebase' && auth.idToken || '');
      if (!token) throw codedError_('AUTHENTICATION_REQUIRED');
      const controller = new AbortController();
      const timer = setTimeout(function() { controller.abort(); }, timeoutMs);
      try {
        const response = await fetchImpl(config.v3BaseUrl + ROUTES.aiProgressStatus.path, {
          method: 'POST', cache: 'no-store', redirect: 'error',
          headers: { Authorization: 'Bearer ' + token,
            'X-Paluru-Request-Id': requestId, 'Content-Type': 'application/json' },
          body: JSON.stringify({ feature: payload.feature, work_id: payload.work_id,
            action: payload.action, observed_at: payload.observed_at }), signal: controller.signal
        });
        if (!response.ok) {
          let code = 'AI_PROGRESS_STATUS_UNAVAILABLE';
          try {
            const body = await response.clone().json();
            if (/^[A-Z0-9_]{1,80}$/.test(String(body?.error?.code || ''))) code = body.error.code;
          } catch (_) {}
          throw codedError_(code, { httpStatus: response.status });
        }
        const value = await response.json();
        if (!value || value.schema_version !== 'kaz-ai-engine-work-progress-status-v1'
            || value.feature !== payload.feature || value.action !== payload.action
            || !['saved', 'not_recorded', 'unknown'].includes(value.status)
            || value.work_updated !== (value.status === 'saved'
              && ['done', 'carry_forward'].includes(payload.action))
            || value.provider_calls !== 0 || value.raw_payload_stored !== false
            || (Object.hasOwn(value, 'observed_at') && (value.status === 'saved'
              ? !Number.isFinite(Date.parse(value.observed_at))
                || new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Tokyo'}).format(new Date(value.observed_at))
                  !== new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Tokyo'}).format(new Date(payload.observed_at))
              : value.observed_at !== null)))
          throw codedError_('AI_PROGRESS_STATUS_RECEIPT_INVALID');
        return value;
      } catch (error) {
        if (error?.code) throw error;
        throw codedError_('AI_PROGRESS_STATUS_UNAVAILABLE');
      } finally {
        clearTimeout(timer);
      }
    }

    async function autonomousReview_(payload) {
      if(config.mode!==MODES.DIRECT_V2||config.routeModes.autonomousReview!==MODES.DIRECT_V2)
        throw codedError_('FORBIDDEN');
      if(!payload||Object.keys(payload).sort().join(',')!=='decision,observed_at,run_id,work_id'
        ||!/^[a-f0-9]{64}$/.test(payload.run_id)||typeof payload.work_id!=='string'
        ||!['approve','changes_requested','defer','reject'].includes(payload.decision)
        ||!Number.isFinite(Date.parse(payload.observed_at)))throw codedError_('AUTONOMOUS_REVIEW_INPUT_INVALID');
      const auth=await getAuthEnvelopeWithTimeout_(getAuthEnvelope,timeoutMs);
      if(auth?.provider!=='firebase'||!auth.idToken)throw codedError_('AUTHENTICATION_REQUIRED');
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
      try{
        const response=await fetchImpl(config.v3BaseUrl+ROUTES.autonomousReview.path,{
          method:'POST',cache:'no-store',redirect:'error',signal:controller.signal,
          headers:{Authorization:'Bearer '+auth.idToken,'Content-Type':'application/json',
            'X-Paluru-Request-Id':String(diagnostics?.requestId?.()||'')},body:JSON.stringify(payload)});
        if(!response.ok)throw codedError_('AUTONOMOUS_REVIEW_RESULT_UNKNOWN');
        const value=await response.json();
        if(value?.schema_version!=='kaz-autonomous-review-receipt-v1'
          ||!['saved','already_saved'].includes(value.status)||value.decision!==payload.decision
          ||value.auto_apply_allowed!==false||value.canonical_writes!==0||value.provider_calls!==0)
          throw codedError_('AUTONOMOUS_REVIEW_RESULT_UNKNOWN');
        return value;
      }catch(error){throw error?.code?error:codedError_('AUTONOMOUS_REVIEW_RESULT_UNKNOWN');}
      finally{clearTimeout(timer);}
    }
    return Object.freeze({
      mode: config.mode,
      projects: function() { return read_(ROUTES.projects, validateProjects_); },
      work: function() { return read_(ROUTES.work, validateWork_); },
      today: function() { return read_(ROUTES.today, validateToday_); },
      inbox: function(options) { return read_(ROUTES.inbox, validateInbox_, options && options.requestId); },
      dashboardV3: function() { return read_(ROUTES.dashboardV3,
        value => validateSnapshotV3_(value, 'kaz-os-dashboard-v3', ['work', 'projects', 'capa'])); },
      inboxV3: function() { return read_(ROUTES.inboxV3,
        value => validateSnapshotV3_(value, 'kaz-os-inbox-v3', ['inbox_items'])); },
      developmentMetrics: function() { return read_(ROUTES.developmentMetrics, validateDevelopmentMetrics_); },
      context: function() { return read_(ROUTES.context, validateContext_); },
      aiEngine: function() { return read_(ROUTES.aiEngine, validateAiEngine_); },
      aiObservation: submitObservation_,
      aiProgressStatus: progressStatus_,
      overview: function(){return read_(ROUTES.overview,value=>{
        if(!root.KazOverview)throw codedError_('OVERVIEW_CONTRACT_INVALID');
        return root.KazOverview.validate(value);
      });},
      routines: function(){return read_(ROUTES.routines,value=>{
        if(!root.PALURUAiRoutines)throw codedError_('ROUTINES_CONTRACT_INVALID');
        return root.PALURUAiRoutines.validate(value);
      });},
      autonomousWork: function(){return read_(ROUTES.autonomousWork,value=>{
        if(!root.KazAutonomousWork)throw codedError_('AUTONOMOUS_CONTRACT_INVALID');
        return root.KazAutonomousWork.validate(value);
      });},
      autonomousReview: autonomousReview_
    });
  }

  root.PALURUReadTransportV2 = Object.freeze({ MODES, ROUTES, selectMode, create });
})(typeof globalThis !== 'undefined' ? globalThis : this);
