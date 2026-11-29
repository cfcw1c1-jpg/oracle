import {
  chooseOption, describe, describeLinks, followLink, locatorFor, normalizeLabel, setChecked, snapshotAll,
} from './celebrantsReport.mjs';

// OGD's "Leaders conducting 1 to 1 Summary Report": Reports tab > "1 to 1 /
// 2 on 2 Reports" > "Leaders conducting 1 to 1 Summary Report", which opens a
// form (Area, Year, Service checkboxes, Governance Team, Mission Core,
// "Display in" WEB/Excel, GO). The table it shows has LAST, FIRST, GT, MC,
// SERVICE, AREA, one column per month and the actual and standard counts.
// Links and controls are found by their text, and a step that does not match
// stops with a description of the page so the next fix can be made from it.

// Services OGD lists on the form. Leaders who conduct one-to-ones in a chapter
// are its Chapter Head, Unit Heads and Household Heads, so those are ticked
// unless others are asked for.
export const ONE_ON_ONE_SERVICES = [
  'AREA DIRECTOR', 'CHAPTER HEAD', 'CLUSTER HEAD', 'IM COUNTRY HEAD', 'FAMIN HOUSEHOLD HEAD',
  'HOUSEHOLD HEAD', 'SECTOR HEAD', 'UNIT HEAD', 'GOVERNANCE TEAM', 'MISSION CORE',
];
export const DEFAULT_ONE_ON_ONE_SERVICES = ['CHAPTER HEAD', 'HOUSEHOLD HEAD', 'UNIT HEAD'];

const NAVIGATION_TIMEOUT_MS = 30000;
const FORM_WAIT_MS = 20000;
const RESULT_WAIT_MS = 120000;
const POLL_MS = 600;
const MAX_ROWS = 5000;
const DETAIL_LIMIT = 3000;

export class OneOnOneFailure extends Error {
  constructor(code, detail) {
    super(String(detail).slice(0, DETAIL_LIMIT));
    this.code = code;
  }
}

// The two reports share the page, the form and the table.
export const REPORT_KINDS = {
  'one-on-one': { link: /leaders\s+conducting\s+(1|one)\s*(to|-|on)\s*(1|one)\b/i, name: 'Leaders conducting 1 to 1 Summary Report' },
  'two-on-two': { link: /leaders\s+conducting\s+(2|two)\s*(on|to|-)\s*(2|two)\b/i, name: 'Leaders conducting 2 on 2 Summary Report' },
};
const GROUP_LINK = /\b1\s*to\s*1\b.*\b2\s*on\s*2\b/i;
const REPORTS_TAB = /^reports$/i;

// The form: a year dropdown and the Service checkboxes.
function findForm(snapshots, year) {
  for (const entry of snapshots) {
    const yearSelect = entry.snapshot.selects.find((select) => select.options.some((option) => option.text.trim() === String(year))
      || select.options.filter((option) => /^(19|20)\d{2}$/.test(option.text.trim())).length >= 2);
    const items = entry.snapshot.checkboxLists.flatMap((list) => list.items);
    const serviceItems = items.filter((item) => ONE_ON_ONE_SERVICES.includes(normalizeLabel(item.label)));
    if (yearSelect && serviceItems.length >= 3) return { ...entry, yearSelect, items };
  }
  return null;
}

function findLink(snapshots, pattern) {
  const matches = [];
  for (const { frame, snapshot } of snapshots) {
    for (const link of snapshot.links) if (pattern.test(link.text)) matches.push({ frame, link });
  }
  matches.sort((a, b) => Number(b.link.shown) - Number(a.link.shown));
  return matches[0] ?? null;
}

async function waitForForm(page, year, timeoutMs) {
  const end = Date.now() + timeoutMs;
  let snapshots = [];
  do {
    const pages = page.context().pages().filter((shown) => !shown.isClosed());
    for (const shown of [page, ...pages.filter((other) => other !== page)]) {
      snapshots = await snapshotAll(shown);
      const form = findForm(snapshots, year);
      if (form) return { ...form, page: shown };
    }
    await page.waitForTimeout(POLL_MS);
  } while (Date.now() < end);
  return null;
}

// From OGD's signed-in page to the report form, one hop at a time: the
// report link when it is on screen, else the "1 to 1 / 2 on 2" page, else the
// Reports tab.
async function openForm(page, year, kind) {
  const { link: REPORT_LINK, name } = REPORT_KINDS[kind];
  const trail = [];
  for (let hop = 0; hop < 5; hop += 1) {
    const snapshots = await snapshotAll(page);
    const form = findForm(snapshots, year);
    if (form) return { ...form, page };
    const next = findLink(snapshots, REPORT_LINK) ?? findLink(snapshots, GROUP_LINK)
      ?? (trail.includes('reports') ? null : findLink(snapshots, REPORTS_TAB));
    if (!next) {
      throw new OneOnOneFailure('one_on_one_link_missing', `Could not find the way to "${name}" (went: ${trail.join(' > ') || 'nowhere'}). Links seen: ${describeLinks(snapshots)}`);
    }
    trail.push(REPORTS_TAB.test(next.link.text) ? 'reports' : next.link.text);
    await followLink(page, next);
    if (REPORT_LINK.test(next.link.text)) {
      // The form opens in a pop-up window on the page (or a new tab).
      const opened = await waitForForm(page, year, FORM_WAIT_MS);
      if (opened) return opened;
      throw new OneOnOneFailure('one_on_one_form_unexpected', `Clicked "${next.link.text}" but no form with a Year list and Service checkboxes appeared. ${describe(await snapshotAll(page))}`);
    }
  }
  throw new OneOnOneFailure('one_on_one_link_missing', `Did not reach the report form after ${trail.join(' > ')}.`);
}

