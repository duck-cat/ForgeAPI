// Shared by the service worker and the studio. JSON object key order and
// formatting are ignored; array order and raw text are significant.
globalThis.MockMatching = (() => {
  function stable(value) {
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    if (value !== null && typeof value === 'object') {
      return '{' + Object.keys(value).sort().map(k => JSON.stringify(k)+':'+stable(value[k])).join(',') + '}';
    }
    return JSON.stringify(value);
  }
  function bodyKey(body) {
    try { return 'json:' + stable(JSON.parse(body)); }
    catch { return 'raw:' + body; }
  }
  function mode(rule) { return rule.matchBody === 'exact' ? 'exact' : 'any'; }
  function key(rule) {
    return JSON.stringify([rule.method.toUpperCase(), rule.url, mode(rule),
      mode(rule) === 'exact' ? bodyKey(rule.requestBody ?? '') : null]);
  }
  function find(rules, request, body) {
    const candidates = rules.filter(r => r.enabled && r.url === request.url && r.method === request.method);
    return (typeof body === 'string' && candidates.find(r => mode(r) === 'exact' &&
      bodyKey(r.requestBody ?? '') === bodyKey(body))) || candidates.find(r => mode(r) === 'any');
  }
  return {bodyKey, mode, key, find};
})();
