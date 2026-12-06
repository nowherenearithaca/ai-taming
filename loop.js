const get = id => document.getElementById(id);
const controls = ['compose', 'response', 'review', 'simmer', 'overlap'];
const composeTimes = { text: 35, voice: 15 };
const phaseNames = { compose: 'Human composing', ai: 'AI working', review: 'Reviewing', simmer: 'Modeled simmering' };
const barLabels = { compose: 'Human', ai: 'AI', review: 'Reviewing' };
const responseMultipliers = [1, 1.6, 0.8];
const timeFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric',
  hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true, timeZoneName: 'short'
});
const timezone = { timeZone: 'America/New_York' };
const dayFormat = new Intl.DateTimeFormat('en-US', { ...timezone, year: 'numeric', month: 'short', day: 'numeric' });
const clockTime = { hour: 'numeric', minute: '2-digit', hour12: true };
const clockFormat = new Intl.DateTimeFormat('en-US', { ...timezone, ...clockTime });
const datedClockFormat = new Intl.DateTimeFormat('en-US', { ...timezone, ...clockTime, month: 'short', day: 'numeric' });
let mode = get('input-mode').value;
let logRows = [];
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

function modeledResponse(seconds, index) {
  return Math.round(seconds * responseMultipliers[index % responseMultipliers.length]);
}

