// The Formula check window.
import { TEST_YEARS, testFormula, variants } from './backtest.js?v=__BUILD__';
import { $ } from './dom.js?v=__BUILD__';
import { ratingData, state } from './store.js?v=__BUILD__';

const show = (v) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`);

$('#checkFormulaBtn').onclick = async () => {
  const box = $('#checkBody'),
    data = ratingData();
  $('#checkDlg').showModal();
  if (!TEST_YEARS.some((y) => Object.keys(data.points?.[y] || {}).length)) {
    box.innerHTML = "<p>Past event points haven't loaded yet. They come with the site's next data refresh.</p>";
    return;
  }
  box.innerHTML = '<p class="hint">Running past seasons…</p>';
  let html = '';
  for (const { title, rows, cols } of variants(state.scoring)) {
    const table = [];
    for (const [label, scoring] of rows) {
      await new Promise((r) => setTimeout(r)); // let the page breathe between runs
      const res = Object.fromEntries(TEST_YEARS.map((y) => [y, testFormula(data, y, scoring, state.awards)]));
      const vals = cols.map(([y, pool]) => res[y][pool]),
        ok = vals.filter((v) => v != null);
      table.push({ label, vals, mean: ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null });
    }
    const best = Math.max(...table.map((r) => r.mean ?? 0)),
      heads = cols.map(([y, pool]) => `${y} ${pool}s`);
    html += `<h3>${title}</h3><div class="scroll-x"><table class="plain"><thead><tr><th></th>${heads.map((h) => `<th class="num">${h}</th>`).join('')}<th class="num">Average</th></tr></thead><tbody>${table
      .map(
        (r) =>
          `<tr class="${r.mean === best ? 'me' : ''}"><td>${r.label}</td>${r.vals.map((v) => `<td class="num">${show(v)}</td>`).join('')}<td class="num"><b>${show(r.mean)}</b></td></tr>`,
      )
      .join('')}</tbody></table></div>`;
  }
  box.innerHTML = html;
};
