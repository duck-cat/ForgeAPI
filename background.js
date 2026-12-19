importScripts('matching.js');
const sessions = new Map();
const cmd = (tabId, method, params = {}) => chrome.debugger.sendCommand({tabId}, method, params);
let mocks = [];
const ready = chrome.storage.local.get({mocks: []}).then(x => { mocks = x.mocks; });
let writes = Promise.resolve();
function updateMocks(fn) {
  const work = writes.then(async () => {
    const next = fn(mocks);
    await chrome.storage.local.set({mocks: next});
    mocks = next;
  });
  writes = work.catch(() => {});
  return work;
}
chrome.action.onClicked.addListener(tab => chrome.tabs.create({url: chrome.runtime.getURL('studio.html?tab=' + tab.id)}));
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  (async () => {
    await ready;
    const id = m.tab;
    let state = sessions.get(id);
    // Atomic operations avoid replacing saved mocks with stale dashboard data.
    if (m.type === 'upsert') {
      await updateMocks(current => {
        const next = current.slice();
        for (const rule of m.rules) {
          const conflict = next.find(r => MockMatching.key(r) === MockMatching.key(rule) && r.id !== rule.id);
          if (conflict && !m.replace) continue;
          if (conflict && m.replace && m.editing) throw Error('Another mock already matches this URL, method and body.');
          const removeIds = new Set([rule.id, ...(conflict && m.replace ? [conflict.id] : [])]);
          for (let i = next.length-1; i >= 0; i--) if (removeIds.has(next[i].id)) next.splice(i,1);
          next.push(rule);
        }
        return next;
      });
    }
    if (m.type === 'globalUpdate') {
      await updateMocks(() => m.rules);
    }
    if (m.type === 'delete') {
      const ids = new Set(m.ids);
      await updateMocks(current => current.filter(r => !ids.has(r.id)));
    }
    if (m.type === 'start') {
      if (!state) {
        await chrome.debugger.attach({tabId: id}, '1.3');
        state = {records: new Map(), recording: true, mocking: false};
        sessions.set(id, state);
        try {
          await cmd(id, 'Network.enable', {maxPostDataSize: 1024 * 1024});
          await cmd(id, 'Fetch.enable', {patterns: [{urlPattern: '*', resourceType: 'XHR'}, {urlPattern: '*', resourceType: 'Fetch'}]});
        } catch (e) {
          sessions.delete(id);
          await chrome.debugger.detach({tabId: id});
          throw e;
        }
      }
      state.recording = true;
    }
    if (m.type === 'stop' && state) state.recording = false;
    if (m.type === 'mock' && state) state.mocking = m.value;
    if (m.type === 'clear' && state) state.records.clear();
    if (m.type === 'detach' && state) {
      await chrome.debugger.detach({tabId: id});
      sessions.delete(id);
      state = null;
    }
    return {recording: !!state?.recording, mocking: !!state?.mocking, attached: !!state,
      records: [...(state?.records.values() || [])], mocks};
  })().then(reply, e => reply({error: e.message}));
  return true;
});
chrome.debugger.onDetach.addListener(({tabId}) => sessions.delete(tabId));
const headers = h => Object.entries(h || {}).map(([name, value]) => ({name, value: String(value)}));
function b64(s) {
  const bytes = new TextEncoder().encode(s);
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(out);
}
// null represents a body that could not be read, not a bodyless request.
async function readBody(tabId, request, networkId) {
  if (typeof request.postData === 'string') return request.postData;
  if (request.hasPostData || request.postDataEntries?.length) {
    if (networkId) {
      try { return (await cmd(tabId, 'Network.getRequestPostData', {requestId: networkId})).postData ?? null; }
      catch {}
    }
    return null;
  }
  return '';
}
chrome.debugger.onEvent.addListener(async ({tabId}, event, p) => {
  const s = sessions.get(tabId);
  if (!s) return;
  if (event === 'Fetch.requestPaused') {
    let done = false;
    try {
      await ready;
      if (s.mocking) {
        const body = await readBody(tabId, p.request, p.networkId);
        const m = MockMatching.find(mocks, p.request, body);
        if (m && s.mocking) {
          const h = (m.headers || []).filter(x => !['content-length','content-encoding','transfer-encoding'].includes(x.name.toLowerCase()));
          await cmd(tabId, 'Fetch.fulfillRequest', {requestId: p.requestId, responseCode: Number(m.status),
            ...(m.statusText ? {responsePhrase: m.statusText} : {}), responseHeaders: h,
            body: b64([204,205,304].includes(Number(m.status)) || p.request.method === 'HEAD' ? '' : m.body || '')});
          done = true;
        }
      }
    } catch (e) { console.warn(e); }
    finally { if (!done) await cmd(tabId, 'Fetch.continueRequest', {requestId: p.requestId}).catch(() => {}); }
    return;
  }
  if (event === 'Network.requestWillBeSent' && s.recording && ['XHR','Fetch'].includes(p.type)) {
    const record = {id: p.requestId, url: p.request.url, method: p.request.method,
      requestHeaders: headers(p.request.headers), payload: null, payloadPending: true,
      start: p.timestamp, status: 0, body: '', headers: [], completed: false};
    s.records.set(p.requestId, record);
    if (s.records.size > 300) s.records.delete(s.records.keys().next().value);
    record.payload = await readBody(tabId, p.request, p.requestId);
    record.payloadPending = false;
    return;
  }
  const r = s.records.get(p.requestId);
  if (!r) return;
  if (event === 'Network.responseReceived') {
    Object.assign(r, {status: p.response.status, statusText: p.response.statusText, headers: headers(p.response.headers)});
  }
  if (event === 'Network.loadingFinished') {
    r.duration = Math.round((p.timestamp-r.start)*1000);
    try {
      if ([204,205,304].includes(r.status) || r.method === 'HEAD') r.body = '';
      else {
        const b = await cmd(tabId, 'Network.getResponseBody', {requestId: p.requestId});
        r.body = b.base64Encoded ? new TextDecoder().decode(Uint8Array.from(atob(b.body), c => c.charCodeAt(0))) : b.body;
      }
    } catch (e) { r.bodyError = e.message; }
    r.completed = true;
  }
  if (event === 'Network.loadingFailed') { r.bodyError = p.errorText; r.completed = true; }
});