async function fillForm(form, year, services) {
  const { page, frame } = form;
  const yearOption = form.yearSelect.options.find((option) => option.text.trim() === String(year));
  if (!yearOption) throw new OneOnOneFailure('one_on_one_form_unexpected', `The Year list has no ${year} (it has ${form.yearSelect.options.map((option) => option.text).join(', ')}).`);
  await chooseOption(page, frame, form.yearSelect, yearOption);

  const wanted = new Set(services.map(normalizeLabel));
  const available = new Set(form.items.map((item) => normalizeLabel(item.label)));
  const missing = [...wanted].filter((service) => !available.has(service));
  if (missing.length) throw new OneOnOneFailure('one_on_one_form_unexpected', `The form has no ${missing.join(', ')} checkbox. ${describe([form])}`);
  for (const item of form.items) {
    const label = normalizeLabel(item.label);
    if (ONE_ON_ONE_SERVICES.includes(label)) await setChecked(page, frame, item, wanted.has(label));
  }

  // "Display in": the web page, not a spreadsheet download.
  const fresh = (await snapshotAll(page)).find((entry) => entry.frame === frame)?.snapshot ?? form.snapshot;
  const display = fresh.selects.find((select) => select.options.some((option) => /^web$/i.test(option.text.trim())));
  if (display) await chooseOption(page, frame, display, display.options.find((option) => /^web$/i.test(option.text.trim())));

  const ticked = await Promise.all(form.items.filter((item) => ONE_ON_ONE_SERVICES.includes(normalizeLabel(item.label)))
    .map(async (item) => ({ label: normalizeLabel(item.label), checked: await locatorFor(frame, item).isChecked().catch(() => null) })));
  const wrong = ticked.filter((item) => item.checked !== null && item.checked !== wanted.has(item.label));
  if (wrong.length) throw new OneOnOneFailure('one_on_one_form_unexpected', `OGD did not keep the Service checkboxes (${wrong.map((item) => item.label).join(', ')}).`);

  const button = fresh.buttons.find((candidate) => /^go$/i.test(candidate.text))
    ?? fresh.buttons.find((candidate) => /^(generate|view|show|display|submit|search)\b/i.test(candidate.text));
  if (!button) throw new OneOnOneFailure('one_on_one_form_unexpected', `No GO button on the form. ${describe([form])}`);
  return button;
}

// The results table: a header row with LAST and FIRST (or SERVICE and AREA).
function readTable(frame) {
  return frame.evaluate((maxRows) => {
    const text = (el) => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    const noRecords = /no (records?|data|results?|leaders?)( were)? found|no records? to display|there are no/i.test(document.body?.innerText || '');
    for (const table of document.querySelectorAll('table')) {
      if (table.querySelector('table, select, input[type=checkbox]')) continue;
      const rows = [...table.rows];
      const headerIndex = rows.findIndex((row) => {
        const cells = [...row.cells].map((cell) => text(cell).toUpperCase());
        return cells.length >= 4 && ((cells.includes('LAST') && cells.includes('FIRST')) || (cells.includes('SERVICE') && cells.includes('AREA')));
      });
      if (headerIndex === -1) continue;
      const headers = [...rows[headerIndex].cells].map(text);
      const records = [];
      for (const row of rows.slice(headerIndex + 1)) {
        const cells = [...row.cells].map(text);
        if (cells.length !== headers.length || cells.every((cell) => !cell)) continue;
        if (cells.map((cell) => cell.toUpperCase()).join('|') === headers.map((cell) => cell.toUpperCase()).join('|')) continue;
        records.push(cells);
        if (records.length >= maxRows) break;
      }
      return { headers, records, noRecords };
    }
    return noRecords ? { headers: [], records: [], noRecords } : null;
  }, MAX_ROWS);
}

async function waitForResults(pages, deadline) {
  let last = null;
  while (Date.now() < deadline) {
    for (const shown of pages()) {
      for (const frame of shown.frames()) {
        const table = await readTable(frame).catch(() => null);
        if (table?.records.length) {
          // The table may still be filling in: wait until two reads match.
          if (last && last.records.length === table.records.length) return table;
          last = table;
        } else if (table?.noRecords && !last) {
          return table;
        }
      }
    }
    await pages()[0].waitForTimeout(POLL_MS * 2);
  }
  return last;
}

// Run on OGD's signed-in page. Resolves to { headers, records } or throws a
// OneOnOneFailure describing what was on the page.
export function createOneOnOneReport(year, services = DEFAULT_ONE_ON_ONE_SERVICES, kind = 'one-on-one') {
  return async function generateOneOnOne(homePage) {
    const form = await openForm(homePage, year, kind);
    const button = await fillForm(form, year, services);
    const { page, frame } = form;
    const context = page.context();
    let download = null;
    const onDownload = (file) => { download = file.suggestedFilename(); };
    page.on('download', onDownload);
    try {
      const target = button.id ? frame.locator(`[id="${button.id}"]`) : frame.getByRole('button', { name: button.text }).first();
      await target.click({ timeout: 5000 });
      const table = await waitForResults(() => [page, ...context.pages().filter((shown) => shown !== page && !shown.isClosed())], Date.now() + RESULT_WAIT_MS);
      if (download) throw new OneOnOneFailure('one_on_one_result_unexpected', `OGD offered a file (${download}) instead of showing the report.`);
      if (!table) {
        throw new OneOnOneFailure('one_on_one_result_unexpected', `No report table (LAST, FIRST, SERVICE, AREA, months) appeared after clicking ${button.text}. ${describe(await snapshotAll(page))}`);
      }
      return { headers: table.headers, records: table.records };
    } finally {
      page.off('download', onDownload);
      for (const extra of context.pages()) if (extra !== homePage) await extra.close().catch(() => null);
    }
  };
}
