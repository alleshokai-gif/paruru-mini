(function(root) {
  'use strict';
  const labels = { audit: '依頼受付', requests: '依頼状況', operations: '運用記録',
    work: 'やること', incidents: '問題記録', activity: '活動記録', executions: '実行記録' };
  const requestLabels = { unreceived: '未受領', running: '実行中',
    reported: '報告済み（24時間）', stalled: '滞留' };
  const phoneOwnerPreviewCount = 2;
  const shape = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === [...keys].sort().join(',');
  const integer = value => Number.isSafeInteger(value) && value >= 0;
  const count = value => value === null || integer(value);
  const iso = value => {
    if (typeof value !== 'string'
        || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
        || !Number.isFinite(Date.parse(value))) return false;
    const [year, month, day] = value.slice(0, 10).split('-').map(Number);
    return day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
  };
  const timestamp = value => value === null || iso(value);
  const safeUrl = value => {
    if (value === null) return true;
    if (typeof value !== 'string' || !value.startsWith('https://')) return false;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password && !url.port
        && (url.hostname === 'github.com'
          || (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.slack\.com$/.test(url.hostname)
            && url.pathname.startsWith('/archives/')));
    } catch (_) { return false; }
  };
  const rows = (items, total, check) => Array.isArray(items) && items.length <= 5
    && (total === null || total >= items.length) && items.every(check);
  function validate(value) {
    const owner = value?.owner, changes = value?.changes;
    if (!shape(value, ['schema_version', 'generated_at', 'raw_payload_stored', 'sources', 'owner', 'requests', 'changes'])
        || value.schema_version !== 'kaz-paluru-overview-v1' || value.raw_payload_stored !== false
        || !iso(value.generated_at) || !shape(value.sources, Object.keys(labels))
        || Object.values(value.sources).some(source => !shape(source, ['at', 'limit_minutes'])
          || !timestamp(source.at) || !integer(source.limit_minutes))
        || !shape(owner, ['count', 'partial', 'checking', 'items']) || !count(owner.count)
        || typeof owner.partial !== 'boolean' || !integer(owner.checking)
        || !rows(owner.items, owner.count, row => shape(row, ['title', 'ask', 'url'])
          && typeof row.title === 'string' && typeof row.ask === 'string' && safeUrl(row.url))
        || !shape(value.requests, Object.keys(requestLabels))
        || Object.values(value.requests).some(row => !shape(row, ['count', 'partial'])
          || !count(row.count) || typeof row.partial !== 'boolean')
        || !shape(changes, ['total', 'items']) || !count(changes.total)
        || !rows(changes.items, changes.total, row => shape(row, ['title', 'summary', 'at'])
          && typeof row.title === 'string' && typeof row.summary === 'string' && timestamp(row.at))) {
      throw Object.assign(new Error('OVERVIEW_CONTRACT_INVALID'), { code: 'OVERVIEW_CONTRACT_INVALID',
        transportClassification: 'parse' });
    }
    return value;
  }
  function put(parent, tag, value, className = '') {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = value;
    parent.appendChild(node);
    return node;
  }
  function panel(host, title, attention = false) {
    const section = put(host, 'section', '', 'panel overview-panel' + (attention ? ' overview-attention' : ''));
    put(section, 'h2', title, 'panel-head');
    return put(section, 'div', '', 'panel-body');
  }
  const clock = at => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at));
  function render(host, data, now = Date.now(), failure = false) {
    const active = document.activeElement;
    const restoreToggleFocus = active && active === host.querySelector('.overview-owner-toggle');
    host.replaceChildren();
    const stale = data ? Object.keys(labels).filter(key => {
      const source = data.sources[key], at = Date.parse(source.at);
      return !Number.isFinite(at) || at > now || now - at > source.limit_minutes * 60000;
    }) : [];
    const staleFor = keys => keys.filter(key => stale.includes(key)).map(key => labels[key]).join('・');
    const stamp = data && (stale.length
      ? Object.values(data.sources).map(source => Date.parse(source.at)).filter(Number.isFinite).sort((a,b) => a-b)[0]
      : Date.parse(data.generated_at));
    const updated = Number.isFinite(stamp) ? clock(stamp) + '（' + (stamp <= now
      ? Math.floor((now - stamp) / 60000) + '分前' : '時刻確認中') + '）' : '--:--';
    put(host, 'p', data ? '最終更新 ' + updated + (stale.length ? ' · 未更新 ' + (stale.length > 2 ? stale.length + '種類' : stale.map(key => labels[key]).join('・')) : '')
      : failure ? '概要を取得できませんでした' : '概要を確認中…', 'overview-update' + (stale.length || !data ? ' overview-stale' : ''));
    function showCount(parent, value, partial, reason, large = false, checking = 0, note = true) {
      const unknown = value == null || (value === 0 && (partial || reason));
      const display = unknown ? '--件' : value + '件' + (partial ? '以上' : '');
      put(parent, 'strong', display, (large ? 'overview-big ' : 'overview-number ')
        + (reason ? 'overview-stale' : !unknown && value === 0 ? 'overview-zero' : ''));
      const message = reason ? (note ? '未更新 ' + reason : '') : partial ? '一部確認中' : unknown ? '件数未確認' : '';
      const checkingText = checking > 0 ? '確認中 ' + checking + '件' : '';
      if (data && (message || checkingText))
        put(parent, 'span', [message, checkingText].filter(Boolean).join(' · '), 'overview-note');
    }
    const owner = data?.owner;
    const ownerStale = staleFor(['audit', 'operations', 'work', 'incidents']);
    const ownerBody = panel(host, '判断待ち', owner?.count > 0 && !ownerStale);
    ownerBody.className += ' overview-owner';
    const ownerZero = owner?.count === 0 && !owner.partial && !ownerStale;
    if (ownerZero) put(ownerBody, 'p', '判断待ちなし');
    else showCount(ownerBody, owner?.count, owner?.partial, ownerStale, true, owner?.checking);
    const ownerItems = owner?.items || [];
    let ownerToggle;
    for (const [index, item] of ownerItems.entries()) {
      if (index === phoneOwnerPreviewCount) {
        const toggle = put(ownerBody, 'button', '', 'overview-owner-toggle');
        toggle.type = 'button';
        const updateToggle = () => {
          const expanded = host.dataset.overviewOwnerExpanded === 'true';
          toggle.setAttribute('aria-expanded', String(expanded));
          toggle.textContent = expanded ? 'たたむ' : 'あと' + (ownerItems.length - phoneOwnerPreviewCount) + '件を表示';
        };
        updateToggle();
        toggle.addEventListener('click', () => {
          host.dataset.overviewOwnerExpanded = String(host.dataset.overviewOwnerExpanded !== 'true');
          updateToggle();
          toggle.focus({ preventScroll: true });
        });
        ownerToggle = toggle;
      }
      const row = put(ownerBody, item.url ? 'a' : 'div', '', 'overview-row'
        + (index >= phoneOwnerPreviewCount ? ' overview-owner-extra' : '')
        + (ownerStale ? ' overview-stale' : ''));
      if (item.url) { row.href = item.url; row.target = '_blank'; row.rel = 'noopener noreferrer'; }
      put(row, 'span', item.title, 'overview-note overview-line');
      put(row, 'span', item.ask, 'overview-line');
    }
    const ownerMore = owner?.count - ownerItems.length;
    if (ownerMore > 0) put(ownerBody, 'p', 'ほか ' + ownerMore + '件', 'overview-note');
    const requests = panel(host, '依頼の回収状況');
    requests.className += ' overview-requests';
    const requestStale = staleFor(['audit', 'requests']);
    if (requestStale) put(requests, 'p', '未更新 ' + requestStale, 'overview-note overview-stale');
    for (const [key, label] of Object.entries(requestLabels)) {
      const value = data?.requests[key];
      const sourceStale = staleFor(key === 'unreceived' ? ['audit'] : ['requests']);
      const attention = !sourceStale && value?.count > 0 && ['unreceived', 'stalled'].includes(key);
      const row = put(requests, 'div', '', 'overview-request' + (attention ? ' overview-request-attention' : ''));
      put(row, 'span', label);
      showCount(row, value?.count, value?.partial, sourceStale, false, 0, false);
    }
    const changes = panel(host, '今日の変化');
    const changeStale = staleFor(['activity', 'executions', 'incidents']);
    if (changeStale) put(changes, 'p', '未更新 ' + changeStale, 'overview-note overview-stale');
    if (!data || data.changes.total === null || (!data.changes.items.length && changeStale))
      put(changes, 'p', '--件' + (data && !changeStale ? ' · 件数未確認' : ''));
    else if (data.changes.total === 0) put(changes, 'p', 'まだありません');
    for (const item of data?.changes.items || [])
      put(changes, 'div', item.title + ' · ' + item.summary, 'overview-row overview-change' + (changeStale ? ' overview-stale' : ''));
    const more = data?.changes.total - (data?.changes.items.length || 0);
    if (more > 0) put(changes, 'p', 'ほか ' + more + '件', 'overview-note');
    if (restoreToggleFocus) ownerToggle?.focus({ preventScroll: true });
  }
  function summaryCard(host, current) {
    // A failed read is not "no candidate": say so. Loading stays silent.
    const unknown = state => {
      if (!current()) return;
      host.replaceChildren();
      if (state === 'unavailable') put(panel(host, '次にやること'), 'p', '候補を確認できませんでした', 'overview-stale');
    };
    return { node: host, unknown, show({ state, item, title, reason, reasonOrigin, step, stepOrigin, loading }) {
      if (!current()) return;
      host.replaceChildren();
      if (loading || state !== 'selected' || !item?.id) return;
      const body = panel(host, '次にやること');
      const link = put(body, 'a', title, 'overview-next');
      link.href = '#kaz-os/work/' + encodeURIComponent(item.id);
      if (reason && !reason.startsWith('未確認')) put(body, 'p', reason + (reasonOrigin ? '（' + reasonOrigin + '）' : ''));
      if (step && !/^未(確認|記録)/.test(step)) put(body, 'p', step + (stepOrigin ? '（' + stepOrigin + '）' : ''));
    } };
  }
  root.KazOverview = Object.freeze({ validate, render, summaryCard });
})(globalThis);
