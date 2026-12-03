/* Thin wrapper over the backend API. Written in ES2017 so it runs on Tizen 6+ (2021 TVs and later). */
(function () {
  'use strict';
  var TOKEN_KEY = 'tvstream.deviceToken';
  // When the app is opened from the backend itself (http://localhost:8787/tv/ or
  // https://<worker>/tv/), talk to that same server. On the TV, use config.js.
  var configured = (window.TV_STREAM_CONFIG.apiBase || '').replace(/\/+$/, '');
  var servedOverHttp = /^https?:$/.test(location.protocol);
  var base = servedOverHttp ? location.origin : configured;

  function storageGet(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function storageSet(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* ignore */ } }
  function storageDel(key) { try { localStorage.removeItem(key); } catch (e) { /* ignore */ } }

  function ApiError(status, message) { this.status = status; this.message = message; }

  async function request(method, path, body) {
    var headers = { 'Content-Type': 'application/json' };
    var token = storageGet(TOKEN_KEY);
    if (token) headers.Authorization = 'Bearer ' + token;
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 15000) : null;
    var res;
    try {
      res = await fetch(base + path, {
        method: method,
        headers: headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller ? controller.signal : undefined
      });
    } catch (e) {
      throw new ApiError(0, e && e.name === 'AbortError' ? 'timed out after 15 s' : (e && e.message) || 'network error');
    } finally {
      if (timer) clearTimeout(timer);
    }
    var data = {};
    try { data = await res.json(); } catch (e) { /* empty body */ }
    if (!res.ok) throw new ApiError(res.status, data.error || ('HTTP ' + res.status));
    return data;
  }

  window.Api = {
    base: base,
    hasToken: function () { return !!storageGet(TOKEN_KEY); },
    setToken: function (t) { storageSet(TOKEN_KEY, t); },
    clearToken: function () { storageDel(TOKEN_KEY); },
    startPairing: function (deviceName) { return request('POST', '/api/pair/start', { device_name: deviceName }); },
    pollPairing: function (pollToken) { return request('POST', '/api/pair/poll', { poll_token: pollToken }); },
    joinWithFamilyCode: function (code, deviceName) { return request('POST', '/api/join', { code: code, device_name: deviceName }); },
    listTitles: function () { return request('GET', '/api/titles'); },
    play: function (id) { return request('GET', '/api/titles/' + encodeURIComponent(id) + '/play'); },
    saveProgress: function (id, position, duration) {
      return request('PUT', '/api/titles/' + encodeURIComponent(id) + '/progress', {
        position_seconds: position, duration_seconds: duration
      });
    }
  };
})();
