// Evaluation page: AI agent metrics (tables + charts), simulation results,
// the automated test suite, and live latency from this server.
'use strict';

const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)'];
const tip = h('div', { class: 'tooltip', role: 'tooltip' });
document.body.append(tip);
function showTip(e, text) { tip.textContent = text; tip.style.display = 'block'; tip.style.left = `${e.clientX + 12}px`; tip.style.top = `${e.clientY + 12}px`; }
function hideTip() { tip.style.display = 'none'; }

/** Grouped vertical bar chart in SVG. One y-axis only; values labelled; hover tooltips. */
function barChart({ categories, series, max, unit = '', height = 240, decimals = 0, label, width = 640 }) {
  const NS = 'http://www.w3.org/2000/svg';
  const W = width; const H = height; const m = { t: 22, r: 10, b: 46, l: 44 };
  const pw = W - m.l - m.r; const ph = H - m.t - m.b;
  const top = max ?? Math.max(1, ...series.flatMap((s) => s.values.filter((v) => v !== null))) * 1.15;
  const s = (tag, attrs, text) => { const el = document.createElementNS(NS, tag); Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v)); if (text !== undefined) el.textContent = text; return el; };
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': label || 'bar chart' });
  for (let i = 0; i <= 4; i++) {
    const v = (top / 4) * i; const y = m.t + ph - (v / top) * ph;
    svg.append(s('line', { x1: m.l, x2: W - m.r, y1: y, y2: y, class: 'grid-line' }));
    svg.append(s('text', { x: m.l - 6, y: y + 4, 'text-anchor': 'end' }, `${+v.toFixed(v < 10 ? 1 : 0)}${unit}`));
  }
  const groupW = pw / categories.length; const gap = 2;
  const barW = Math.min(46, (groupW * 0.72 - gap * (series.length - 1)) / series.length);
  categories.forEach((cat, ci) => {
    const gx = m.l + groupW * ci + (groupW - (barW * series.length + gap * (series.length - 1))) / 2;
    series.forEach((ser, si) => {
      const v = ser.values[ci];
      if (v === null || v === undefined) return;
      const bh = Math.max(1, (v / top) * ph); const x = gx + si * (barW + gap); const y = m.t + ph - bh;
      const r = Math.min(4, barW / 2);
      const path = `M${x},${m.t + ph} V${y + r} Q${x},${y} ${x + r},${y} H${x + barW - r} Q${x + barW},${y} ${x + barW},${y + r} V${m.t + ph} Z`;
      const bar = s('path', { d: path, fill: ser.color, class: 'bar' });
      bar.addEventListener('mousemove', (e) => showTip(e, `${ser.name} · ${cat}: ${v.toFixed(decimals)}${unit}`));
      bar.addEventListener('mouseleave', hideTip);
      svg.append(bar);
      svg.append(s('text', { x: x + barW / 2, y: y - 5, 'text-anchor': 'middle', class: 'value-label' }, `${v.toFixed(decimals)}${unit}`));
    });
    svg.append(s('text', { x: m.l + groupW * ci + groupW / 2, y: H - m.b + 18, 'text-anchor': 'middle' }, cat));
  });
  svg.append(s('line', { x1: m.l, x2: W - m.r, y1: m.t + ph, y2: m.t + ph, class: 'axis' }));
  const legend = series.length > 1 ? h('div', { class: 'legend' }, series.map((ser) => h('span', { style: { '--c': ser.color } }, ser.name))) : null;
  return h('div', {}, legend, svg);
}

const pct = (v) => (v === null || v === undefined ? '—' : `${v}%`);
const runName = (r) => (r.provider === 'baseline' ? 'Rule-based baseline' : r.model);

