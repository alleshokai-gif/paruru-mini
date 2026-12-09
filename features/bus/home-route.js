(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.PALURUBusHomeRoute = api;
  if (typeof document !== 'undefined') api.install(document, root);
}(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  const providerName = Object.freeze({ kawasaki: '川崎市バス', tokyu: '東急バス' });
  const DISPLAY_ONLY_LIMIT = 5;
  let active = false, expanded = false, generation = 0, mounted = false, activate = null, clear = null, clearFamilyHubs = null;
  const clock = (epoch) => new Date((epoch + 9 * 3600) * 1000).toISOString().slice(11, 16);
  const validArrival = (epoch) => Number.isFinite(epoch) && epoch >= 0
    && Number.isFinite(new Date((epoch + 9 * 3600) * 1000).getTime());
  const node = (doc, tag, className, value) => {
    const result = doc.createElement(tag); result.className = className; result.textContent = value;
    return result;
  };
  function hubForJourney(journey, decision) {
    return journey?.stationHubs?.[decision?.fastest?.stationId] ?? journey?.hubId ?? null;
  }
  function routeError(error, message) {
    if (error?.message === 'BUS_AUTH_REQUIRED') return '家族ルートを見るにはログインしてください。';
    if (error?.message === 'BUS_MEMBER_REQUIRED') return 'このアカウントでは家族ルートを利用できません。';
    return message;
  }
  function renderOption(doc, option, primary, destinationLabel) {
    const section = node(doc, 'section', `bus-home-route-option${primary ? ' is-primary' : ''}`, '');
    const quality = option.timingQuality === 'static_only' ? '時刻表上の到着' :
      option.timingQuality === 'departure_delay_projection' ? '発車遅延からの推定' : '到着予測';
    const stationTime = option.stationTimeAt ?? option.stationArrivalAt;
    const station = option.railStationLabel ?? option.stationLabel;
    const stationClock = Number.isFinite(stationTime) && stationTime >= 0 ? clock(stationTime) : null;
    const departureClock = Number.isFinite(option.departureAt) && option.departureAt >= 0
      ? clock(option.departureAt) : null;
    const arrivalClock = validArrival(option.homeArrivalAt)
      ? clock(option.homeArrivalAt) : null;
    const railQuality = option.railTimingQuality === 'delay_projection'
      ? '・遅延に基づく見込み' : '';
    const header = node(doc, 'div', 'bus-home-route-option-header', '');
    header.append(node(doc, 'h3', 'bus-home-route-station', `${station}で下車`));
    const transferLabel = option.walkLabel;
    if (option.areaLabel)
      header.append(node(doc, 'span', 'bus-home-route-area', option.areaLabel));
    section.append(header,
      node(doc, 'p', 'bus-home-route-rail', `🚃 ${station}${stationClock ? ` ${stationClock}着` : ''}${railQuality}`),
      node(doc, 'p', 'bus-home-route-arrow', '↓'));
    if (transferLabel) section.append(node(doc, 'p', 'bus-home-route-walk', `🚶 ${transferLabel}`),
      node(doc, 'p', 'bus-home-route-arrow', '↓'));
    if (option.transferMode === 'rush')
      section.append(node(doc, 'p', 'bus-home-route-rush', '🏃 急げば間に合う'));
    section.append(
      node(doc, 'p', 'bus-home-route-bus',
        `🚌 ${departureClock || '時刻不明'} ${providerName[option.provider] || option.provider} ${option.routeLabel}`),
      node(doc, 'p', 'bus-home-route-board', `乗り場：${option.stationLabel}`),
      node(doc, 'p', 'bus-home-route-arrow', '↓'));
    if (arrivalClock) section.append(node(doc, 'p', 'bus-home-route-arrival',
      `🏠 ${destinationLabel ? destinationLabel + ' ' : ''}${arrivalClock}着`));
    section.append(node(doc, 'p', 'bus-home-route-quality', quality));
    return section;
  }
  function displayOnlyOptions(options) {
    if (!Array.isArray(options)) return [];
    const candidates = options.filter((option) => option && Number.isFinite(option.departureAt)
      && option.departureAt >= 0 && Number.isFinite(option.boardingAt)
      && option.departureAt >= option.boardingAt && option.homeArrivalAt === null
      && option.timingQuality === 'arrival_unknown' && option.recommendable === false);
    candidates.sort((a, b) => a.departureAt - b.departureAt
      || String(a.tripId || '').localeCompare(String(b.tripId || ''))
      || String(a.placeId || '').localeCompare(String(b.placeId || '')));
    const seen = new Set();
    return candidates.filter((option) => {
      const key = option.tripId
        ? `${option.provider || ''}:${option.tripId}`
        : JSON.stringify([option.provider, option.queryId, option.routeLabel,
          option.departureAt, option.stationLabel, option.platform]);
      if (seen.has(key)) return false;
      seen.add(key); return true;
    });
  }
  function renderDisplayOnlyOption(doc, option) {
    const section = node(doc, 'section', 'bus-home-route-option bus-home-route-display-only', '');
    const station = option.railStationLabel ?? option.stationLabel ?? '乗換駅';
    const railQuality = option.railTimingQuality === 'delay_projection'
      ? '・遅延に基づく見込み' : '';
    const transferLabel = option.walkLabel;
    const header = node(doc, 'div', 'bus-home-route-option-header', '');
    header.append(node(doc, 'h3', 'bus-home-route-station', `${station}で下車`));
    if (option.areaLabel)
      header.append(node(doc, 'span', 'bus-home-route-area', option.areaLabel));
    section.append(header);
    const hasRailTime = Number.isFinite(option.stationTimeAt) && option.stationTimeAt >= 0;
    if (hasRailTime)
      section.append(node(doc, 'p', 'bus-home-route-rail',
        `🚃 ${station} ${clock(option.stationTimeAt)}着${railQuality}`));
    if (transferLabel) {
      if (hasRailTime) section.append(node(doc, 'p', 'bus-home-route-arrow', '↓'));
      section.append(node(doc, 'p', 'bus-home-route-walk', `🚶 ${transferLabel}`),
        node(doc, 'p', 'bus-home-route-arrow', '↓'));
    }
    if (option.transferMode === 'rush')
      section.append(node(doc, 'p', 'bus-home-route-rush', '🏃 急げば間に合う'));
    section.append(
      node(doc, 'p', 'bus-home-route-bus',
        `🚌 ${clock(option.departureAt)} ${providerName[option.provider] || option.provider || 'バス'} ${option.routeLabel || '路線名不明'}`),
      node(doc, 'p', 'bus-home-route-board', `乗り場：${option.stationLabel || '不明'}`),
      node(doc, 'p', 'bus-home-route-arrival', '🏠 到着時刻は不明'),
      node(doc, 'p', 'bus-home-route-quality', '最速比較・推薦の対象外'));
    return section;
  }
  function trainChoiceLabel(train) {
    if (!train.sourceStation || !train.sourceDeparture || !train.trainType
      || !Array.isArray(train.candidateStations)
      || train.candidateStations.some((station) => !station.label || !station.stationTime))
      return train.label;
    return `${train.sourceStation} ${train.sourceDeparture}発・${train.trainType}・${train.candidateStations
      .map((station) => `${station.label} ${station.stationTime}着`).join('／')}`;
  }
  function renderDecision(doc, mount, result, destinationLabel) {
    if (!mount || !result || !['available', 'partial', 'insufficient_data'].includes(result.status))
      throw Error('BUS_HOME_ROUTE_RESULT_INVALID');
    const nodes = [], displayOnly = displayOnlyOptions(result.options);
    if (result.fastest) {
      const staticFirst = result.fastest.timingQuality === 'static_only';
      const title = staticFirst ? '時刻表上の最速候補' : '最速候補';
      nodes.push(node(doc, 'h2', 'bus-home-route-title',
        displayOnly.length ? `${title}（到着時刻判明分）` : title),
        renderOption(doc, result.fastest, true, destinationLabel));
      if (result.alternate) {
        const alternateCard = renderOption(doc, result.alternate, false, destinationLabel);
        if (validArrival(result.fastest.homeArrivalAt) && validArrival(result.alternate.homeArrivalAt)
            && result.alternate.homeArrivalAt >= result.fastest.homeArrivalAt
            && Number.isFinite(result.differenceMinutes) && result.differenceMinutes >= 0) {
          alternateCard.append(node(doc, 'p', 'bus-home-route-difference', `最速候補から${result.differenceMinutes}分差`));
        }
        nodes.push(alternateCard);
      }
    } else nodes.push(node(doc, 'p', 'bus-home-route-unavailable', '帰宅時刻を比較できません'));
    if (displayOnly.length) {
      nodes.push(node(doc, 'h2', 'bus-home-route-display-only-title',
        '到着時刻不明の乗車候補'));
      nodes.push(node(doc, 'p', 'bus-home-route-display-only-note',
        '出発時刻が分かる便です。帰宅時刻の比較・推薦には含めていません。'));
      nodes.push(...displayOnly.slice(0, DISPLAY_ONLY_LIMIT)
        .map((option) => renderDisplayOnlyOption(doc, option)));
      if (displayOnly.length > DISPLAY_ONLY_LIMIT)
        nodes.push(node(doc, 'p', 'bus-home-route-display-only-more',
          `ほか ${displayOnly.length - DISPLAY_ONLY_LIMIT} 件は省略しています`));
    }
    if (result.unavailablePlaces?.length || result.unavailableSources?.length)
      nodes.push(node(doc, 'p', 'bus-home-route-partial',
      '一部の経路情報を取得できませんでした'));
    mount.replaceChildren(...nodes);
  }
  function renderCommute(doc, mount, response, labels = {}) {
    if (!response || typeof response.mode !== 'string'
      || !Array.isArray(response.routes)) throw Error('BUS_COMMUTE_RESULT_INVALID');
    const nodes = [];
    if (response.firstAction) nodes.push(node(doc, 'h2', 'bus-home-route-commute-head',
      `いま向かうなら：${response.firstAction.replace(/へ$/, '')}`));
    for (const route of response.routes) {
      const card = node(doc, 'section', `bus-home-route-commute-card${route.rank === 1 ? ' is-primary' : ''}`, '');
      const heading = node(doc, 'div', 'bus-home-route-commute-card-head', '');
      heading.append(node(doc, 'h3', '', route.firstAction || '経路'));
      if (Number.isFinite(route.durationMinutes)) heading.append(node(doc, 'strong', '',
        `${(response.railOnly ? labels.railDestinationLabel : labels.destinationLabel) || '到着'}まで ${route.durationMinutes}分`));
      if (route.differenceMinutes > 0) heading.append(node(doc, 'span', '', `+${route.differenceMinutes}分`));
      card.append(heading);
      if (!route.steps?.length) {
        card.append(node(doc, 'p', 'bus-home-route-commute-quality', 'この経路の時刻を取得できません'));
      } else {
        let firstStep = true;
        for (const step of route.steps) {
          const value = step.type === 'train'
            ? `🚃 ${clock(step.departureAt)} ${step.from}発　${step.line} ${step.trainType} ${step.destination}行 → ${clock(step.stationTimeAt)} ${step.to}着`
            : step.type === 'transfer'
              ? `🚶 ${step.station}で${step.nextLine} ${step.nextTrainType} ${step.nextDestination}行へ乗換`
              : step.type === 'through'
                ? `🚃 ${step.station}から${step.nextLine}へ直通（乗換なし）`
              : step.type === 'walk'
                ? `🚶 ${step.to}へ移動（約${step.minutes}分）`
              : step.type === 'bus'
                ? `🚌 ${clock(step.departureAt)} ${providerName[step.provider] || step.provider} ${step.routeLabel}${step.platform ? `・${step.platform}` : ''}`
                : null;
          if (!value) throw Error('BUS_COMMUTE_STEP_INVALID');
          if (!firstStep) card.append(node(doc, 'p', 'bus-home-route-commute-arrow', '↓'));
          card.append(node(doc, 'p', `bus-home-route-commute-step is-${step.type}`, value));
          firstStep = false;
        }
        if (Number.isFinite(route.homeArrivalAt)) card.append(node(doc, 'p',
          'bus-home-route-commute-arrow', '↓'), node(doc, 'p',
          'bus-home-route-commute-home', `🏠 ${clock(route.homeArrivalAt)}${labels.destinationLabel ? ' ' + labels.destinationLabel : ''}着`));
        else if (!response.railOnly) card.append(node(doc, 'p', 'bus-home-route-commute-quality',
          'バス到着情報が不足しています。鉄道時刻を確認してください'));
        if (route.quality === 'bus_static') card.append(node(doc, 'p',
          'bus-home-route-commute-quality', 'バスは時刻表に基づく見込み'));
      }
      nodes.push(card);
    }
    mount.replaceChildren(...nodes);
  }
  function renderTrainChoices(doc, mount, trains, onSelect, options = {}) {
    if (!mount || !Array.isArray(trains) || typeof onSelect !== 'function'
      || trains.some((train) => !train?.id || !train.label)) throw Error('BUS_TRAIN_CHOICES_INVALID');
    const nodes = [];
    if (options.sample === true)
      nodes.push(node(doc, 'p', 'bus-home-route-sample',
        '開発用の架空列車時刻です。実際のダイヤではありません。'));
    const label = node(doc, 'label', 'bus-home-route-train-label', '乗車する列車');
    const select = node(doc, 'select', 'bus-home-route-train-choice', '');
    const placeholder = node(doc, 'option', '', trains.length ? '列車を選択' : '列車候補がありません');
    placeholder.value = ''; select.append(placeholder);
    for (const train of trains) {
      const option = node(doc, 'option', '', trainChoiceLabel(train));
      option.value = train.id; select.append(option);
    }
    select.disabled = trains.length === 0;
    const details = node(doc, 'div', 'bus-home-route-train-details', '');
    select.addEventListener('change', () => {
      const train = trains.find((row) => row.id === select.value);
      if (!train) return;
      details.replaceChildren();
      if (train.sourceDeparture && train.sourceStation)
        details.append(node(doc, 'p', '', `${train.sourceStation} ${train.sourceDeparture}発・${train.trainType}`));
      if (Array.isArray(train.candidateStations))
        for (const station of train.candidateStations)
          details.append(node(doc, 'p', '', `${station.label} ${station.stationTime}着`));
      if (train.railRealtimeState === 'confirmed_delay' && train.delaySeconds > 0)
        details.append(node(doc, 'p', '', `列車遅延 +${Math.ceil(train.delaySeconds / 60)}分・遅延に基づく見込み`));
      onSelect(train.id);
    });
    label.append(select);
    nodes.push(label, details);
    if (typeof options.onPage === 'function') {
      const navigation = node(doc, 'div', 'bus-home-route-train-pages', '');
      for (const [text, enabled, delta] of [
        ['前の5本', options.hasPrevious, -1], ['次の5本', options.hasNext, 1]
      ]) {
        const button = node(doc, 'button', 'bus-home-route-train-page', text);
        button.type = 'button'; button.disabled = !enabled;
        button.addEventListener('click', () => { if (enabled) options.onPage(delta); });
        navigation.append(button);
      }
      nodes.push(navigation);
    }
    mount.replaceChildren(...nodes);
  }
  function install(doc, root) {
    function mount() {
      if (mounted || root.PALURU_BUS_HOME_ROUTE_ENABLED !== true) return;
      const target = doc.querySelector('#busHomeRouteMount');
      if (!target) return;
      mounted = true;
      const source = root.PALURU_BUS_HOME_ROUTE_SOURCE;
      clearFamilyHubs = () => root.PALURUBusHub?.setFamilyHubs?.([]);
      const toggle = node(doc, 'button', 'bus-home-route-toggle', '最速帰宅モード');
      toggle.type = 'button'; toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-controls', 'busHomeRouteContent');
      const content = node(doc, 'div', 'bus-home-route-content', '');
      content.id = 'busHomeRouteContent'; content.hidden = true;
      const journeys = node(doc, 'div', 'bus-home-route-journeys', '');
      const commutes = node(doc, 'div', 'bus-home-route-commutes', '');
      const choices = node(doc, 'div', 'bus-home-route-choices', '');
      const result = node(doc, 'div', 'bus-home-route-result', '');
      const status = node(doc, 'p', 'bus-home-route-status', '');
      status.setAttribute('role', 'status');
      const reportError = (error, fallback) => {
        if (['BUS_AUTH_REQUIRED', 'BUS_MEMBER_REQUIRED'].includes(error?.message)) {
          clear?.(); clearFamilyHubs();
        }
        status.textContent = routeError(error, fallback);
      };
      content.append(journeys, commutes, choices, status, result);
      target.append(toggle, content);
      toggle.addEventListener('click', () => {
        expanded = !expanded; content.hidden = !expanded;
        toggle.setAttribute('aria-expanded', String(expanded));
        if (expanded && active) activate?.();
        if (!expanded) { generation++; clear?.(); }
      });
      if (typeof source?.getOptions !== 'function' || typeof source.getTrainChoices !== 'function' || typeof source?.evaluate !== 'function') {
        status.textContent = '列車候補を読み込めません'; return;
      }
      let options, selectedJourneyId, selectedPage = 0, selectedCommute = null;
      const journeySpec = id => options.journeys.find(journey => journey.id === id);
      const selectJourney = (journeyId, page = 0) => {
        selectedCommute = null;
        selectedJourneyId = journeyId; selectedPage = page;
        const defaultHubId = hubForJourney(journeySpec(journeyId));
        if (defaultHubId) root.PALURUBusHub?.selectHub?.(defaultHubId);
        const request = ++generation;
        choices.replaceChildren(); result.replaceChildren(); status.textContent = '列車候補を読み込み中…';
        for (const button of journeys.children) button.setAttribute('aria-pressed', String(button.dataset.journeyId === journeyId));
        for (const button of commutes.children) button.setAttribute('aria-pressed', 'false');
        Promise.resolve().then(() => source.getTrainChoices(journeyId, page)).then((response) => {
          if (!active || request !== generation) return;
          const choicesData = Array.isArray(response) ? { trains: response } : response;
          if (!Array.isArray(choicesData?.trains)) throw Error('BUS_TRAIN_CHOICES_INVALID');
          renderTrainChoices(doc, choices, choicesData.trains, (trainId) => {
            const evaluation = ++generation;
            result.replaceChildren(); status.textContent = '帰宅経路を比較中…';
            Promise.resolve().then(() => source.evaluate({ journeyId, trainId, page })).then((decision) => {
              if (!active || evaluation !== generation) return;
              renderDecision(doc, result, decision, options.destinationLabel); status.textContent = '';
              const hubId = hubForJourney(journeySpec(journeyId), decision);
              if (hubId) root.PALURUBusHub?.selectHub?.(hubId);
            }).catch(error => { if (active && evaluation === generation) reportError(error, '帰宅経路を比較できません'); });
          }, { sample: choicesData.sample, hasPrevious: choicesData.hasPrevious,
            hasNext: choicesData.hasNext, onPage: (delta) => selectJourney(journeyId, page + delta) });
          status.textContent = choicesData.trains.length
            ? '乗車する列車を選んでください' : '列車候補がありません';
        }).catch(error => { if (active && request === generation) reportError(error, '列車候補を読み込めません'); });
      };
      const selectCommute = (mode) => {
        selectedCommute = mode;
        const request = ++generation;
        for (const button of journeys.children) button.setAttribute('aria-pressed', 'false');
        for (const button of commutes.children) button.setAttribute('aria-pressed',
          String(button.dataset.commuteMode === mode));
        choices.replaceChildren(); result.replaceChildren(); status.textContent = '帰宅経路を比較中…';
        Promise.resolve().then(() => source.evaluateCommute(mode)).then((response) => {
          if (!active || request !== generation) return;
          renderCommute(doc, result, response, options); status.textContent = '';
          const hubId = response.routes?.find(route => route.rank === 1)?.hubId;
          if (!response.railOnly && hubId) root.PALURUBusHub?.selectHub?.(hubId);
        }).catch(error => { if (active && request === generation) reportError(error, '帰宅経路を比較できません'); });
      };
      target.hidden = false;
      clear = () => {
        options = null;
        journeys.replaceChildren(); commutes.replaceChildren(); choices.replaceChildren(); result.replaceChildren();
        status.textContent = '';
      };
      activate = async () => {
        const request = ++generation;
        status.textContent = '家族ルートを読み込み中…';
        try {
          const next = await source.getOptions();
          if (!active || request !== generation) return;
          if (!Array.isArray(next?.journeys) || !next.journeys.length || !Array.isArray(next.commutes))
            throw Error('BUS_FAMILY_OPTIONS_INVALID');
          root.PALURUBusHub?.setFamilyHubs?.(next.hubs ?? []);
          if (!expanded) return;
          options = next;
          const buttons = (rows, kind, select) => rows.map(({ id, label }) => {
            const button = node(doc, 'button', 'bus-home-route-' + kind + '-choice', label);
            button.type = 'button';
            if (kind === 'journey') button.dataset.journeyId = id;
            else button.dataset.commuteMode = id;
            button.addEventListener('click', () => select(id));
            return button;
          });
          journeys.replaceChildren(...buttons(options.journeys, "journey", selectJourney));
          commutes.replaceChildren(...buttons(options.commutes, "commute", selectCommute));
          if (options.commutes.some(row => row.id === selectedCommute)) selectCommute(selectedCommute);
          else if (journeySpec(selectedJourneyId)) selectJourney(selectedJourneyId, selectedPage);
          else selectJourney(options.journeys[0].id);
        } catch (error) {
          if (!active || request !== generation) return;
          clear();
          reportError(error, '家族ルートを読み込めませんでした。');
        }
      };
      if (active) activate();
    }
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', mount); else mount();
  }
  return { renderDecision, renderTrainChoices, renderCommute, hubForJourney, install,
    setActive(value) {
      active = !!value;
      if (!active) {
        generation++; clear?.();
        clearFamilyHubs?.();
      }
      if (active) activate?.();
    } };
}));
