const $ = id => document.getElementById(id);
const tab = Number(new URLSearchParams(location.search).get('tab'));
let data = {records: [], mocks: []}, mode = 'records', editorMode = 'specific', selected = null, busy = false, polling = false, lastRender = '';
const selections = {records: new Set(), mocks: new Set()};
const matcher = MockMatching;
async function send(type, extra = {}) {
  const r = await chrome.runtime.sendMessage({type, tab, ...extra});
  if (r?.error) throw Error(r.error);
  return r;
}
function notice(t, error = false) { $('notice').textContent = t; $('notice').classList.toggle('error', error); }
function applyData(next) {
  data = next;
  $('state').textContent = data.attached ? (data.recording ? 'Recording' : 'Attached') + (data.mocking ? ' · Mocking ON' : ' · Mocking OFF') : 'Disconnected';
  $('mock').textContent = data.mocking ? 'Disable mocking' : 'Enable mocking';
  $('recordCount').textContent = data.records.length;
  $('mockCount').textContent = data.mocks.length;
  for (const type of ['records','mocks']) {
    const ids = new Set(data[type].map(r => r.id));
    for (const id of selections[type]) if (!ids.has(id)) selections[type].delete(id);
  }
  render();
}
async function refresh() {
  if (busy || polling) return;
  polling = true;
  try { const next = await send('state'); if (!busy) applyData(next); }
  catch (e) { if (!busy) notice(e.message, true); }
  finally { polling = false; }
}
function eligible(r) {
  return r.completed && !r.payloadPending && typeof r.payload === 'string' && !r.bodyError && r.status >= 200 && r.status <= 599;
}
function visibleRows() {
  const q = $('search').value.toLowerCase();
  return data[mode].slice().reverse().filter(r =>
    [r.method, r.status, r.url, mode === 'mocks' ? r.requestBody : r.payload].join(' ').toLowerCase().includes(q));
}
function canSelect(r) { return mode === 'mocks' || eligible(r); }
function updateBulk(rows = visibleRows()) {
  const checked = selections[mode], selectable = rows.filter(canSelect);
  const visibleChecked = selectable.filter(r => checked.has(r.id)).length;
  $('all').checked = selectable.length > 0 && visibleChecked === selectable.length;
  $('all').indeterminate = visibleChecked > 0 && visibleChecked < selectable.length;
  $('all').disabled = !selectable.length;
  $('selectionCount').textContent = checked.size + ' selected';
  $('bulkAction').textContent = mode === 'records' ? 'Add selected to mocks' : 'Delete selected mocks';
  $('bulkAction').classList.toggle('danger', mode === 'mocks');
  $('bulkAction').disabled = busy || checked.size === 0;
  $('clearSelection').disabled = !checked.size;
}
function render(force = false) {
  const rows = visibleRows(), checked = selections[mode];
  $('recordTab').setAttribute('aria-pressed', mode === 'records');
  $('savedTab').setAttribute('aria-pressed', mode === 'mocks');
  updateBulk(rows);
  // Do not rebuild the list on every poll if nothing visible changed.
  const signature = JSON.stringify([mode, selected?.id, [...checked], rows.map(r => [
    r.id,r.url,r.method,r.status,r.enabled,r.requestBody,r.payload,r.matchBody,r.completed,r.payloadPending,r.bodyError])]);
  if (!force && signature === lastRender) return;
  lastRender = signature;
  $('list').replaceChildren();
  if (!rows.length) {
    const empty = document.createElement('div'); empty.className = 'empty';
    empty.textContent = $('search').value ? 'No matching APIs.' : mode === 'records' ? 'Start recording and trigger an API in your application.' : 'No saved mocks yet. Select recorded APIs to add them.';
    $('list').append(empty);
  }
  for (const r of rows) {
    const row = document.createElement('div'); row.className = 'api-row';
    const checkbox = document.createElement('input'); checkbox.type = 'checkbox';
    checkbox.checked = checked.has(r.id); checkbox.disabled = !canSelect(r);
    checkbox.setAttribute('aria-label', 'Select ' + r.method + ' ' + r.url + ' ' + (r.requestBody ?? r.payload ?? ''));
    if (checkbox.disabled) checkbox.title = 'Bulk selection requires a completed response and captured request body. Open the API to edit it manually.';
    checkbox.onchange = () => { checkbox.checked ? checked.add(r.id) : checked.delete(r.id); updateBulk(); };
    const b = document.createElement('button'); b.className = 'item' + (selected?.id === r.id && selected.mode === mode ? ' active' : '');
    const meta = document.createElement('span'); meta.className = 'meta';
    const strong = document.createElement('strong'); strong.textContent = r.method + ' · ' + (r.status || 'Pending');
    const tag = document.createElement('span'); tag.className = 'tag' + (r.status >= 400 ? ' error' : '');
    tag.textContent = mode === 'mocks' ? (r.enabled ? 'ON' : 'OFF') + (matcher.mode(r) === 'exact' ? ' · Body match' : ' · Any body') : r.completed ? (r.bodyError ? 'Read failed' : 'Complete') : 'Loading';
    meta.append(strong,tag);
    const endpoint = document.createElement('span'); endpoint.className = 'endpoint'; endpoint.textContent = r.url;
    const preview = document.createElement('span'); preview.className = 'preview';
    const body = mode === 'mocks' ? (matcher.mode(r) === 'any' ? 'Any request body' : r.requestBody) : r.payload;
    preview.textContent = body === null || body === undefined ? 'Body unavailable' : body === '' ? 'No request body' : body.replace(/\s+/g,' ').slice(0,200);
    preview.title = preview.textContent;
    b.append(meta, endpoint, preview); b.onclick = () => pick(r);
    row.append(checkbox, b); $('list').append(row);
  }
}
function syncMatchPanel() {
  $('requestBodyPanel').hidden = $('matchBody').value === 'any';
  $('bodyWarning').hidden = !(selected?.mode === 'records' && typeof selected.payload !== 'string' && $('matchBody').value === 'exact' && !$('requestBody').value);
}
function pick(r) {
  editorMode = 'specific'; updateEditorTabs(); selected = {...r, mode}; $('editor').hidden = false; $('globalEditor').hidden = true;
  $('heading').textContent = mode === 'mocks' ? 'Edit mock' : 'Recorded API';
  $('url').textContent = r.url; $('matchUrl').value = r.url;
  $('method').value = r.method; $('status').value = r.status || 200; $('statusText').value = r.statusText || '';
  $('body').value = r.body || ''; $('headers').value = JSON.stringify(r.headers || [], null, 2);
  $('matchBody').value = mode === 'records' ? 'exact' : matcher.mode(r);
  $('requestBody').value = (mode === 'records' ? r.payload : r.requestBody) ?? '';
  $('enabled').checked = r.enabled !== false;
  $('request').textContent = JSON.stringify({headers:r.requestHeaders, payload:mode === 'records' ? r.payload : r.requestBody, duration:r.duration, bodyError:r.bodyError},null,2);
  $('remove').hidden = mode !== 'mocks';
  syncMatchPanel(); render();
}
function resetEditor() { selected = null; $('editor').hidden = true; $('globalEditor').hidden = true; editorMode = 'specific'; updateEditorTabs(); $('heading').textContent = 'API details'; $('url').textContent = 'Select an API to inspect its request and response.'; }
function switchMode(next) { mode = next; resetEditor(); render(); }
function updateEditorTabs() {
  $('specificTab').setAttribute('aria-pressed', editorMode === 'specific');
  $('globalTab').setAttribute('aria-pressed', editorMode === 'global');
}
function showGlobalEditor() {
  editorMode = 'global'; selected = null; $('editor').hidden = true; $('globalEditor').hidden = false;
  $('heading').textContent = 'Global mock changes'; $('url').textContent = 'Update the base URL and response headers for every saved mock.';
  const first = data.mocks[0];
  $('globalBaseUrl').value = first ? new URL(first.url).origin : '';
  $('globalBaseHint').textContent = first ? 'Current base URL: ' + new URL(first.url).origin : 'Save a mock first to configure global changes.';
  $('globalHeaders').value = first ? JSON.stringify(first.headers || [], null, 2) : '[]';
  updateEditorTabs();
}
function baseUrlFor(url, base) {
  const current = new URL(url), target = new URL(base);
  current.protocol = target.protocol; current.hostname = target.hostname; current.port = target.port;
  return current.toString();
}
async function applyGlobalChanges() {
  if (!data.mocks.length) throw Error('There are no saved mocks to update.');
  const base = $('globalBaseUrl').value.trim();
  if (!/^https?:\/\//i.test(base)) throw Error('Enter a valid HTTP or HTTPS base URL.');
  const target = new URL(base);
  if (target.pathname !== '/' || target.search || target.hash) throw Error('Base URL must contain only scheme, host and optional port.');
  const headers = JSON.parse($('globalHeaders').value);
  if (!Array.isArray(headers) || headers.some(h => !h || typeof h.name !== 'string' || !h.name || typeof h.value !== 'string' || /[\r\n]/.test(h.name + h.value)))
    throw Error('Global headers must be a valid JSON array with safe name and value strings.');
  const urls = Object.fromEntries(data.mocks.map(r => [r.id, baseUrlFor(r.url, base)]));
  const seen = new Set();
  for (const r of data.mocks) {
    const key = matcher.key({...r, url: urls[r.id]});
    if (seen.has(key)) throw Error('The global base URL would create duplicate mock matches. Choose another base URL.');
    seen.add(key);
  }
  const rules = data.mocks.map(r => ({...r, url: urls[r.id], headers}));
  const next = await send('globalUpdate', {rules});
  applyData(next); showGlobalEditor(); notice(data.mocks.length + ' saved mock(s) updated globally.');
}
function action(id, fn) {
  $(id).onclick = async () => {
    if (busy) return;
    busy = true; updateBulk();
    try { await fn(); }
    catch (e) { notice(e.message,true); }
    finally { busy = false; updateBulk(); await refresh(); }
  };
}
for (const id of ['start','stop','detach','clear']) action(id, async () => {
  applyData(await send(id)); if (['clear','detach'].includes(id) && selected?.mode === 'records') resetEditor();
  notice({start:'Recording started.',stop:'Recording stopped. Mocking is unchanged.',detach:'Disconnected from application tab.',clear:'Recording cleared.'}[id]);
});
action('mock', async () => {
  if (!data.attached) throw Error('Start recording before enabling mocks.');
  applyData(await send('mock',{value:!data.mocking})); notice(data.mocking ? 'Mocking enabled.' : 'Mocking disabled.');
});
$('recordTab').onclick = () => switchMode('records');
$('savedTab').onclick = () => switchMode('mocks');
$('specificTab').onclick = () => { editorMode = 'specific'; $('globalEditor').hidden = true; $('editor').hidden = !selected; $('heading').textContent = selected ? (selected.mode === 'mocks' ? 'Edit mock' : 'Recorded API') : 'API details'; $('url').textContent = selected ? selected.url : 'Select an API to inspect its request and response.'; updateEditorTabs(); };
$('globalTab').onclick = showGlobalEditor;
$('search').oninput = () => render();
$('matchBody').onchange = syncMatchPanel; $('requestBody').oninput = syncMatchPanel;
$('all').onchange = () => {
  for (const r of visibleRows().filter(canSelect)) $('all').checked ? selections[mode].add(r.id) : selections[mode].delete(r.id);
  render(true);
};
$('clearSelection').onclick = () => { selections[mode].clear(); render(true); };
function format(id) { $(id).value = JSON.stringify(JSON.parse($(id).value),null,2); }
action('format', () => format('body')); action('formatRequest', () => format('requestBody'));
action('formatGlobalHeaders', () => format('globalHeaders'));
action('applyGlobal', applyGlobalChanges);
function validate(r) {
  if (!r || typeof r.url !== 'string' || !/^https?:\/\//i.test(r.url) || typeof r.method !== 'string' || !r.method ||
      !Number.isInteger(r.status) || r.status < 200 || r.status > 599 || typeof r.body !== 'string' ||
      !Array.isArray(r.headers) || r.headers.some(h => !h || typeof h.name !== 'string' || !h.name || typeof h.value !== 'string' || /[\r\n]/.test(h.name+h.value)) ||
      /[\r\n]/.test(r.statusText || '') || !['exact','any'].includes(r.matchBody) || typeof r.requestBody !== 'string') throw Error('Invalid mock URL, method, status, body or headers.');
  return r;
}
function fromRecord(r) {
  return validate({id:crypto.randomUUID(),url:r.url,method:r.method,status:r.status,statusText:r.statusText || '',
    body:r.body || '',headers:r.headers || [],matchBody:'exact',requestBody:r.payload,enabled:true});
}
action('save', async () => {
  if (!selected) return;
  const editing = selected.mode === 'mocks';
  if (!editing && $('matchBody').value === 'exact' && typeof selected.payload !== 'string' && !$('requestBody').value)
    throw Error('Request body unavailable. Enter the matching body or explicitly choose URL + method only.');
  const r = validate({id:editing? selected.id:crypto.randomUUID(),url:$('matchUrl').value.trim(),method:$('method').value.trim().toUpperCase(),
    status:Number($('status').value),statusText:$('statusText').value,body:$('body').value,headers:JSON.parse($('headers').value),
    enabled:$('enabled').checked,matchBody:$('matchBody').value,requestBody:$('requestBody').value});
  if (!editing && data.mocks.some(x => matcher.key(x) === matcher.key(r)) && !confirm('A matching mock already exists. Replace its saved response?')) return;
  const next = await send('upsert',{rules:[r],replace:true,editing});
  mode = 'mocks'; applyData(next); pick(next.mocks.find(x => x.id === r.id) || r);
  notice('Mock saved. Enable mocking to activate it.');
});
action('bulkAction', async () => {
  const ids = [...selections[mode]];
  if (mode === 'records') {
    const existing = new Set(data.mocks.map(matcher.key));
    const rules = [];
    for (const r of data.records.slice().reverse()) {
      if (!ids.includes(r.id) || !eligible(r)) continue;
      const mock = fromRecord(r), key = matcher.key(mock);
      if (!existing.has(key)) { existing.add(key); rules.push(mock); }
    }
    const next = rules.length ? await send('upsert',{rules,replace:false}) : data;
    const added = rules.filter(r => next.mocks.some(x => x.id === r.id)).length;
    selections.records.clear(); switchMode('mocks'); applyData(next);
    notice(added + ' mock(s) added. ' + (ids.length-added) + ' skipped (duplicates or unavailable requests). Existing mocks were preserved.');
  } else {
    if (!confirm('Delete ' + ids.length + ' selected mock(s)?')) return;
    const next = await send('delete',{ids});
    if (selected?.mode === 'mocks' && ids.includes(selected.id)) resetEditor();
    selections.mocks.clear(); applyData(next); notice(ids.length + ' selected mock(s) deleted.');
  }
});
action('remove', async () => {
  if (selected?.mode !== 'mocks' || !confirm('Delete this mock?')) return;
  const next = await send('delete',{ids:[selected.id]}); resetEditor(); applyData(next); notice('Mock deleted.');
});
action('export', () => {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data.mocks,null,2)],{type:'application/json'}));
  a.download = 'api-mocks.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href),1000);
});
$('import').onchange = async () => {
  if (busy || !$('import').files[0]) return;
  busy = true;
  try {
    const rows = JSON.parse(await $('import').files[0].text());
    if (!Array.isArray(rows)) throw Error('Expected a mock array.');
    const rules = rows.map(r => validate({...r,method:r.method?.toUpperCase(),id:crypto.randomUUID(),
      matchBody:matcher.mode(r),requestBody:r.requestBody ?? '',enabled:false}));
    const next = await send('upsert',{rules,replace:false});
    const added = rules.filter(r => next.mocks.some(x => x.id === r.id)).length;
    applyData(next); notice(added + ' imported (disabled). ' + (rules.length-added) + ' duplicate(s) skipped.');
  } catch (e) { notice(e.message,true); }
  finally { $('import').value = ''; busy = false; await refresh(); }
};
refresh(); setInterval(refresh,1000);
