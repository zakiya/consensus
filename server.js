import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  recordSubmission,
  getCounters,
  ensureTablesForLocal,
  tableNames,
} from './src/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATEMENTS_PATH = path.join(__dirname, 'statements.md');
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = process.env.PORT || 3000;
const VALID_ANSWERS = new Set(['agree', 'disagree', 'unsure']);

const parseStatements = (markdown) => {
  const lines = markdown.split(/\r?\n/);
  const re = /^\s*(?:\d+\.|[-*])\s+(.+?)\s*$/;
  const statements = [];
  for (const line of lines) {
    const m = line.match(re);
    if (m) statements.push({ id: statements.length + 1, text: m[1] });
  }
  return statements;
};

const loadStatements = async () => {
  const md = await fs.readFile(STATEMENTS_PATH, 'utf8');
  const statements = parseStatements(md);
  if (statements.length === 0) {
    throw new Error('No statements found in statements.md');
  }
  const version = crypto
    .createHash('sha1')
    .update(statements.map((s) => s.text).join('\n'))
    .digest('hex')
    .slice(0, 12);
  return { statements, version };
};

const { statements, version: statementsVersion } = await loadStatements();
await ensureTablesForLocal();
console.log(`Loaded ${statements.length} statements (version ${statementsVersion})`);
console.log(`DynamoDB tables: ${tableNames.responses}, ${tableNames.counters}`);

const app = express();
app.use(express.json({ limit: '32kb' }));
app.use(express.static(PUBLIC_DIR));

app.get('/api/statements', (req, res) => {
  res.json({ statementsVersion, statements });
});

app.post('/api/responses', async (req, res) => {
  const { statementsVersion: clientVersion, answers } = req.body || {};
  if (clientVersion !== statementsVersion) {
    return res.status(409).json({ error: 'Statements have changed. Please reload.' });
  }
  if (!answers || typeof answers !== 'object') {
    return res.status(400).json({ error: 'Missing answers.' });
  }
  for (const s of statements) {
    if (!VALID_ANSWERS.has(answers[s.id])) {
      return res.status(400).json({ error: `Missing or invalid answer for statement ${s.id}.` });
    }
  }
  const normalized = Object.fromEntries(statements.map((s) => [s.id, answers[s.id]]));
  try {
    await recordSubmission(statementsVersion, normalized);
    res.status(201).json({ ok: true });
  } catch (err) {
    console.error('Failed to write response:', err);
    res.status(500).json({ error: 'Could not save response.' });
  }
});

app.get('/api/results', async (req, res) => {
  try {
    const counters = await getCounters(statementsVersion);
    let totalParticipants = 0;
    const rows = statements.map((s) => {
      const c = counters.get(s.id) || { agree: 0, disagree: 0, unsure: 0, total: 0 };
      if (c.total > totalParticipants) totalParticipants = c.total;
      return { id: s.id, text: s.text, agree: c.agree, disagree: c.disagree, unsure: c.unsure, total: c.total };
    });
    res.json({ statementsVersion, totalParticipants, statements: rows });
  } catch (err) {
    console.error('Failed to read results:', err);
    res.status(500).json({ error: 'Could not load results.' });
  }
});

app.listen(PORT, () => {
  console.log(`Listening on http://localhost:${PORT}`);
});
