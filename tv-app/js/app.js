/* TV Stream: pairing, library grid and player, driven by the TV remote. ES2017, no build step. */
(function () {
  'use strict';

  var KEY = {
    LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13,
    BACK: 10009, ESC: 27, BACKSPACE: 8, SPACE: 32,
    PLAY_PAUSE: 10252, PLAY: 415, PAUSE: 19, STOP: 413, FF: 417, RW: 412
  };
  var COLUMNS = 6;          // must match .grid in style.css
  var SEEK_STEP = 10;       // seconds per left/right press
  var PROGRESS_EVERY = 15;  // seconds between progress saves

  var $ = function (id) { return document.getElementById(id); };
  var state = { screen: null, titles: [], focus: 0, playing: null, lastSaved: 0, osdTimer: null, retried: false };

  // ---------- helpers ----------
  function show(name) {
    ['pair', 'library', 'player'].forEach(function (s) { $(s + '-screen').hidden = s !== name; });
    state.screen = name;
  }
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(function () { el.hidden = true; }, 3500);
  }
  function fmt(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    var mm = h ? String(m).padStart(2, '0') : String(m);
    return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function handleAuthError(err) {
    if (err && err.status === 401) { Api.clearToken(); startPairing(); return true; }
    return false;
  }

  // Let the media keys reach the app (Tizen only).
  function registerKeys() {
    try {
      tizen.tvinputdevice.registerKeyBatch(['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop',
        'MediaFastForward', 'MediaRewind']);
    } catch (e) { /* running in a desktop browser */ }
  }
  function exitApp() {
    try { tizen.application.getCurrentApplication().exit(); } catch (e) { /* browser */ }
  }

  // ---------- pairing ----------
  async function startPairing() {
    show('pair');
    var apiBase = Api.base;
    if (/YOUR-SUBDOMAIN/.test(apiBase)) {
      $('pair-status').textContent = 'Set apiBase in js/config.local.js to your backend address, then package and install again.';
      return;
    }
    $('pair-status').textContent = 'Connecting to ' + apiBase + '…';
    // Family code in config.local.js: join straight away, no code to confirm. Falls back to pairing.
    var familyCode = window.TV_STREAM_CONFIG.familyCode;
    if (familyCode && !state.familyCodeTried) {
      state.familyCodeTried = true;
      try {
        var j = await Api.joinWithFamilyCode(familyCode, window.TV_STREAM_CONFIG.deviceName);
        Api.setToken(j.device_token);
        toast('Connected');
        return loadLibrary();
      } catch (err) {
        if (err.status !== 401 && err.status !== 429) { state.familyCodeTried = false; }
        $('pair-status').textContent = 'Family code not accepted (' + err.message + '). Pair with the code below instead.';
        await sleep(3000);
      }
    }
    try {
      var p = await Api.startPairing(window.TV_STREAM_CONFIG.deviceName);
      $('pair-code').textContent = p.code;
      $('pair-url').textContent = p.verify_url;
      $('pair-status').textContent = 'Waiting for confirmation…';
      var deadline = Date.now() + p.expires_in * 1000;
      while (Date.now() < deadline && state.screen === 'pair') {
        await sleep((p.interval || 3) * 1000);
        var r = await Api.pollPairing(p.poll_token);
        if (r.status === 'paired') {
          Api.setToken(r.device_token);
          toast('Paired');
          return loadLibrary();
        }
        if (r.status === 'expired') break;
      }
      if (state.screen === 'pair') return startPairing(); // code expired: get a fresh one
    } catch (err) {
      $('pair-status').textContent = 'Cannot reach ' + apiBase + ' (' + err.message + '). Is the backend running? Retrying…';
      await sleep(5000);
      if (state.screen === 'pair') startPairing();
    }
  }

  // ---------- library ----------
  async function loadLibrary() {
    show('library');
    try {
      var data = await Api.listTitles();
      state.titles = data.titles;
    } catch (err) {
      if (handleAuthError(err)) return;
      toast('Could not load library: ' + err.message);
      state.titles = [];
    }
    renderGrid();
  }

  function renderGrid() {
    var grid = $('grid');
    grid.innerHTML = '';
    $('library-empty').hidden = state.titles.length > 0;
    $('library-count').textContent = state.titles.length ? state.titles.length + (state.titles.length === 1 ? ' title' : ' titles') : '';
    state.titles.forEach(function (t, i) {
      var card = document.createElement('div');
      card.className = 'card';
      card.dataset.index = i;
      if (t.poster_url) {
        var img = document.createElement('img');
        img.src = t.poster_url;
        img.alt = '';
        img.onerror = function () { img.remove(); };
        card.appendChild(img);
      }
      var label = document.createElement('div');
      label.className = 'label';
      label.textContent = t.title;
      if (t.year) {
        var small = document.createElement('small');
        small.textContent = t.year;
        label.appendChild(small);
      }
      card.appendChild(label);
      if (t.resume_at > 0 && t.duration_seconds) {
        var bar = document.createElement('div');
        bar.className = 'resume';
        bar.style.width = Math.min(100, (t.resume_at / t.duration_seconds) * 100) + '%';
        card.appendChild(bar);
      }
      grid.appendChild(card);
    });
    state.focus = Math.min(state.focus, Math.max(0, state.titles.length - 1));
    updateFocus();
  }

  function updateFocus() {
    var cards = $('grid').children;
    for (var i = 0; i < cards.length; i++) cards[i].classList.toggle('focused', i === state.focus);
    if (cards[state.focus]) cards[state.focus].scrollIntoView({ block: 'nearest' });
  }

  function onLibraryKey(code) {
    var n = state.titles.length;
    if (!n && code !== KEY.BACK && code !== KEY.ESC) return;
    switch (code) {
      case KEY.LEFT: if (state.focus % COLUMNS > 0) state.focus--; break;
      case KEY.RIGHT: if (state.focus % COLUMNS < COLUMNS - 1 && state.focus < n - 1) state.focus++; break;
      case KEY.UP: if (state.focus >= COLUMNS) state.focus -= COLUMNS; break;
      case KEY.DOWN: state.focus = Math.min(n - 1, state.focus + COLUMNS); break;
      case KEY.ENTER: case KEY.PLAY: case KEY.PLAY_PAUSE: play(state.titles[state.focus]); return;
      case KEY.BACK: case KEY.ESC: exitApp(); return;
      default: return;
    }
    updateFocus();
  }

  // ---------- player ----------
  var video = $('video');

  async function play(title, keepPosition) {
    if (!title) return;
    show('player');
    state.playing = title;
    $('osd-title').textContent = title.title;
    $('spinner').hidden = false;
    showOsd();
    try {
      var p = await Api.play(title.id);
      var start = keepPosition !== undefined ? keepPosition : p.resume_at;
      // Do not resume within the last 2 minutes; start over instead.
      if (title.duration_seconds && start > title.duration_seconds - 120) start = 0;
      video.src = p.url;
      video.addEventListener('loadedmetadata', function once() {
        video.removeEventListener('loadedmetadata', once);
        if (start > 0) video.currentTime = start;
        video.play();
      });
      video.load();
    } catch (err) {
      $('spinner').hidden = true;
      if (handleAuthError(err)) return;
      toast('Cannot play: ' + err.message);
      stopPlayback();
    }
  }

  function saveProgress(force) {
    var t = state.playing;
    if (!t || !isFinite(video.currentTime)) return;
    var now = Date.now() / 1000;
    if (!force && now - state.lastSaved < PROGRESS_EVERY) return;
    state.lastSaved = now;
    var position = video.ended ? 0 : video.currentTime;
    t.resume_at = position;
    if (isFinite(video.duration)) t.duration_seconds = Math.round(video.duration);
    Api.saveProgress(t.id, position, isFinite(video.duration) ? video.duration : undefined).catch(function () {});
  }

  function stopPlayback() {
    saveProgress(true);
    video.pause();
    video.removeAttribute('src');
    video.load();
    state.playing = null;
    state.retried = false;
    loadLibrary();
  }

  function showOsd() {
    $('osd').classList.remove('hide');
    clearTimeout(state.osdTimer);
    state.osdTimer = setTimeout(function () { if (!video.paused) $('osd').classList.add('hide'); }, 4000);
  }

  function seekBy(delta) {
    if (!isFinite(video.duration)) return;
    video.currentTime = Math.max(0, Math.min(video.duration - 1, video.currentTime + delta));
  }

  function togglePlay() { if (video.paused) video.play(); else video.pause(); }

  function onPlayerKey(code) {
    showOsd();
    switch (code) {
      case KEY.ENTER: case KEY.SPACE: case KEY.PLAY_PAUSE: togglePlay(); break;
      case KEY.PLAY: video.play(); break;
      case KEY.PAUSE: video.pause(); break;
      case KEY.LEFT: case KEY.RW: seekBy(-SEEK_STEP); break;
      case KEY.RIGHT: case KEY.FF: seekBy(SEEK_STEP); break;
      case KEY.UP: seekBy(60); break;
      case KEY.DOWN: seekBy(-60); break;
      case KEY.BACK: case KEY.ESC: case KEY.BACKSPACE: case KEY.STOP: stopPlayback(); break;
    }
  }

  video.addEventListener('timeupdate', function () {
    $('osd-time').textContent = fmt(video.currentTime);
    $('osd-duration').textContent = fmt(video.duration);
    $('osd-progress').style.width = (video.duration ? (video.currentTime / video.duration) * 100 : 0) + '%';
    saveProgress(false);
  });
  video.addEventListener('waiting', function () { $('spinner').hidden = false; });
  video.addEventListener('playing', function () { $('spinner').hidden = true; showOsd(); });
  video.addEventListener('pause', function () { showOsd(); saveProgress(true); });
  video.addEventListener('ended', function () { saveProgress(true); stopPlayback(); });
  video.addEventListener('error', function () {
    if (!state.playing) return;
    // Most likely the signed link expired after a long pause: fetch a fresh one once.
    if (!state.retried) {
      state.retried = true;
      play(state.playing, video.currentTime || state.playing.resume_at);
      return;
    }
    toast('Playback failed. The file may use a codec this TV cannot play (see scripts/convert.sh).');
    stopPlayback();
  });

  // ---------- input ----------
  document.addEventListener('keydown', function (e) {
    if (state.screen === 'library') onLibraryKey(e.keyCode);
    else if (state.screen === 'player') onPlayerKey(e.keyCode);
    else if (state.screen === 'pair' && (e.keyCode === KEY.BACK || e.keyCode === KEY.ESC)) exitApp();
    else return;
    e.preventDefault();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state.screen === 'player') { video.pause(); saveProgress(true); }
  });

  // ---------- start ----------
  registerKeys();
  if (Api.hasToken()) loadLibrary(); else startPairing();
})();
