// Offline, bounded Static update. Credentials remain in this process; the artifact contains only times.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { extractOdptLegs, extractOfficialStops, officialLeg, minutes,
  validateCommuteStatic } from '../rail/commute-static.js';

const OUTPUT = fileURLToPath(new URL('../generated/commute-static.json', import.meta.url));
const WEB_BASE = 'https://transfer.navitime.biz';
const configPath = process.env.PALURU_BUS_PRIVATE_CONFIG_FILE;
if (!configPath) throw Error('BUS_PRIVATE_CONFIG_REQUIRED');
const config = await readFile(configPath, 'utf8').then(JSON.parse).catch(() => { throw Error('BUS_PRIVATE_CONFIG_INVALID'); });
const { dates: DATES, odpt: ODPT, tokyu: TOKYU, odakyu, segmentEndpoints } = config.build.commute;
const clean = (text) => text.replace(/\s+/g, ' ').trim();
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function read(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20000),
    headers: { 'User-Agent': 'PALURU family timetable static updater' } });
  if (!response.ok) throw Error(`COMMUTE_SOURCE_HTTP_${response.status}`);
  return response;
}
async function bounded(items, worker) {
  const result = new Array(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      result[index] = await worker(items[index]);
      await delay(80);
    }
  }));
  return result.flat();
}
function detailUrl(raw, prefix) {
  const url = new URL(raw.replaceAll('&amp;', '&'), WEB_BASE);
  if (url.origin !== WEB_BASE || !url.pathname.startsWith(prefix)) throw Error('COMMUTE_SOURCE_URL_INVALID');
  return url;
}
async function odptLegs() {
  const groups = new Map();
  const output = [];
  for (const config of ODPT) {
    const key = `${config.operator}:${config.railway}`;
    if (!groups.has(key)) {
      const rows = [];
      for (const calendar of ['Weekday', 'SaturdayHoliday']) {
        const token = config.challenge ? process.env.ODPT_CHALLENGE_ACCESS_TOKEN : process.env.ODPT_ACCESS_TOKEN;
        if (!token || /\s/.test(token)) throw Error('COMMUTE_CREDENTIAL_UNAVAILABLE');
        const url = new URL(config.challenge
          ? 'https://api-challenge.odpt.org/api/v4/odpt:TrainTimetable'
          : 'https://api.odpt.org/api/v4/odpt:TrainTimetable');
        url.searchParams.set('odpt:operator', `odpt.Operator:${config.operator}`);
        url.searchParams.set('odpt:railway', `odpt.Railway:${config.railway}`);
        url.searchParams.set('odpt:calendar', `odpt.Calendar:${calendar}`);
        url.searchParams.set('acl:consumerKey', token);
        const data = await (await read(url)).json();
        if (!Array.isArray(data) || !data.length) throw Error('COMMUTE_ODPT_EMPTY');
        rows.push(...data);
      }
      groups.set(key, rows);
    }
    output.push(...extractOdptLegs(groups.get(key), config.segment, { endpoints: segmentEndpoints[config.segment] }));
  }
  return output;
}
async function tokyuLegs() {
  const output = [];
  for (const config of TOKYU) for (const [calendarType, date] of Object.entries(DATES)) {
    const url = new URL('/tokyu/pc/diagram/TrainDiagram', WEB_BASE);
    url.searchParams.set('rrCd', config.route);
    url.searchParams.set('stCd', config.code);
    url.searchParams.set('updown', '1');
    url.searchParams.set('datetime', `${date}T17:00:00`);
    const page = await (await read(url)).text();
    const links = [...page.matchAll(/href="([^"]*TrainRouteTimetable\?[^"]+)"/g)]
      .map((match) => detailUrl(match[1], '/tokyu/pc/diagram/TrainRouteTimetable'))
      .filter((item) => item.searchParams.get('year') === date.slice(0, 4)
        && item.searchParams.get('month') === date.slice(5, 7)
        && item.searchParams.get('day') === date.slice(8, 10)
        && item.searchParams.get('stCd') === config.code);
    const unique = [...new Map(links.map((item) => [item.href, item])).values()];
    if (!unique.length || unique.length > 400) throw Error('COMMUTE_TOKYU_LINKS_INVALID');
    const found = await bounded(unique, async (item) => {
      const stops = extractOfficialStops(await (await read(item)).text());
      const trainId = `tokyu-${config.route}-${item.searchParams.get('trCd')}`;
      const trainType = decodeURIComponent(item.searchParams.get('kind') || '').replace(/^東急[^線]+線/, '') || '各停';
      const destination = clean((await Promise.resolve(stops.at(-1)?.name)) || '行先未提供');
      return config.legs.map(([segment, fromName, toName]) => officialLeg({
        segment, calendarType, trainId, trainType, destination, stops, fromName, toName,
        source: 'Tokyu official train detail',
        departureOverride: `${item.searchParams.get('hour')}:${item.searchParams.get('minutes')}` })).filter(Boolean);
    });
    output.push(...found);
  }
  return output;
}
async function odakyuLegs() {
  const url = new URL('/odakyu-transit/smart/diagram/Search', WEB_BASE);
  for (const [key, value] of Object.entries(odakyu.query)) url.searchParams.set(key, value);
  const page = await (await read(url)).text();
  const transferUrl = new URL(url);
  transferUrl.searchParams.set('startId', odakyu.transferStartId);
  const transferPage = await (await read(transferUrl)).text();
  const transferByTrain = new Map([...transferPage.matchAll(/window\.open\("([^"\n]*StopListDiagram[^"\n]+)"/g)]
    .map((match) => detailUrl(match[1], '/odakyu-transit/smart/diagram/StopListDiagram'))
    .map((item) => [`${item.searchParams.get('datetime')?.slice(0, 10)}:${item.searchParams.get('tCode')}`,
      item.searchParams.get('datetime')?.slice(11, 16)]));
  const links = [...page.matchAll(/window\.open\("([^"\n]*StopListDiagram[^"\n]+)"/g)]
    .map((match) => detailUrl(match[1], '/odakyu-transit/smart/diagram/StopListDiagram'))
    .filter((item) => Object.values(DATES).includes(item.searchParams.get('datetime')?.slice(0, 10)));
    const unique = [...new Map(links.map((item) => [item.href, item])).values()];
  if (!unique.length || unique.length > 1000) throw Error('COMMUTE_ODAKYU_LINKS_INVALID');
  return bounded(unique, async (item) => {
    const stops = extractOfficialStops(await (await read(item)).text());
    const calendarType = item.searchParams.get('datetime').slice(0, 10) === DATES.weekday
      ? 'weekday' : 'weekend';
    const trainId = `odakyu-${item.searchParams.get('tCode')}`;
    const trainType = decodeURIComponent(item.searchParams.get('kind') || '').replace(/^小田急小田原線/, '') || '各停';
    const destination = stops.at(-1)?.name || '行先未提供';
    const sourceDeparture = item.searchParams.get('datetime')?.slice(11, 16);
    const transferDeparture = transferByTrain.get(`${item.searchParams.get('datetime')?.slice(0, 10)}:${item.searchParams.get('tCode')}`);
    return odakyu.legs.map(([segment, fromName, toName, fromTransfer]) =>
      [segment, fromName, toName, fromTransfer ? transferDeparture : sourceDeparture]).filter(entry => entry[3]).map(([segment, fromName, toName, departureOverride]) =>
      officialLeg({ segment, calendarType, trainId, trainType, destination, stops,
        fromName, toName, departureOverride, source: 'Odakyu official train detail' })).filter(Boolean);
  });
}

const collected = [...await odptLegs(), ...await tokyuLegs(), ...await odakyuLegs()];
const legs = [...new Map(collected.map((leg) => [`${leg.segment}:${leg.calendarType}:${leg.trainId}`, leg])).values()]
  .sort((a, b) => a.segment.localeCompare(b.segment) || a.calendarType.localeCompare(b.calendarType)
    || a.departure.localeCompare(b.departure) || a.trainId.localeCompare(b.trainId));
const invalidTimes = legs.filter((leg) => {
  const travel = (minutes(leg.stationTime) - minutes(leg.departure) + 1440) % 1440;
  return travel === 0 || travel > 120;
});
if (invalidTimes.length) throw Error('COMMUTE_STATIC_TIME_INVALID');
const artifact = validateCommuteStatic({ schemaVersion: 1, timezone: 'Asia/Tokyo', sample: false,
  sourceCheckedAt: new Date().toISOString(), sourceDates: DATES,
  sources: ['ODPT TrainTimetable', 'Tokyu official train detail', 'Odakyu official train detail'], legs }, config.commute.segments);
const missing = Object.keys(DATES).flatMap((calendarType) =>
  [...new Set(ODPT.map((row) => row.segment).concat(TOKYU.flatMap((row) => row.legs.map((leg) => leg[0])),
    odakyu.legs.map(leg => leg[0])))]
    .filter((segment) => !legs.some((leg) => leg.segment === segment && leg.calendarType === calendarType))
    .map((segment) => `${segment}:${calendarType}`));
if (missing.length) throw Error('COMMUTE_STATIC_COVERAGE_MISSING');
let prior = null;
try { prior = JSON.parse(await readFile(OUTPUT, 'utf8')); } catch { /* first build */ }
const content = `${JSON.stringify(artifact, null, 2)}\n`;
if (prior && JSON.stringify(prior.legs) === JSON.stringify(artifact.legs)) {
  console.log(JSON.stringify({ status: 'COMMUTE_STATIC_UNCHANGED', count: legs.length }));
} else {
  await writeFile(OUTPUT, content, { mode: 0o600 });
  console.log(JSON.stringify({ status: 'COMMUTE_STATIC_BUILT', count: legs.length }));
}
