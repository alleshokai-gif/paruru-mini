(function(root) {
  'use strict';

  // Phase 1 remains direct for Projects/Work. Phase 2 is an explicit,
  // session-scoped canary URL; the backend still enforces the configured
  // owner home/member boundary on every request.
  const phase2Canary = /(?:^|[?&])paluru_read_transport_phase2_canary=1(?:&|$)/
    .test(String(root.location && root.location.search || ''));
  const v3Preview = /(?:^|[?&])kaz_os_v3_preview=1(?:&|$)/
    .test(String(root.location && root.location.search || ''));
  root.PALURU_KAZ_OS_V3_PREVIEW_ENABLED = v3Preview;
  const stableBaseUrl = 'https://paluru-read-transport-v2-jwnmkrlyha-an.a.run.app';
  const phase2CanaryBaseUrl = 'https://phase2-canary-20260925---paluru-read-transport-v2-jwnmkrlyha-an.a.run.app';
  const v3PreviewBaseUrl = 'https://kaz-os-v3-shadow-preview-898497371682.asia-northeast1.run.app';
  root.PALURU_READ_TRANSPORT_V2_CONFIG = Object.freeze({
    mode: 'DIRECT_V2',
    baseUrl: phase2Canary ? phase2CanaryBaseUrl : stableBaseUrl,
    v3BaseUrl: v3PreviewBaseUrl,
    familySchedulesBaseUrl: 'https://family---kaz-os-v3-shadow-preview-jwnmkrlyha-an.a.run.app',
    canaryCapability: '',
    routeModes: Object.freeze({
      projects: 'DIRECT_V2',
      work: 'DIRECT_V2',
      today: phase2Canary ? 'DIRECT_V2' : 'GAS',
      inbox: 'DIRECT_V2',
      dashboardV3: 'DIRECT_V2',
      inboxV3: v3Preview ? 'DIRECT_V2' : 'GAS',
      developmentMetrics: 'DIRECT_V2',
      context: 'DIRECT_V2',
      aiEngine: 'DIRECT_V2',
      aiObservation: 'DIRECT_V2',
      overview: 'DIRECT_V2',
      autonomousWork: 'DIRECT_V2', autonomousReview: 'DIRECT_V2'
    })
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
