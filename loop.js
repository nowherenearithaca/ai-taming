const get = id => document.getElementById(id);
const timeFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric',
  hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true, timeZoneName: 'short'
});
const timezone = { timeZone: 'America/New_York' };
const dayFormat = new Intl.DateTimeFormat('en-US', { ...timezone, year: 'numeric', month: 'short', day: 'numeric' });
const clockTime = { hour: 'numeric', minute: '2-digit', hour12: true };
const clockFormat = new Intl.DateTimeFormat('en-US', { ...timezone, ...clockTime });
const datedClockFormat = new Intl.DateTimeFormat('en-US', { ...timezone, ...clockTime, month: 'short', day: 'numeric' });
let logLoaded = false;
const expandedLoops = new Set();

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function duration(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return minutes ? `${minutes}m ${String(remainder).padStart(2, '0')}s` : `${seconds}s`;
}

function recordedResponseMs(row) {
  const sentAt = Date.parse(row.userAt);
  const responseAt = Date.parse(row.assistantAt);
  return Number.isFinite(sentAt) && responseAt >= sentAt ? responseAt - sentAt : null;
}

function drawMessageTimeline(rows) {
  const dated = rows.map(row => ({ row, timestamp: Date.parse(row.userAt || row.observedAt), responseMs: recordedResponseMs(row) }))
    .filter(message => Number.isFinite(message.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp);
  const chart = get('gap-chart');
  chart.hidden = !dated.length;
  if (!dated.length) {
    get('gap-stats').textContent = 'No message timestamps available.';
    return;
  }

  const start = dated[0].timestamp;
  const end = dated.reduce((latest, { timestamp, responseMs }) => Math.max(latest, timestamp + (responseMs ?? 0)), start);
  const span = end - start;
  const measured = dated.filter(event => event.responseMs !== null).length;
  get('measured-wait-key').hidden = !measured;
  get('turning-point-key').hidden = !dated.some(({ row }) => row.turningPoint);
  const status = get('wait-status');
  status.textContent = measured ? `${measured} measured · ${dated.length - measured} unavailable` : 'No measured AI response times in the log.';
  const marks = dated.map(({ row, timestamp, responseMs }) => {
    const left = span ? 100 * (timestamp - start) / span : 50;
    const width = span ? 100 * (responseMs ?? 0) / span : 0;
    const bar = responseMs === null ? null : node('span', 'wait-bar');
    if (bar) {
      bar.style.left = `${left}%`;
      bar.style.width = `${width}%`;
      bar.title = `Loop ${row.id} · Measured AI response ${duration(Math.round(responseMs / 1000))}`;
      bar.setAttribute('role', 'img');
      bar.setAttribute('aria-label', bar.title);
    }
    const edge = left < 25 ? ' near-start' : left > 75 ? ' near-end' : '';
    const dot = node('button', `gap-dot${edge}${row.turningPoint ? ' turning-point-dot' : ''}`);
    dot.type = 'button';
    dot.style.left = `${left}%`;
    const recordedTime = `${row.userAt ? '' : 'Observed '}${timeFormat.format(timestamp)}`;
    dot.setAttribute('aria-label', `Loop ${row.id}: ${recordedTime}${row.turningPoint ? ' · Changed the next question' : ''}`);
    const tip = node('span', 'gap-tooltip');
    tip.id = `gap-tooltip-${row.id}`;
    tip.setAttribute('role', 'tooltip');
    dot.setAttribute('aria-describedby', tip.id);
    tip.append(node('strong', 'gap-tooltip-title', `Loop ${row.id} · ${recordedTime}`));
    for (const [label, summary] of [['Sent to AI', row.user], ['AI reply', row.assistant]]) {
      const line = node('span', 'gap-tooltip-summary');
      line.append(node('strong', '', `${label} · `), document.createTextNode(summary));
      tip.append(line);
    }
    if (responseMs !== null) {
      tip.append(node('span', 'gap-tooltip-summary', `Measured AI response · ${duration(Math.round(responseMs / 1000))}`));
    }
    dot.append(tip);
    for (const event of ['focus', 'pointerenter', 'click']) {
      dot.addEventListener(event, () => {
        dot.classList.remove('dismissed');
        if (event === 'click') dot.focus();
      });
    }
    dot.addEventListener('keydown', event => {
      if (event.key === 'Escape') dot.classList.add('dismissed');
    });
    return bar ? [bar, dot] : [dot];
  });
  get('gap-dots').replaceChildren(...marks.flat());
  const sameDay = dayFormat.format(start) === dayFormat.format(end);
  const ticks = !span ? [50] : sameDay ? [0, 50, 100] : [0, 100];
  const formatter = sameDay ? clockFormat : datedClockFormat;
  get('gap-axis').replaceChildren(...ticks.map(percent => {
    const tick = node('span', '', formatter.format(start + span * percent / 100));
    tick.style.left = `${percent}%`;
    return tick;
  }));
  const missing = rows.length - dated.length;
  const timeLabel = sameDay ? `${dayFormat.format(start)}, Eastern time` : 'Eastern time';
  get('gap-stats').textContent = missing ? `${timeLabel} · ${missing} without timestamps` : timeLabel;
}

function hasScreenshot(row) {
  return Number.isSafeInteger(row.id) && row.screenshot === `screenshots/loop-${row.id}.png`;
}

function iterationScreenshot(row, lazy = true) {
  const link = node('a', 'iteration-shot');
  link.href = row.screenshot;
  link.target = '_blank';
  link.rel = 'noopener';
  const thumbnail = node('img');
  thumbnail.src = row.screenshot;
  thumbnail.alt = `Open screenshot of loop ${row.id} (new tab)`;
  thumbnail.width = 1440;
  thumbnail.height = 940;
  thumbnail.loading = lazy ? 'lazy' : 'eager';
  link.append(thumbnail);
  return link;
}

function renderLatestPreview(rows) {
  const latest = rows.findLast(hasScreenshot);
  const preview = get('latest-preview');
  preview.hidden = !latest;
  if (latest) {
    preview.replaceChildren(node('figcaption', '', `Latest preview · Loop ${latest.id}`), iterationScreenshot(latest, false));
  } else {
    preview.replaceChildren();
  }
}

function renderLoops(rows) {
  const items = [...rows].reverse().map(row => {
    const item = node('li');
    const header = node('div', 'loop-header');
    const label = node('button', 'loop-label', `Loop ${row.id}`);
    label.type = 'button';
    const timestamp = row.userAt || row.observedAt || row.assistantAt;
    if (timestamp) {
      const prefix = row.userAt ? '' : row.observedAt ? 'Observed ' : 'Reply ';
      const time = node('time', '', `${prefix}${timeFormat.format(new Date(timestamp))}`);
      time.dateTime = timestamp;
      label.append(node('span', 'loop-timestamp', ' · '), time);
    } else {
      label.append(node('span', 'loop-timestamp', ' · Time unavailable'));
    }
    header.append(label);
    const sent = node('p', 'loop-summary');
    sent.append(node('strong', '', 'Sent to AI '), document.createTextNode(row.user));
    const reply = node('p', 'loop-summary');
    reply.append(node('strong', '', 'AI reply '), document.createTextNode(row.assistant));

    const recordedMs = recordedResponseMs(row);
    if (recordedMs !== null) {
      header.append(node('span', 'response-detail', `AI response ${duration(Math.round(recordedMs / 1000))}`));
    }
    const response = node('p', 'response-detail', recordedMs === null ? 'No measured AI response time.' : `Final AI reply recorded ${timeFormat.format(new Date(row.assistantAt))}.`);
    response.id = `loop-response-${row.id}`;
    response.hidden = !expandedLoops.has(row.id);
    label.setAttribute('aria-controls', response.id);
    label.setAttribute('aria-expanded', String(!response.hidden));
    label.addEventListener('click', () => {
      response.hidden = !response.hidden;
      label.setAttribute('aria-expanded', String(!response.hidden));
      if (response.hidden) expandedLoops.delete(row.id);
      else expandedLoops.add(row.id);
    });
    const content = node('div');
    content.append(header, sent, reply);
    if (row.turningPoint) {
      const note = node('p', 'turning-point-note');
      note.append(node('strong', '', 'What changed '), document.createTextNode(row.turningPoint));
      content.append(note);
    }
    content.append(response);
    item.append(content);
    if (hasScreenshot(row)) item.append(iterationScreenshot(row));
    return item;
  });

  get('loop-entries').replaceChildren(...items);
}

function renderLog(source) {
  const rows = source.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
  rows.sort((a, b) => a.id - b.id);
  const entries = [...rows].reverse().map(({ id, user, assistant, userAt, assistantAt, observedAt }) => {
    const row = node('li');
    const metadata = node('div', 'timestamp');
    metadata.append(node('strong', '', `Exchange ${id}`));
    for (const [label, value] of [['User', userAt], ['AI', assistantAt], ['Observed', observedAt]]) {
      if (!value) continue;
      const line = node('div', '', `${label} · `);
      const time = node('time', '', timeFormat.format(new Date(value)));
      time.dateTime = value;
      line.append(time);
      metadata.append(line);
    }
    if (!userAt && !assistantAt && !observedAt) metadata.append(node('div', '', 'Time unavailable'));
    const messages = node('div');
    for (const [label, message] of [['User', user], ['AI', assistant]]) {
      const line = node('p');
      line.append(node('strong', '', `${label} · `), document.createTextNode(message));
      messages.append(line);
    }
    row.append(metadata, messages);
    return row;
  });
  get('log-entries').replaceChildren(...entries);
  get('log-status').textContent = entries.length ? '' : 'No exchanges recorded yet.';
  logLoaded = true;
  drawMessageTimeline(rows);
  renderLatestPreview(rows);
  get('loop-count').textContent = `${rows.length} ${rows.length === 1 ? 'exchange' : 'exchanges'}`;
  get('summary').textContent = rows.length ? '' : 'No exchanges recorded yet.';
  renderLoops(rows);
}

async function loadLog() {
  try {
    const response = await fetch('interaction-log.jsonl', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    renderLog(await response.text());
    get('log-picker').hidden = true;
  } catch {
    get('log-status').textContent = 'Choose interaction-log.jsonl to view the local log.';
    get('log-picker').hidden = false;
    if (!logLoaded) {
      get('summary').textContent = 'Open the log from the Interaction log tab to populate the timeline.';
      get('gap-stats').textContent = 'Open the log to see the timeline.';
    }
  }
}

get('log-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    renderLog(await file.text());
  } catch {
    get('log-status').textContent = 'This file could not be read as an interaction log.';
  }
});

const tabs = [...document.querySelectorAll('[role="tab"]')];
function activate(tab) {
  for (const item of tabs) {
    const active = item === tab;
    item.setAttribute('aria-selected', active);
    item.tabIndex = active ? 0 : -1;
    get(item.getAttribute('aria-controls')).hidden = !active;
  }
  if (tab.id === 'log-tab' && location.protocol !== 'file:') loadLog();
}

if (location.protocol === 'file:') {
  get('log-picker').hidden = false;
  get('summary').textContent = 'Open the log from the Interaction log tab to populate the timeline.';
  get('gap-stats').textContent = 'Open the log to see the timeline.';
} else {
  loadLog();
}
tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => activate(tab));
  tab.addEventListener('keydown', event => {
    const destinations = { ArrowLeft: tabs.at(index - 1), ArrowRight: tabs[(index + 1) % tabs.length], Home: tabs[0], End: tabs.at(-1) };
    const next = destinations[event.key];
    if (!next) return;
    event.preventDefault();
    activate(next);
    next.focus();
  });
});