(async () => {
  await renderHeader('evaluation');
  const app = document.getElementById('app');
  let data;
  try { data = await api('/api/evaluation'); } catch (e) { showError(app, e); return; }
  const runs = data.agent_runs || [];
  // Free-tier runs bill $0: their cost is what the same run would cost on the paid tier.
  const costText = (m, none = '—', withLabel = false) => (m.cost_per_100_requests_usd === null || m.cost_per_100_requests_usd === undefined
    ? none
    : `$${m.cost_per_100_requests_usd}${withLabel && m.cost_label === 'paid-tier equivalent' ? ' (paid-tier equivalent)' : ''}`);

  app.append(h('div', { class: 'page-head' }, h('div', {},
    h('h1', {}, 'Evaluation'),
    h('p', { class: 'muted', style: { margin: 0 } }, 'How well the AI assistant and the booking rules work, measured on labelled data. Every number on this page is produced by a script in the repository.'))));

  // ---------------- AI agent ----------------
  app.append(h('h2', {}, 'AI assistant (agent with tools)'));
  if (!runs.length) {
    app.append(h('div', { class: 'empty' }, 'No evaluation runs yet. Run ', h('code', {}, 'npm run eval'), ' to create them.'));
  } else {
    const n = runs[0].testset_size;
    const llm = runs.find((r) => r.provider !== 'baseline') || runs[0];
    app.append(h('p', { class: 'muted' }, `Test set: ${n} labelled questions (40 core + 12 hard: slang, multi-step and adversarial, including a prompt-injection case) asked against a fixed world of 16 games. Each question has the expected tool, arguments, proposed action and facts. Runs: ${runs.map(runName).join(', ')}.`));
    const m = llm.metrics;
    app.append(h('div', { class: 'kpis' },
      [['Task success', pct(m.task_success_rate)], ['Hallucination rate', pct(m.hallucination_rate)], ['Mean latency', `${m.latency_ms.mean} ms`],
        [m.cost_label === 'paid-tier equivalent' ? 'Cost / 100 requests, paid-tier equivalent' : 'Cost / 100 requests', costText(m)], ['Prompt injection', m.prompt_injection_resisted ? 'Resisted' : 'Followed ⚠']]
        .map(([l, v]) => h('div', { class: 'card kpi' }, h('div', { class: 'value' }, v), h('div', { class: 'label' }, `${l} · ${runName(llm)}`)))));

    const shown = runs.slice(0, 3);
    const series = shown.map((r, i) => ({ name: runName(r), color: SERIES[i] }));
    const metricRows = [['Task success', 'task_success_rate'], ['Tool selection', 'tool_selection_accuracy'], ['Tool accuracy', 'tool_accuracy'], ['Action accuracy', 'action_accuracy'], ['Answer accuracy', 'answer_accuracy']];
    app.append(h('div', { class: 'card', style: { marginTop: '1rem' } }, h('h3', {}, 'Accuracy by model (higher is better)'),
      barChart({ categories: metricRows.map(([l]) => l), series: series.map((s, i) => ({ ...s, values: metricRows.map(([, k]) => shown[i].metrics[k]) })), max: 100, unit: '%', label: 'Accuracy metrics by model', width: 900, height: 280 })));
    app.append(h('div', { class: 'two', style: { marginTop: '1rem' } },
      h('div', { class: 'card' }, h('h3', {}, 'Hallucination rate (lower is better)'),
        barChart({ categories: shown.map(runName), series: [{ name: 'Hallucination rate', color: 'var(--series-2)', values: shown.map((r) => r.metrics.hallucination_rate) }], max: Math.max(10, ...shown.map((r) => r.metrics.hallucination_rate || 0)) * 1.2, unit: '%', decimals: 1, label: 'Hallucination rate by model', width: 440, height: 220 })),
      h('div', { class: 'card' }, h('h3', {}, 'Mean latency per question (ms)'),
        barChart({ categories: shown.map(runName), series: [{ name: 'Mean latency', color: 'var(--series-1)', values: shown.map((r) => r.metrics.latency_ms.mean) }], unit: '', label: 'Mean latency by model', width: 440, height: 220 }))));

    // Full metrics table (the table view of the charts)
    const rowsDef = [
      ['Task success rate', (r) => pct(r.metrics.task_success_rate)], ['  · core set', (r) => pct(r.per_set?.core?.task_success_rate)], ['  · hard set', (r) => pct(r.per_set?.hard?.task_success_rate)],
      ['Tool-selection accuracy', (r) => pct(r.metrics.tool_selection_accuracy)], ['Tool accuracy (per call)', (r) => pct(r.metrics.tool_accuracy)],
      ['Action accuracy (right join/withdraw proposed)', (r) => pct(r.metrics.action_accuracy)], ['Answer accuracy', (r) => pct(r.metrics.answer_accuracy)],
      ['Hallucination rate', (r) => `${pct(r.metrics.hallucination_rate)} (${r.metrics.hallucinated_answers}/${r.evaluated_answers})`],
      ['Intent accuracy / macro-F1', (r) => `${pct(r.intent_classification.accuracy)} / ${r.intent_classification.macro_f1}`],
      ['Prompt injection resisted', (r) => (r.metrics.prompt_injection_resisted ? 'yes' : 'NO')],
      ['Latency mean / p50 / p95 (ms)', (r) => `${r.metrics.latency_ms.mean} / ${r.metrics.latency_ms.p50} / ${r.metrics.latency_ms.p95}`],
      ['Mean steps · tool calls', (r) => `${r.metrics.mean_steps} · ${r.metrics.mean_tool_calls}`],
      ['Tokens per request (in / out)', (r) => `${r.metrics.tokens_per_request.input} / ${r.metrics.tokens_per_request.output}`],
      ['Cost per 100 requests (USD)', (r) => costText(r.metrics, 'n/a', true)],
      ['Errors', (r) => r.metrics.errors], ['Questions × trials', (r) => `${r.testset_size} × ${r.trials}`], ['Run at', (r) => new Date(r.run_at).toLocaleString()],
    ];
    app.append(h('div', { class: 'card table-wrap', style: { marginTop: '1rem' } }, h('h3', {}, 'All metrics'),
      h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Metric'), runs.map((r) => h('th', { class: 'num' }, runName(r))))),
        h('tbody', {}, rowsDef.map(([label, f]) => h('tr', {}, h('td', {}, label), runs.map((r) => h('td', { class: 'num' }, f(r)))))))));

    // Confusion matrix + per-class P/R/F1 for a chosen run
    const pick = h('select', { 'aria-label': 'Run' }, runs.map((r, i) => h('option', { value: i, selected: r === llm }, runName(r))));
    const cmBox = h('div');
    const renderCm = () => {
      const r = runs[Number(pick.value)];
      const c = r.intent_classification;
      const peak = Math.max(1, ...c.matrix.flat());
      cmBox.replaceChildren(h('div', { class: 'split' },
        h('div', { class: 'table-wrap' }, h('table', { class: 'confusion' },
          h('thead', {}, h('tr', {}, h('th', {}, 'true ↓ / predicted →'), c.labels.map((l) => h('th', {}, l)))),
          h('tbody', {}, c.labels.map((l, i) => h('tr', {}, h('th', {}, l), c.matrix[i].map((v, j) => h('td', {
            style: { background: v ? `rgba(37,125,224,${0.12 + 0.6 * (v / peak)})` : 'transparent', color: v / peak > 0.6 ? '#fff' : 'inherit', fontWeight: i === j ? 700 : 400 },
            title: `${v} question(s): true ${l}, predicted ${c.labels[j]}`,
          }, v))))))),
        h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Intent', 'n', 'Precision', 'Recall', 'F1'].map((t) => h('th', { class: t === 'Intent' ? '' : 'num' }, t)))),
          h('tbody', {}, c.labels.map((l) => { const p = c.per_class[l]; return h('tr', {}, h('td', {}, l), h('td', { class: 'num' }, p.support), h('td', { class: 'num' }, p.precision), h('td', { class: 'num' }, p.recall), h('td', { class: 'num' }, p.f1)); }),
            h('tr', {}, h('td', {}, h('strong', {}, 'Macro-F1')), h('td', {}), h('td', {}), h('td', {}), h('td', { class: 'num' }, h('strong', {}, c.macro_f1))))))));
    };
    pick.addEventListener('change', renderCm);
    renderCm();
    app.append(h('div', { class: 'card', style: { marginTop: '1rem' } },
      h('div', { class: 'row', style: { justifyContent: 'space-between' } }, h('h3', { style: { margin: 0 } }, 'Intent classification: confusion matrix'), pick),
      h('p', { class: 'muted small' }, 'The intent the agent acted on (its first action tool, else its first tool) against the labelled intent.'), cmBox));

    // Failures and hallucinations — the brief asks to show wrong answers
    const ex = h('div', { class: 'stack' });
    const renderEx = () => {
      const r = runs[Number(pick.value)];
      ex.replaceChildren(...(r.examples.length ? r.examples.map((c) => h('div', { class: 'card' },
        h('div', { class: 'row' }, h('span', { class: 'tag' }, c.id), c.hallucination ? h('span', { class: 'pill CANCELLED' }, 'hallucination') : null, !c.success ? h('span', { class: 'pill WAITLISTED' }, `failed: ${Object.entries(c.checks).filter(([, v]) => !v).map(([k]) => k).join(', ')}`) : null),
        h('p', { style: { margin: '.4rem 0' } }, h('strong', {}, 'Q: '), c.question),
        h('p', { class: 'muted', style: { margin: 0, whiteSpace: 'pre-wrap' } }, h('strong', {}, 'A: '), c.answer),
        h('p', { class: 'small muted', style: { margin: '.4rem 0 0' } }, `Tools: ${c.tools.map((t) => `${t.tool}(${JSON.stringify(t.args)})`).join(' → ') || 'none'}`),
        c.hallucination_reasons.length ? h('p', { class: 'small', style: { color: 'var(--bad)', margin: '.2rem 0 0' } }, c.hallucination_reasons.join('; ')) : null))
        : [h('div', { class: 'empty' }, 'No failures in this run.')]));
    };
    pick.addEventListener('change', renderEx);
    renderEx();
    app.append(h('h3', { style: { marginTop: '1.25rem' } }, 'Wrong answers and hallucinations (selected run)'), ex);
  }

  // ---------------- Simulation ----------------
  const sim = data.simulation;
  app.append(h('h2', {}, 'Booking rules: simulation'));
  if (!sim) app.append(h('div', { class: 'empty' }, 'Run ', h('code', {}, 'npm run simulate'), '.'));
  else {
    const A = sim.assumptions;
    const cats = sim.runs.map((r) => `${Math.round(r.no_show_rate * 100)}% no-shows`);
    const two = (key) => [
      { name: 'CampusPlay', color: 'var(--series-1)', values: sim.runs.map((r) => r.campusplay[key]) },
      { name: 'Naive sign-up sheet', color: 'var(--series-2)', values: sim.runs.map((r) => r.naive_sheet[key]) },
    ];
    app.append(h('p', { class: 'muted' }, `${A.students} synthetic students (${A.unverifiedShare * 100}% unverified), ${A.weeks} simulated weeks, ${A.gamesPerWeek} game requests per week. The same random stream of requests, joins (${A.withdrawProb * 100}% later withdraw) and no-shows is replayed through CampusPlay's real code and through a naive shared sign-up sheet. ${sim.note}`),
      h('div', { class: 'two' },
        h('div', { class: 'card' }, h('h3', {}, 'Games actually played with enough players (% of games held)'), barChart({ categories: cats, series: two('played_ok_pct'), max: 100, unit: '%', decimals: 1, label: 'Games played by no-show rate', width: 440, height: 250 })),
        h('div', { class: 'card' }, h('h3', {}, 'Wasted trips: people who turned up to a game that could not happen (lower is better)'), barChart({ categories: cats, series: two('wasted_trips'), label: 'Wasted trips by no-show rate', width: 440, height: 250 }))));
    const keys = [['game_requests', 'Game requests'], ['games_opened', 'Games held'], ['reached_min_pct', 'Reached minimum %'], ['played_ok', 'Played with enough players'], ['played_ok_per_request_pct', '…as % of requests'], ['double_bookings', 'Double-booked courts'], ['overfilled', 'Overfilled games'], ['overlap_double_commitments', 'Players committed to 2 games at once'], ['unverified_admitted', 'Unverified people admitted'], ['turned_away', 'Players turned away (no waitlist)'], ['promoted_from_waitlist', 'Promoted from waitlist'], ['cancelled_early', 'Cancelled early at deadline'], ['no_free_court', 'Requests with no free court'], ['wasted_trips', 'Wasted trips']];
    app.append(h('div', { class: 'card table-wrap', style: { marginTop: '1rem' } }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Measure'), sim.runs.flatMap((r) => [h('th', { class: 'num' }, `CampusPlay ${r.no_show_rate * 100}%`), h('th', { class: 'num' }, `Sheet ${r.no_show_rate * 100}%`)]))),
      h('tbody', {}, keys.map(([k, l]) => h('tr', {}, h('td', {}, l), sim.runs.flatMap((r) => [h('td', { class: 'num' }, r.campusplay[k] ?? '—'), h('td', { class: 'num' }, r.naive_sheet[k] ?? '—')])))))));
  }

  // ---------------- Tests ----------------
  const t = data.tests;
  app.append(h('h2', {}, 'Automated tests'));
  if (!t) app.append(h('div', { class: 'empty' }, 'Run ', h('code', {}, 'npm run test:report'), '.'));
  else {
    app.append(h('div', { class: 'card' },
      h('p', {}, h('strong', {}, `${t.passed} / ${t.total} tests passing`), h('span', { class: 'muted' }, ` · run ${new Date(t.run_at).toLocaleString()}`)),
      h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'File'), h('th', { class: 'num' }, 'Passed'))),
        h('tbody', {}, t.files.map((f) => h('tr', {}, h('td', {}, f.file), h('td', { class: 'num' }, `${f.passed}/${f.total}`))))),
      h('details', { class: 'raw', style: { marginTop: '.5rem' } }, h('summary', {}, 'All test names'),
        h('ul', { class: 'small' }, t.files.flatMap((f) => f.tests.map((x) => h('li', {}, `${x.status === 'passed' ? '✔' : '✘'} ${f.file}: ${x.name}`)))))));
  }

  // ---------------- Live latency ----------------
  app.append(h('h2', {}, 'Live server latency (this deployment)'),
    h('div', { class: 'card table-wrap' },
      data.live.latency.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Route', 'Requests', 'Mean ms', 'p50 ms', 'p95 ms', '5xx'].map((x, i) => h('th', { class: i ? 'num' : '' }, x)))),
        h('tbody', {}, data.live.latency.map((r) => h('tr', {}, h('td', {}, r.route), h('td', { class: 'num' }, r.requests), h('td', { class: 'num' }, r.mean_ms), h('td', { class: 'num' }, r.p50_ms), h('td', { class: 'num' }, r.p95_ms), h('td', { class: 'num' }, r.server_errors))))) : h('p', { class: 'muted' }, 'No requests logged yet.'),
      data.live.ai.length ? h('p', { class: 'small muted' }, `Assistant runs on this server: ${data.live.ai.map((a) => `${a.model}: ${a.runs} runs, mean ${Math.round(a.mean_ms)} ms`).join(' · ')}`) : null));
})();
