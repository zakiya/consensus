const STORAGE_KEY = 'consensus.completed';

const views = {
  intro: document.getElementById('intro'),
  statement: document.getElementById('statement'),
  loading: document.getElementById('loading'),
  results: document.getElementById('results'),
  error: document.getElementById('error'),
};

const show = (name) => {
  for (const [k, el] of Object.entries(views)) {
    el.classList.toggle('hidden', k !== name);
  }
};

const showError = (message) => {
  document.getElementById('error-message').textContent = message;
  show('error');
};

const state = {
  statementsVersion: null,
  statements: [],
  answers: {},
  index: 0,
};

const loadStatements = async () => {
  const res = await fetch('/api/statements');
  if (!res.ok) throw new Error('Could not load statements.');
  const data = await res.json();
  state.statementsVersion = data.statementsVersion;
  state.statements = data.statements;
};

const renderStatement = () => {
  const s = state.statements[state.index];
  document.getElementById('progress-current').textContent = String(state.index + 1);
  document.getElementById('progress-total').textContent = String(state.statements.length);
  document.getElementById('statement-text').textContent = s.text;
  show('statement');
};

const handleAnswer = async (answer) => {
  const s = state.statements[state.index];
  state.answers[s.id] = answer;
  state.index += 1;
  if (state.index < state.statements.length) {
    renderStatement();
  } else {
    await submit();
  }
};

const submit = async () => {
  show('loading');
  try {
    const res = await fetch('/api/responses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        statementsVersion: state.statementsVersion,
        answers: state.answers,
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'Could not submit answers.');
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      version: state.statementsVersion,
      answers: state.answers,
    }));
    await showResults(state.answers);
  } catch (err) {
    showError(err.message);
  }
};

const renderResults = (results, userAnswers) => {
  const total = results.totalParticipants;
  const alignment = document.getElementById('alignment');
  const list = document.getElementById('results-list');
  list.innerHTML = '';

  const participantEl = document.getElementById('participant-count');
  participantEl.textContent =
    total === 1 ? '1 participant so far' : `${total} participants so far`;

  // Per-statement rows
  let alignedScore = 0;
  let counted = 0;
  for (const row of results.statements) {
    const userPick = userAnswers[row.id];
    // Compute "others" counts by subtracting the user's contribution.
    const others = {
      agree: row.agree - (userPick === 'agree' ? 1 : 0),
      disagree: row.disagree - (userPick === 'disagree' ? 1 : 0),
      unsure: row.unsure - (userPick === 'unsure' ? 1 : 0),
    };
    const othersTotal = others.agree + others.disagree + others.unsure;

    if (othersTotal > 0) {
      const plurality = ['agree', 'disagree', 'unsure'].reduce((a, b) =>
        others[a] >= others[b] ? a : b,
      );
      if (userPick === plurality) alignedScore += 1;
      else if (userPick === 'unsure' || plurality === 'unsure') alignedScore += 0.5;
      counted += 1;
    }

    const li = document.createElement('li');
    li.className = 'result-row';

    const text = document.createElement('p');
    text.className = 'text';
    text.textContent = `${row.id}. ${row.text}`;
    li.appendChild(text);

    const barWrap = document.createElement('div');
    barWrap.className = 'bar-wrap';
    const bar = document.createElement('div');
    bar.className = 'bar';
    const pct = (n) => (row.total ? (n / row.total) * 100 : 0);
    const segOrder = ['agree', 'disagree', 'unsure'];
    for (const key of segOrder) {
      const seg = document.createElement('div');
      seg.className = `seg ${key}${key === userPick ? ' seg-your' : ''}`;
      seg.style.width = `${pct(row[key])}%`;
      seg.title = `${key}: ${row[key]}`;
      bar.appendChild(seg);
    }
    barWrap.appendChild(bar);

    if (userPick && row.total > 0) {
      let offset = 0;
      for (const key of segOrder) {
        const segPct = pct(row[key]);
        if (key === userPick) {
          offset += segPct / 2;
          break;
        }
        offset += segPct;
      }
      const caret = document.createElement('div');
      caret.className = 'bar-caret';
      caret.style.left = `${offset}%`;
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = 'YOU';
      const arrow = document.createElement('span');
      arrow.className = 'arrow';
      arrow.textContent = '▼';
      caret.appendChild(badge);
      caret.appendChild(arrow);
      barWrap.appendChild(caret);
    }

    li.appendChild(barWrap);

    const counts = document.createElement('div');
    counts.className = 'bar-counts';
    for (const key of segOrder) {
      const span = document.createElement('span');
      if (key === userPick) span.className = 'your';
      const label = key.charAt(0).toUpperCase() + key.slice(1);
      span.textContent = `${label}: ${row[key]}`;
      counts.appendChild(span);
    }
    li.appendChild(counts);

    list.appendChild(li);
  }

  // Overall alignment score
  alignment.classList.remove('first-mover');
  if (counted === 0) {
    alignment.classList.add('first-mover');
    alignment.innerHTML =
      '<div class="score">You\'re the first — come back after others have participated.</div>';
  } else {
    const pct = Math.round((alignedScore / counted) * 100);
    alignment.innerHTML = `
      <div class="score">${pct}%</div>
      <span class="label">alignment with other participants</span>
    `;
  }

  show('results');
};

const showResults = async (userAnswers) => {
  show('loading');
  try {
    const res = await fetch('/api/results');
    if (!res.ok) throw new Error('Could not load results.');
    const results = await res.json();
    renderResults(results, userAnswers);
  } catch (err) {
    showError(err.message);
  }
};

const init = async () => {
  try {
    await loadStatements();
  } catch (err) {
    showError(err.message);
    return;
  }

  // Returning user?
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (parsed.version === state.statementsVersion && parsed.answers) {
        await showResults(parsed.answers);
        return;
      }
      // Old version — clear and start fresh.
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      localStorage.removeItem(STORAGE_KEY);
    }
  }

  document.getElementById('begin-btn').addEventListener('click', () => {
    state.index = 0;
    state.answers = {};
    renderStatement();
  });

  document.querySelectorAll('.answer').forEach((btn) => {
    btn.addEventListener('click', () => handleAnswer(btn.dataset.answer));
  });

  document.getElementById('retake-btn').addEventListener('click', () => {
    localStorage.removeItem(STORAGE_KEY);
    state.index = 0;
    state.answers = {};
    renderStatement();
  });

  show('intro');
};

init();
