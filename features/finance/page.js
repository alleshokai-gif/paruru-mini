(function (root) {
  'use strict';
  // kaz-context#768: a thin frame around the household finance pages in signage-assets.
  // Screens, charts and period settings live only there. This file owns choosing a page, going back
  // and lending the signed-in session. PALURU Mini checks the permission again on every data request.
  const SOURCE = '../signage-assets/finance/';
  const PAGES = Object.freeze([
    ['dashboard', '家計ダッシュ'], ['cashflow', 'キャッシュフロー分析'], ['pickup', '収支診断'], ['utility', '光熱費'],
    ['tuition', '学費まとめ'], ['vendor-rank', 'ベンダーランク'], ['spend-rank', '支出ランク'],
    ['public-burden', '公的負担・還元分析', 'admin'],
  ].map(([slug, label, only]) => Object.freeze({ slug, label, feature: `finance-${slug}`, adminOnly: only === 'admin' })));

  function pagesFor(context) {
    if (!context) return [];
    return PAGES.filter(page => context.role === 'admin' || (!page.adminOnly && context.features?.[page.feature] === true));
  }
  const slugFrom = hash => /^#finance(?:\/([a-z-]+))?$/.exec(String(hash || ''))?.[1] || '';
  const isFinanceHash = hash => /^#finance(?:\/|$)/.test(String(hash || ''));

  root.PALURUFinance = Object.freeze({ PAGES, pagesFor, slugFrom, isFinanceHash });

  const doc = root.document;
  const view = doc?.getElementById?.('financeView');
  if (!view) return;
  const select = view.querySelector('[data-finance-select]');
  const tabs = view.querySelector('[data-finance-tabs]');
  const stage = view.querySelector('[data-finance-stage]');
  let context = null;
  let session = null;
  let current = '';

  const active = () => view.classList.contains('is-active');
  const request = viewName => doc.dispatchEvent(new CustomEvent('paruru:view-request', { detail: { viewName } }));

  // Read by the embedded page, which shares this origin. Nothing is offered after sign-out.
  root.PALURU_FINANCE_HOST = Object.freeze({
    idToken: async () => session && active() ? session.idToken() : null,
    denied: () => session?.denied(),
  });

  function close() {
    stage.replaceChildren();
    current = '';
  }

  function show(slug) {
    if (slug === current) return;
    current = slug;
    const page = PAGES.find(item => item.slug === slug);
    // A new frame per page keeps the frame's own navigation out of the phone's back history.
    const frame = doc.createElement('iframe');
    frame.title = page.label;
    frame.src = `${SOURCE}${slug}/`;
    stage.replaceChildren(frame);
    select.value = slug;
    for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(tab.dataset.slug === slug));
  }

  function choose(slug) {
    root.history.replaceState(root.history.state, '', `#finance/${slug}`);
    show(slug);
  }

  function open() {
    const pages = pagesFor(context);
    if (!pages.length) return;
    select.replaceChildren(...pages.map(page => new root.Option(page.label, page.slug)));
    tabs.replaceChildren(...pages.map(page => {
      const tab = doc.createElement('button');
      tab.type = 'button';
      tab.dataset.slug = page.slug;
      tab.textContent = page.label;
      tab.addEventListener('click', () => choose(page.slug));
      return tab;
    }));
    const wanted = slugFrom(root.location.hash);
    const slug = (pages.find(page => page.slug === wanted) || pages[0]).slug;
    if (isFinanceHash(root.location.hash)) root.history.replaceState(root.history.state, '', `#finance/${slug}`);
    // Opened from inside PALURU: one history entry, so the phone's back button returns to Home.
    else root.history.pushState({ ...root.history.state, paluruFinance: true }, '', `#finance/${slug}`);
    show(slug);
  }

  select.addEventListener('change', () => choose(select.value));
  view.querySelector('[data-finance-back]').addEventListener('click', () => {
    if (root.history.state?.paluruFinance) root.history.back();
    else request('home');
  });
  root.addEventListener('popstate', () => {
    if (isFinanceHash(root.location.hash)) {
      if (active()) open();
      else if (pagesFor(context).length) request('finance');
    } else if (active()) request('home');
  });
  doc.addEventListener('paruru:authenticated', event => {
    context = event.detail?.context || null;
    session = context && event.detail.financeSession || null;
  });
  doc.addEventListener('finance:opened', open);
  doc.addEventListener('finance:closed', close);
  doc.addEventListener('kaz-os:locked', () => { context = session = null; close(); });
})(globalThis);
