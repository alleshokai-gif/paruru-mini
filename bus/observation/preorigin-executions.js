// Cloud Run v2 executions.list is ordered by creation time, newest first.
const MAX_PAGES = 10;
const PAGE_SIZE = 100;

export async function listDayExecutions(client, config, bounds) {
  const base = `https://run.googleapis.com/v2/projects/${config.project}/locations/${config.region}/jobs/${config.sourceJob}/executions`;
  const start = Date.parse(bounds.start), end = Date.parse(bounds.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
    throw Error('PREORIGIN_EVALUATOR_EXECUTION_WINDOW_INVALID');
  const rows = [];
  let token = '', previous = Infinity;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data } = await client.request({
      url: `${base}?pageSize=${PAGE_SIZE}${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`
    });
    let reachedOlderExecution = false;
    for (const execution of data?.executions || []) {
      const created = Date.parse(execution.createTime);
      if (!Number.isFinite(created) || created > previous)
        throw Error('PREORIGIN_EVALUATOR_EXECUTION_ORDER_INVALID');
      previous = created;
      if (created < start) reachedOlderExecution = true;
      else if (created < end) rows.push(execution);
    }
    token = data?.nextPageToken || '';
    if (reachedOlderExecution || !token) return rows;
  }
  throw Error('PREORIGIN_EVALUATOR_EXECUTION_PAGE_LIMIT');
}