function drawMessageTimeline(rows) {
  const typicalResponse = get('response').valueAsNumber;
  const dated = rows.map((row, index) => {
    const sentAt = Date.parse(row.userAt);
    const responseAt = Date.parse(row.assistantAt);
    const measured = Number.isFinite(sentAt) && responseAt >= sentAt;
    const responseMs = measured ? responseAt - sentAt : 1000 * modeledResponse(typicalResponse, index);
    return { row, timestamp: Date.parse(row.userAt || row.observedAt), responseMs, measured };
  })
    .filter(message => Number.isFinite(message.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp);
  const chart = get('gap-chart');
  chart.hidden = !dated.length;
  if (!dated.length) {
    get('gap-stats').textContent = 'No message timestamps available.';
    return;
  }

  const start = dated[0].timestamp;
  const end = dated.reduce((latest, { timestamp, responseMs }) => Math.max(latest, timestamp + responseMs), start);
  const span = end - start;
  get('modeled-wait-key').hidden = !dated.some(event => !event.measured);
  get('measured-wait-key').hidden = !dated.some(event => event.measured);
  const stack = [];
  const marks = dated.map(({ row, timestamp, responseMs, measured }) => {
    const left = span ? 100 * (timestamp - start) / span : 50;
    const width = span ? 100 * responseMs / span : 0;
    const free = stack.findIndex(last => left - last >= 3.5);
    const level = free === -1 ? stack.length : free;
    stack[level] = left + width;
    const bar = node('span', measured ? 'wait-bar' : 'wait-bar modeled');
    bar.style.left = `${left}%`;
    bar.style.width = `${width}%`;
    bar.title = `Loop ${row.id} · ${measured ? 'Measured' : 'Modeled'} AI response ${duration(Math.round(responseMs / 1000))}`;
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', bar.title);
    const edge = left < 25 ? ' near-start' : left > 75 ? ' near-end' : '';
    const dot = node('button', `gap-dot${edge}`);
    dot.type = 'button';
    dot.style.left = `${left}%`;
    const recordedTime = `${row.userAt ? '' : 'Observed '}${timeFormat.format(timestamp)}`;
    dot.setAttribute('aria-label', `Loop ${row.id}: ${recordedTime}`);
    const tip = node('span', 'gap-tooltip');
    tip.id = `gap-tooltip-${row.id}`;
    tip.setAttribute('role', 'tooltip');
    dot.setAttribute('aria-describedby', tip.id);
    tip.append(node('strong', 'gap-tooltip-title', `Loop ${row.id} · ${recordedTime}`));
    const prompt = node('span', 'gap-tooltip-prompt');
    prompt.append(node('strong', '', 'Sent to AI · '), document.createTextNode(row.user));
    tip.append(prompt);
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
    return { bar, dot, level };
  });
  const spacing = Math.min(10, 42 / Math.max(1, stack.length - 1));
  for (const { bar, dot, level } of marks) {
    dot.style.bottom = `${3 + level * spacing}px`;
    bar.style.bottom = `${6 + level * spacing}px`;
  }
  get('gap-dots').style.height = `${12 + (stack.length - 1) * spacing}px`;
  get('gap-dots').replaceChildren(...marks.flatMap(({ bar, dot }) => [bar, dot]));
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

function drawTimeline() {
  const values = Object.fromEntries(controls.map(id => [id, get(id).valueAsNumber]));
  const { compose, response, review, simmer, overlap } = values;
  for (const id of controls) get(`${id}-value`).value = `${values[id]}${id === 'overlap' ? '%' : ' s'}`;
  if (!logRows.length) return;

  let elapsed = 0;
  let unspecifiedTime = 0;
  let scale = 0;
  const exchanges = logRows.map((row, index) => {
    const ai = modeledResponse(response, index);
    const early = Math.min(ai, Math.round(simmer * overlap / 100));
    const late = simmer - early;
    const total = compose + ai + review + late;
    const exchange = { row, ai, early, late, total, unspecified: ai - early };
    elapsed += total;
    scale = Math.max(scale, total);
    unspecifiedTime += exchange.unspecified;
    return exchange;
  });
  get('summary').textContent = `${duration(elapsed)} modeled total · ${duration(unspecifiedTime)} unspecified`;
  const position = time => `${100 * time / scale}%`;

  function addMark(lane, phase, start, length, detail = '') {
    if (!length) return;
    const bar = node('span', `mark ${phase}`);
    bar.style.left = position(start);
    bar.style.width = position(length);
    bar.title = `${phaseNames[phase]} · ${duration(length)}${detail}`;
    if (barLabels[phase]) bar.append(node('span', 'mark-label', barLabels[phase]));
    lane.append(bar);
    return bar;
  }

  const items = exchanges.reverse().map(({ row, ai, early, late, total, unspecified }) => {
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
    header.append(label, node('span', 'loop-duration', duration(total)));
    const sent = node('p', 'sent-summary');
    sent.append(node('strong', '', 'Sent to AI '), document.createTextNode(row.user));

    const lane = node('div', 'lane');
    lane.setAttribute('aria-hidden', 'true');
    const received = compose + ai;
    addMark(lane, 'compose', 0, compose);
    addMark(lane, 'ai', compose, ai, ` · Human activity unspecified ${duration(unspecified)}`);
    if (early) addMark(lane, 'simmer', compose, early, ' during AI work').classList.add('overlap');
    addMark(lane, 'review', received, review);
    addMark(lane, 'simmer', received + review, late);

    const phases = node('p', 'phase-detail', `Compose ${duration(compose)} · AI working ${duration(ai)} · Review ${duration(review)} · Modeled simmering ${duration(early)} during AI and ${duration(late)} after review.`);
    phases.id = `loop-phases-${row.id}`;
    phases.hidden = !expandedLoops.has(row.id);
    label.setAttribute('aria-controls', phases.id);
    label.setAttribute('aria-expanded', String(!phases.hidden));
    label.addEventListener('click', () => {
      phases.hidden = !phases.hidden;
      label.setAttribute('aria-expanded', String(!phases.hidden));
      if (phases.hidden) expandedLoops.delete(row.id);
      else expandedLoops.add(row.id);
    });
    const content = node('div');
    content.append(header, sent, lane, phases);
    item.append(content);
    if (Number.isSafeInteger(row.id) && row.screenshot === `screenshots/loop-${row.id}.png`) {
      const screenshot = node('a', 'iteration-shot');
      screenshot.href = row.screenshot;
      screenshot.target = '_blank';
      screenshot.rel = 'noopener';
      const thumbnail = node('img');
      thumbnail.src = row.screenshot;
      thumbnail.alt = `Open screenshot of loop ${row.id} (new tab)`;
      thumbnail.width = 1440;
      thumbnail.height = 940;
      thumbnail.loading = 'lazy';
      screenshot.append(thumbnail);
      item.append(screenshot);
    }
    return item;
  });

  const axis = node('div', 'axis');
  for (const time of [0, Math.round(scale / 2), scale]) {
    const tick = node('span', '', duration(time));
    tick.style.left = position(time);
    axis.append(tick);
  }
  get('scale').replaceChildren(axis);
  get('loop-entries').replaceChildren(...items);
}

for (const [phase, label] of Object.entries(phaseNames)) {
  const item = node('li');
  item.append(node('span', `swatch ${phase}`), document.createTextNode(label));
  get('legend').append(item);
}

get('input-mode').addEventListener('change', event => {
  composeTimes[mode] = get('compose').valueAsNumber;
  mode = event.target.value;
  get('compose').value = composeTimes[mode];
  drawTimeline();
});
for (const id of controls) get(id).addEventListener('input', drawTimeline);
get('response').addEventListener('input', () => drawMessageTimeline(logRows));
drawTimeline();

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
  logRows = rows;
  logLoaded = true;
  drawMessageTimeline(rows);
  get('timeline').hidden = !rows.length;
  get('loop-count').textContent = `${rows.length} ${rows.length === 1 ? 'exchange' : 'exchanges'}`;
  if (!rows.length) {
    get('summary').textContent = 'No exchanges recorded yet.';
    get('loop-entries').replaceChildren();
  }
  drawTimeline();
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
