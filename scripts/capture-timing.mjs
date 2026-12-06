import { readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const logPath = fileURLToPath(new URL('../interaction-log.jsonl', import.meta.url));
const thread = process.env.CODEX_THREAD_ID;
const id = Number(process.argv[2]);
if (!Number.isSafeInteger(id) || id < 1 || !/^[a-f0-9-]{36}$/i.test(thread ?? '')) {
  throw new Error('Usage from a Codex session: node scripts/capture-timing.mjs <exchange-id>');
}

const sessions = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions');
const source = readdirSync(sessions, { recursive: true }).find(path => basename(path).endsWith(`-${thread}.jsonl`));
if (!source) throw new Error('No local message log for the current Codex thread.');
const sessionPath = join(sessions, source);

function readMessages() {
  const lines = readFileSync(sessionPath, 'utf8').split('\n');
  const prompts = [];
  const replies = new Map();
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch (error) {
      if (index === lines.length - 1) break; // The live log may be mid-write.
      throw error;
    }
    const { timestamp, type, payload } = event;
    const turn = payload?.internal_chat_message_metadata_passthrough?.turn_id;
    if (type !== 'response_item' || payload.type !== 'message' || !turn || !Number.isFinite(Date.parse(timestamp))) continue;
    if (payload.role === 'user') prompts.push({ turn, timestamp });
    if (payload.role === 'assistant' && payload.phase === 'final_answer') replies.set(turn, timestamp);
  }
  return { prompts, replies };
}

function syncTimings({ prompts, replies }) {
  const rows = readFileSync(logPath, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  const row = rows.find(entry => entry.id === id);
  if (!row) throw new Error(`Exchange ${id} is missing from the interaction log.`);
  let changed = false;
  if (!row.userAt) {
    const observed = Date.parse(row.observedAt);
    // The observation is stored to the second. Allow prompts within that same second.
    const prompt = prompts.findLast(({ timestamp }) => {
      const offset = observed - Date.parse(timestamp);
      return offset > -1000 && offset <= 120_000;
    });
    if (!prompt || rows.some(entry => entry.userAt === prompt.timestamp)) {
      throw new Error(`Could not uniquely match exchange ${id} to a recent prompt in this thread.`);
    }
    row.userAt = prompt.timestamp;
    row.timingSource = 'codex-message-log';
    console.log(`Recorded prompt time for loop ${id}: ${row.userAt}`);
    changed = true;
  }

  const turns = new Map(prompts.map(({ timestamp, turn }) => [timestamp, turn]));
  for (const entry of rows) {
    if (entry.timingSource !== 'codex-message-log' || entry.assistantAt) continue;
    const reply = replies.get(turns.get(entry.userAt));
    if (reply && Date.parse(reply) >= Date.parse(entry.userAt)) {
      entry.assistantAt = reply;
      console.log(`Recorded final reply time for loop ${entry.id}: ${reply}`);
      changed = true;
    }
  }
  if (changed) {
    const pending = `${logPath}.${process.pid}.tmp`;
    writeFileSync(pending, rows.map(entry => JSON.stringify(entry)).join('\n') + '\n', { flag: 'wx' });
    renameSync(pending, logPath);
  }
  return Boolean(row.assistantAt);
}

// Wait across the final answer, then exit. The next run can recover an unfinished pair.
const deadline = Date.now() + 15 * 60_000;
let lastModified;
while (Date.now() < deadline) {
  const modified = statSync(sessionPath).mtimeMs;
  if (modified !== lastModified) {
    lastModified = modified;
    if (syncTimings(readMessages())) process.exit(0);
  }
  await setTimeout(750);
}
console.warn(`Final reply for loop ${id} is still pending. The next capture can recover it once logged.`);
