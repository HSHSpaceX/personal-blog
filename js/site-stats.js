/* 网站数据：关于页「网站数据」板块（访问量 / 用户量 / 发表量 三张折线图）与全站统计埋点。
   只使用现有公开的 Supabase 接口，无需新增数据库迁移：
   - page_views（page_view_hit 写、匿名可读）：按日累计访问量 site:visit:YYYY-MM-DD，
     以及「登录用户」首次登录态访问记录 site:login:u:<uid>:<YYYY-MM-DD | none>；
   - profiles / content_items / content_revisions / comments：用户注册、已发布内容与审核通过的评论；
   - community_profile_facts：公开资料里每人最近一次登录态访问时间，仅在首次补齐历史登录用户时使用。
   所有日期统一按北京时间（UTC+8）自然日分桶。 */
(function (root) {
  'use strict';

  var doc = root.document;
  var config = root.BlogConfig || {};
  var SUPABASE_URL = config.SUPABASE_URL || '';
  var SUPABASE_KEY = config.SUPABASE_PUBLISHABLE_KEY || '';
  var TZ_OFFSET = 8 * 3600000; /* 北京时间，无夏令时 */
  var DAY_MS = 86400000;
  var VISIT_PREFIX = 'site:visit:';
  var LOGIN_PREFIX = 'site:login:u:';
  var UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  /* 桌面与窄屏两套画布：窄屏用更小的 viewBox，让刻度和标签保持可读字号。 */
  function layoutFor(compact) {
    return compact
      ? { width: 380, height: 264, left: 34, right: 10, top: 12, bottom: 28 }
      : { width: 800, height: 320, left: 44, right: 18, top: 16, bottom: 32 };
  }

  var COLORS = {
    blue: 'var(--stats-blue)',
    green: 'var(--stats-green)',
    orange: 'var(--stats-orange)',
    purple: 'var(--stats-purple)'
  };

  var TABS = [
    { key: 'visits', label: '访问量' },
    { key: 'users', label: '用户量' },
    { key: 'posts', label: '发表量' }
  ];

  var state = {
    loaded: false,
    failed: false,
    loading: null,
    selectedYear: 0,
    tab: 'visits',
    visits: {},
    legacyViews: 0,
    profiles: [],
    logins: {},
    loginChecked: {},
    articles: [],
    comments: [],
    moments: [],
    albums: [],
    years: []
  };

  /* ---------- 时间与格式化工具 ---------- */

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function dayKeyFromDate(date) {
    var shifted = new Date(date.getTime() + TZ_OFFSET);
    return shifted.getUTCFullYear() + '-' + pad2(shifted.getUTCMonth() + 1) + '-' + pad2(shifted.getUTCDate());
  }

  function dayKey(value) {
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    if (!value) return '';
    var date = value instanceof Date ? value : new Date(value);
    if (isNaN(date.getTime())) return '';
    return dayKeyFromDate(date);
  }

  function todayKey() {
    return dayKeyFromDate(new Date());
  }

  function yearOf(key) {
    return Number(String(key || '').slice(0, 4)) || 0;
  }

  function daysOfYear(year) {
    var start = Date.UTC(year, 0, 1);
    var end = Date.UTC(year + 1, 0, 1);
    var count = Math.round((end - start) / DAY_MS);
    var days = [];
    for (var i = 0; i < count; i++) {
      var d = new Date(start + i * DAY_MS);
      days.push(d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()));
    }
    return days;
  }

  function dayIndex(year, key) {
    var parts = String(key).split('-');
    if (Number(parts[0]) !== year) return -1;
    return Math.round((Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])) - Date.UTC(year, 0, 1)) / DAY_MS);
  }

  function monthStartIndex(year, month) {
    return Math.round((Date.UTC(year, month, 1) - Date.UTC(year, 0, 1)) / DAY_MS);
  }

  function formatCnDate(key) {
    var parts = String(key || '').split('-');
    if (parts.length !== 3) return String(key || '');
    return parts[0] + '年' + Number(parts[1]) + '月' + Number(parts[2]) + '日';
  }

  function formatCnMonthDay(key) {
    var parts = String(key || '').split('-');
    return parts.length === 3 ? Number(parts[1]) + '月' + Number(parts[2]) + '日' : String(key || '');
  }

  function fmt(value) {
    var n = Number(value) || 0;
    try {
      return n.toLocaleString('zh-CN');
    } catch (e) {
      return String(n);
    }
  }

  function fmtAxis(value) {
    if (value >= 10000) {
      var w = value / 10000;
      return (Math.round(w * 10) / 10) + '万';
    }
    return fmt(value);
  }

  function round1(value) {
    return Math.round(value * 10) / 10;
  }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
    });
  }

  /* ---------- 网络请求 ---------- */

  function hasBackend() {
    return !!(SUPABASE_URL && SUPABASE_KEY && root.fetch);
  }

  function apiHeaders(extra) {
    var headers = { apikey: SUPABASE_KEY };
    if (extra) {
      for (var key in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, key)) headers[key] = extra[key];
      }
    }
    return headers;
  }

  function getJson(path) {
    if (!hasBackend()) return Promise.resolve(null);
    return root.fetch(SUPABASE_URL + '/rest/v1/' + path, {
      headers: apiHeaders(),
      credentials: 'omit'
    }).then(function (response) {
      return response.ok ? response.json() : null;
    }).catch(function () {
      return null;
    });
  }

  /* PostgREST 默认单次最多返回 1000 行，这里用 offset 翻页取全量。 */
  function getAll(path) {
    var collected = [];
    function page(offset) {
      var separator = path.indexOf('?') > -1 ? '&' : '?';
      return getJson(path + separator + 'limit=1000&offset=' + offset).then(function (rows) {
        if (!Array.isArray(rows)) return offset === 0 ? null : collected;
        for (var i = 0; i < rows.length; i++) collected.push(rows[i]);
        if (rows.length < 1000 || collected.length >= 20000) return collected;
        return page(offset + rows.length);
      });
    }
    return page(0);
  }

  function rpc(name, body) {
    if (!hasBackend()) return Promise.resolve(null);
    return root.fetch(SUPABASE_URL + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: apiHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body || {}),
      credentials: 'omit'
    }).then(function (response) {
      return response.ok ? response.json() : null;
    }).catch(function () {
      return null;
    });
  }

  function hit(key) {
    if (!hasBackend() || !key) return Promise.resolve(null);
    return rpc('page_view_hit', { p_key: key });
  }

  /* ---------- 全站埋点 ---------- */

  function storageGet(key) {
    try { return root.localStorage.getItem(key); } catch (e) { return null; }
  }

  function storageSet(key, value) {
    try { root.localStorage.setItem(key, value); } catch (e) { /* 忽略隐私模式等存储受限场景 */ }
  }

  var visitPending = null;

  function trackPageVisit() {
    if (!hasBackend()) return Promise.resolve(null);
    if (doc && (doc.prerendering || doc.visibilityState === 'hidden')) return Promise.resolve(null);
    return hit(VISIT_PREFIX + todayKey());
  }

  /* 登录用户首次出现时写入一条 site:login:u:<uid>:<日期>，用于累计「登录用户量」。 */
  function trackLoginFirst(userId) {
    if (!hasBackend() || !UUID_PATTERN.test(String(userId || ''))) return;
    var flag = 'blog-login-first:' + userId;
    if (storageGet(flag)) return;
    var prefix = LOGIN_PREFIX + userId + ':';
    getJson('page_views?select=page_key&limit=100&page_key=' + encodeURIComponent('like.' + prefix + '*')).then(function (rows) {
      if (!Array.isArray(rows)) return;
      var recorded = rows.some(function (row) {
        var key = row && row.page_key;
        return typeof key === 'string' && key.indexOf(prefix) === 0 && /^\d{4}-\d{2}-\d{2}$/.test(key.slice(prefix.length));
      });
      if (recorded) {
        storageSet(flag, '1');
        return;
      }
      return hit(prefix + todayKey()).then(function (result) {
        if (result !== null) storageSet(flag, '1');
      });
    });
  }

  function bindTracking() {
    if (doc && doc.addEventListener) {
      doc.addEventListener('blog-visit-recorded', function (event) {
        var detail = event && event.detail;
        if (detail && detail.userId) trackLoginFirst(detail.userId);
      });
    }
    visitPending = trackPageVisit();
  }

  /* 本次页面访问的埋点完成后再读取当日数据（最多等待 2.5 秒），保证首次打开就能看到今天的访问量。 */
  function waitForVisit() {
    if (!visitPending) return Promise.resolve();
    return Promise.race([
      visitPending.catch(function () {}),
      new Promise(function (resolve) { root.setTimeout(resolve, 2500); })
    ]);
  }

  /* ---------- 数据加载 ---------- */

  function loadData() {
    if (!hasBackend()) {
      state.failed = true;
      return Promise.resolve(state);
    }
    return waitForVisit().then(function () {
      return Promise.all([
        getAll('page_views?select=page_key,views&order=page_key.asc&page_key=' + encodeURIComponent('like.' + VISIT_PREFIX + '*')),
        getAll('page_views?select=page_key&order=page_key.asc&page_key=' + encodeURIComponent('like.' + LOGIN_PREFIX + '*')),
        getAll('page_views?select=views&page_key=' + encodeURIComponent('not.like.site:*')),
        getAll('profiles?select=id,username,created_at&order=created_at.asc'),
        getAll('content_items?select=id,content_type,published_revision_id&deleted_at=is.null&published_revision_id=not.is.null'),
        getAll('content_revisions?select=id,resolved_at&status=eq.approved'),
        getAll('comments?select=id,created_at&status=eq.approved&order=created_at.asc')
      ]);
    }).then(function (results) {
      var visitRows = results[0];
      var loginRows = results[1];
      var otherRows = results[2];
      var profiles = results[3];
      var items = results[4];
      var revisions = results[5];
      var comments = results[6];
      if (!visitRows && !profiles && !items && !comments) {
        state.failed = true;
        return state;
      }

      var visits = {};
      (visitRows || []).forEach(function (row) {
        if (!row || typeof row.page_key !== 'string' || row.page_key.indexOf(VISIT_PREFIX) !== 0) return;
        var key = row.page_key.slice(VISIT_PREFIX.length);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return;
        visits[key] = (visits[key] || 0) + Math.max(0, Number(row.views) || 0);
      });

      var legacyViews = 0;
      (otherRows || []).forEach(function (row) {
        legacyViews += Math.max(0, Number(row && row.views) || 0);
      });

      var logins = {};
      var loginChecked = {};
      (loginRows || []).forEach(function (row) {
        if (!row || typeof row.page_key !== 'string' || row.page_key.indexOf(LOGIN_PREFIX) !== 0) return;
        var rest = row.page_key.slice(LOGIN_PREFIX.length);
        var separator = rest.lastIndexOf(':');
        if (separator < 1) return;
        var uid = rest.slice(0, separator);
        var value = rest.slice(separator + 1);
        if (!UUID_PATTERN.test(uid)) return;
        loginChecked[uid] = true;
        if (/^\d{4}-\d{2}-\d{2}$/.test(value) && (!logins[uid] || value < logins[uid])) logins[uid] = value;
      });

      var profileList = (profiles || []).filter(function (profile) {
        return profile && profile.id;
      }).map(function (profile) {
        return { id: profile.id, username: profile.username || '', date: dayKey(profile.created_at) };
      }).filter(function (profile) {
        return profile.date;
      });
      profileList.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });

      var revisionDates = {};
      (revisions || []).forEach(function (revision) {
        if (revision && revision.id) revisionDates[revision.id] = dayKey(revision.resolved_at);
      });

      var articles = [];
      var moments = [];
      var albums = [];
      (items || []).forEach(function (item) {
        if (!item || !item.published_revision_id) return;
        var date = revisionDates[item.published_revision_id];
        if (!date) return;
        if (item.content_type === 'article') articles.push(date);
        else if (item.content_type === 'moment') moments.push(date);
        else if (item.content_type === 'album') albums.push(date);
      });

      var commentDates = (comments || []).map(function (comment) {
        return dayKey(comment && comment.created_at);
      }).filter(Boolean);

      state.visits = visits;
      state.legacyViews = legacyViews;
      state.profiles = profileList;
      state.logins = logins;
      state.loginChecked = loginChecked;
      state.articles = articles;
      state.comments = commentDates;
      state.moments = moments;
      state.albums = albums;
      state.failed = false;
      state.loaded = true;

      return seedLogins(profileList).then(function () {
        rebuildYears();
        return state;
      });
    }).catch(function () {
      state.failed = true;
      return state;
    });
  }

  /* 补齐历史登录用户：公开资料 RPC 能拿到每位用户最近一次登录态访问时间。
     只对尚无任何 site:login:u 记录的用户查一次，并把结果写回 page_views（成功或标记未登录）。 */
  function seedLogins(profileList) {
    var pending = profileList.filter(function (profile) {
      return profile.username && !state.loginChecked[profile.id];
    }).slice(0, 80);
    if (!pending.length) return Promise.resolve();
    return Promise.all(pending.map(function (profile) {
      return rpc('community_profile_facts', { p_username: profile.username }).then(function (facts) {
        if (facts === null || facts === undefined) return;
        state.loginChecked[profile.id] = true;
        var date = facts && facts.last_visit_at ? dayKey(facts.last_visit_at) : '';
        if (date) {
          if (!state.logins[profile.id] || date < state.logins[profile.id]) state.logins[profile.id] = date;
          return hit(LOGIN_PREFIX + profile.id + ':' + date);
        }
        return hit(LOGIN_PREFIX + profile.id + ':none');
      }).catch(function () { /* 单个用户查询失败不影响整体图表 */ });
    })).then(function () {});
  }

  /* ---------- 年度与折线数据 ---------- */

  function earliestDataYear() {
    var min = null;
    function consider(date) {
      var year = yearOf(date);
      if (year && (min === null || year < min)) min = year;
    }
    Object.keys(state.visits).forEach(consider);
    state.profiles.forEach(function (profile) { consider(profile.date); });
    Object.keys(state.logins).forEach(function (uid) { consider(state.logins[uid]); });
    state.articles.concat(state.comments, state.moments, state.albums).forEach(consider);
    return min;
  }

  function rebuildYears() {
    var current = yearOf(todayKey());
    var earliest = earliestDataYear();
    if (earliest === null || earliest > current) earliest = current;
    if (earliest < current - 20) earliest = current - 20;
    var years = [];
    for (var year = current; year >= earliest; year--) years.push(year);
    state.years = years;
    if (years.indexOf(state.selectedYear) === -1) state.selectedYear = current;
  }

  function countYear(dates, year) {
    var prefix = year + '-';
    var count = 0;
    dates.forEach(function (date) { if (date && date.indexOf(prefix) === 0) count++; });
    return count;
  }

  function cumulativeSeries(dates, year, days, cutoff) {
    var n = days.length;
    var endOfYear = year + '-12-31';
    var startOfYear = year + '-01-01';
    var baseline = 0;
    var perDay = {};
    dates.forEach(function (date) {
      if (!date) return;
      if (date < startOfYear) baseline++;
      else if (date <= endOfYear) {
        var index = dayIndex(year, date);
        if (index >= 0 && index < n) perDay[index] = (perDay[index] || 0) + 1;
      }
    });
    var values = new Array(n);
    var running = baseline;
    for (var i = 0; i < n; i++) {
      running += perDay[i] || 0;
      values[i] = i <= cutoff ? running : null;
    }
    return values;
  }

  function cutoffIndex(year, days) {
    var today = todayKey();
    var todayYear = yearOf(today);
    if (year > todayYear) return -1;
    if (year === todayYear) return dayIndex(year, today);
    return days.length - 1;
  }

  function niceAxis(maxValue) {
    if (!(maxValue > 0)) return { max: 4, step: 1 };
    var rough = maxValue / 5;
    var pow = Math.pow(10, Math.floor(Math.log10(rough)));
    var bases = [1, 2, 5, 10];
    var step = 10 * pow;
    for (var i = 0; i < bases.length; i++) {
      if (bases[i] * pow >= rough) { step = bases[i] * pow; break; }
    }
    step = Math.max(1, Math.ceil(step));
    var top = Math.ceil(maxValue / step) * step;
    if (top <= maxValue) top += step;
    return { max: top, step: step };
  }

  function buildModel(tab, year) {
    var days = daysOfYear(year);
    var n = days.length;
    var cutoff = cutoffIndex(year, days);
    if (cutoff < 0) cutoff = 0;
    if (cutoff > n - 1) cutoff = n - 1;

    var model = {
      tab: tab,
      year: year,
      days: days,
      cutoff: cutoff,
      series: [],
      summary: [],
      foot: '',
      empty: '',
      ariaLabel: '',
      axisMax: 4,
      axisStep: 1,
      hoverMin: 0,
      hoverMax: cutoff
    };
    var today = todayKey();
    var currentYear = yearOf(today);

    if (tab === 'visits') {
      var firstDay = Object.keys(state.visits).sort()[0] || '';
      var visitDays = Object.keys(state.visits);
      var values = new Array(n);
      var yearTotal = 0;
      var trackedDays = 0;
      for (var i = 0; i < n; i++) {
        if (i <= cutoff && firstDay && days[i] >= firstDay) {
          values[i] = state.visits[days[i]] || 0;
          yearTotal += values[i];
          trackedDays++;
        } else {
          values[i] = null;
        }
      }
      var allTotal = state.legacyViews;
      visitDays.forEach(function (key) { allTotal += state.visits[key] || 0; });
      var todayVisits = state.visits[today] || 0;
      var yearRowCount = visitDays.filter(function (key) { return yearOf(key) === year; }).length;
      model.series = [{ key: 'visits', name: '访问量', color: COLORS.blue, values: values, area: true }];
      model.summary = [
        { label: year + ' 年访问量', value: fmt(yearTotal), sub: '页面访问（PV）' },
        year === currentYear
          ? { label: '今日访问', value: fmt(todayVisits), sub: formatCnMonthDay(today) }
          : { label: year + ' 年记录天数', value: fmt(yearRowCount), sub: '有访问记录的天数' },
        { label: '累计访问量', value: fmt(allTotal), sub: '含历史页面访问' }
      ];
      model.foot = firstDay
        ? '访问量按北京时间自然日累计全站页面访问次数，自 ' + formatCnDate(firstDay) + ' 起逐日记录。'
        : '访问量按北京时间自然日累计全站页面访问次数，将从今日起逐日记录。';
      model.ariaLabel = year + ' 年网站访问量折线图';
      if (!visitDays.length) {
        model.empty = '访问量将从今日起自动记录，明天再来就能看到折线啦。';
        model.hoverMin = cutoff;
        model.hoverMax = cutoff;
        return model;
      }
      if (!trackedDays) {
        model.empty = year + ' 年暂未开始记录访问量。';
        return model;
      }
    } else if (tab === 'users') {
      var profileDates = state.profiles.map(function (profile) { return profile.date; });
      var loginDates = Object.keys(state.logins).map(function (uid) { return state.logins[uid]; }).filter(Boolean);
      var totalValues = cumulativeSeries(profileDates, year, days, cutoff);
      var loginValues = cumulativeSeries(loginDates, year, days, cutoff);
      var newUsers = countYear(profileDates, year);
      model.series = [
        { key: 'total-users', name: '总用户量', color: COLORS.blue, values: totalValues },
        { key: 'login-users', name: '登录用户量', color: COLORS.green, values: loginValues }
      ];
      model.summary = [
        { label: '总用户量', value: fmt(profileDates.length), sub: '累计注册账号' },
        { label: '登录用户量', value: fmt(loginDates.length), sub: '曾登录访问本站' },
        { label: year + ' 年新增', value: fmt(newUsers), sub: '新注册用户' }
      ];
      model.foot = '总用户量为累计注册账号数；登录用户量为曾以登录状态访问本站的账号数，按首次记录日期累计。';
      model.ariaLabel = year + ' 年用户量折线图：总用户量与登录用户量';
      if (!profileDates.length && !loginDates.length) model.empty = '暂无用户数据。';
    } else {
      var articleCommentDates = state.articles.concat(state.comments);
      model.series = [
        { key: 'articles-comments', name: '文章+评论', color: COLORS.blue, values: cumulativeSeries(articleCommentDates, year, days, cutoff) },
        { key: 'moments', name: '动态', color: COLORS.orange, values: cumulativeSeries(state.moments, year, days, cutoff) },
        { key: 'albums', name: '图册', color: COLORS.purple, values: cumulativeSeries(state.albums, year, days, cutoff) }
      ];
      model.summary = [
        { label: '文章 + 评论', value: fmt(articleCommentDates.length), sub: '文章 ' + state.articles.length + ' · 评论 ' + state.comments.length },
        { label: '动态', value: fmt(state.moments.length), sub: year + ' 年新增 ' + countYear(state.moments, year) },
        { label: '图册', value: fmt(state.albums.length), sub: year + ' 年新增 ' + countYear(state.albums, year) }
      ];
      model.foot = '文章为已发布文章数，评论仅统计审核通过的公开评论；动态、图册按发布时间累计。';
      model.ariaLabel = year + ' 年发表量折线图：文章+评论、动态、图册';
      var hasAny = model.series.some(function (series) {
        for (var j = 0; j < series.values.length; j++) if (series.values[j] != null && series.values[j] > 0) return true;
        return false;
      });
      if (!hasAny) model.empty = '暂无发表数据。';
    }

    var max = 0;
    var minIdx = n;
    var maxIdx = 0;
    var anyValue = false;
    model.series.forEach(function (series) {
      for (var j = 0; j < n; j++) {
        if (series.values[j] == null) continue;
        anyValue = true;
        if (series.values[j] > max) max = series.values[j];
        if (j < minIdx) minIdx = j;
        if (j > maxIdx) maxIdx = j;
      }
    });
    var axis = niceAxis(max);
    model.axisMax = axis.max;
    model.axisStep = axis.step;
    model.hoverMin = anyValue ? minIdx : 0;
    model.hoverMax = anyValue ? maxIdx : cutoff;
    if (!anyValue && !model.empty) model.empty = '暂无数据。';
    return model;
  }

  /* ---------- SVG 折线图 ---------- */

  function monotonePath(pts) {
    var count = pts.length;
    if (!count) return '';
    if (count === 1) return 'M' + round1(pts[0][0]) + ',' + round1(pts[0][1]);
    if (count === 2) {
      return 'M' + round1(pts[0][0]) + ',' + round1(pts[0][1]) + 'L' + round1(pts[1][0]) + ',' + round1(pts[1][1]);
    }
    var dx = [];
    var delta = [];
    var slope = [];
    var i;
    for (i = 0; i < count - 1; i++) {
      dx[i] = pts[i + 1][0] - pts[i][0];
      delta[i] = dx[i] ? (pts[i + 1][1] - pts[i][1]) / dx[i] : 0;
    }
    slope[0] = delta[0];
    slope[count - 1] = delta[count - 2];
    for (i = 1; i < count - 1; i++) {
      slope[i] = delta[i - 1] * delta[i] <= 0 ? 0 : (delta[i - 1] + delta[i]) / 2;
    }
    for (i = 0; i < count - 1; i++) {
      if (delta[i] === 0) {
        slope[i] = 0;
        slope[i + 1] = 0;
        continue;
      }
      var a = slope[i] / delta[i];
      var b = slope[i + 1] / delta[i];
      var s = a * a + b * b;
      if (s > 9) {
        var t = 3 / Math.sqrt(s);
        slope[i] = t * a * delta[i];
        slope[i + 1] = t * b * delta[i];
      }
    }
    var d = 'M' + round1(pts[0][0]) + ',' + round1(pts[0][1]);
    for (i = 0; i < count - 1; i++) {
      var h = dx[i] / 3;
      d += 'C' + round1(pts[i][0] + h) + ',' + round1(pts[i][1] + slope[i] * h) + ' ' +
        round1(pts[i + 1][0] - h) + ',' + round1(pts[i + 1][1] - slope[i + 1] * h) + ' ' +
        round1(pts[i + 1][0]) + ',' + round1(pts[i + 1][1]);
    }
    return d;
  }

  function buildSvg(model) {
    var days = model.days;
    var n = days.length;
    var cutoff = model.cutoff;
    var compact = model.compact === true;
    var lay = layoutFor(compact);
    var W = lay.width;
    var H = lay.height;
    var L = lay.left;
    var R = lay.right;
    var T = lay.top;
    var B = lay.bottom;
    var plotW = W - L - R;
    var plotH = H - T - B;
    var bottom = T + plotH;
    var axisMax = model.axisMax;
    var step = model.axisStep;

    function xOf(index) {
      return L + (n > 1 ? index / (n - 1) : 0) * plotW;
    }
    function yOf(value) {
      return T + (1 - value / axisMax) * plotH;
    }

    var parts = [];
    parts.push('<svg viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true" preserveAspectRatio="xMidYMid meet">');
    parts.push('<defs>');
    model.series.forEach(function (series, idx) {
      if (!series.area) return;
      parts.push('<linearGradient id="statsAreaGrad' + idx + '" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0%" style="stop-color:' + series.color + ';stop-opacity:.2"/>' +
        '<stop offset="100%" style="stop-color:' + series.color + ';stop-opacity:0"/></linearGradient>');
    });
    parts.push('</defs>');

    var v;
    for (v = 0; v <= axisMax + 1e-9; v += step) {
      var y = yOf(v);
      parts.push('<line class="' + (v === 0 ? 'stats-grid-base' : 'stats-grid-line') + '" x1="' + L + '" y1="' + round1(y) + '" x2="' + (W - R) + '" y2="' + round1(y) + '"/>');
      parts.push('<text class="stats-y-label" x="' + (L - (compact ? 6 : 8)) + '" y="' + round1(y + 4) + '" text-anchor="end">' + escapeHtml(fmtAxis(v)) + '</text>');
    }

    for (var m = 0; m < 12; m++) {
      var index = monthStartIndex(model.year, m);
      if (index > n - 1) break;
      var mx = xOf(index);
      var minor = m % 2 === 1 ? ' stats-minor' : '';
      parts.push('<line class="stats-month-tick' + minor + '" x1="' + round1(mx) + '" y1="' + bottom + '" x2="' + round1(mx) + '" y2="' + (bottom + 4) + '"/>');
      if (compact && m % 2 === 1) continue;
      parts.push('<text class="stats-x-label' + minor + '" x="' + round1(mx) + '" y="' + (bottom + 16) + '" text-anchor="middle">' + (m + 1) + '月</text>');
    }

    model.series.forEach(function (series, idx) {
      var pts = [];
      for (var i = 0; i <= cutoff && i < n; i++) {
        if (series.values[i] != null) pts.push([xOf(i), yOf(series.values[i])]);
      }
      if (!pts.length) return;
      var d = monotonePath(pts);
      if (series.area && pts.length > 1) {
        parts.push('<path class="stats-area" d="' + d + ' L' + round1(pts[pts.length - 1][0]) + ',' + bottom + ' L' + round1(pts[0][0]) + ',' + bottom + ' Z" fill="url(#statsAreaGrad' + idx + ')"/>');
      }
      parts.push('<path class="stats-line" d="' + d + '" style="stroke:' + series.color + '"/>');
      var last = pts[pts.length - 1];
      parts.push('<circle class="stats-point-last" cx="' + round1(last[0]) + '" cy="' + round1(last[1]) + '" r="' + (pts.length === 1 ? 5 : 4) + '" style="fill:' + series.color + '"/>');
    });

    parts.push('<g class="stats-hover" style="display:none">');
    parts.push('<line class="stats-crosshair" x1="0" y1="' + T + '" x2="0" y2="' + bottom + '"/>');
    model.series.forEach(function (series, idx) {
      parts.push('<circle class="stats-hover-dot" data-series="' + idx + '" r="4.5" style="fill:' + series.color + ';display:none"/>');
    });
    parts.push('</g>');
    parts.push('<rect class="stats-hit" x="' + L + '" y="' + T + '" width="' + plotW + '" height="' + plotH + '" fill="transparent"/>');
    parts.push('</svg>');

    return {
      html: parts.join(''),
      geom: { width: W, height: H, left: L, n: n, plotW: plotW, bottom: bottom, compact: compact, xOf: xOf, yOf: yOf }
    };
  }

  var activeTooltipHide = null;
  var tooltipOutsideBound = false;

  function bindHover(container, model, geom) {
    var svg = container.querySelector('svg');
    if (!svg) return;
    var tip = container.querySelector('.stats-tooltip');
    if (!tip) {
      tip = doc.createElement('div');
      tip.className = 'stats-tooltip';
      container.appendChild(tip);
    }
    var hover = svg.querySelector('.stats-hover');
    var cross = svg.querySelector('.stats-crosshair');
    var dots = svg.querySelectorAll('.stats-hover-dot');
    var n = geom.n;
    var minIdx = model.hoverMin;
    var maxIdx = model.hoverMax;

    function indexFromEvent(event) {
      var rect = svg.getBoundingClientRect();
      if (!rect.width) return minIdx;
      var vbX = (event.clientX - rect.left) / rect.width * geom.width;
      var index = Math.round(((vbX - geom.left) / geom.plotW) * (n - 1));
      if (index < minIdx) index = minIdx;
      if (index > maxIdx) index = maxIdx;
      return index;
    }

    function show(index) {
      var x = geom.xOf(index);
      hover.style.display = '';
      cross.setAttribute('x1', round1(x));
      cross.setAttribute('x2', round1(x));
      var topY = geom.bottom;
      var rows = '';
      model.series.forEach(function (series, idx) {
        var value = series.values[index];
        var dot = dots[idx];
        if (!dot) return;
        if (value == null) {
          dot.style.display = 'none';
          return;
        }
        var y = geom.yOf(value);
        dot.style.display = '';
        dot.setAttribute('cx', round1(x));
        dot.setAttribute('cy', round1(y));
        if (y < topY) topY = y;
        rows += '<div class="stats-tooltip-row"><i class="stats-legend-dot" style="--dot:' + series.color + '"></i><span>' +
          escapeHtml(series.name) + '</span><strong>' + escapeHtml(fmt(value)) + '</strong></div>';
      });
      if (!rows) {
        hover.style.display = 'none';
        tip.classList.remove('is-visible');
        return;
      }
      tip.innerHTML = '<div class="stats-tooltip-title">' + escapeHtml(model.year + '年' + formatCnMonthDay(model.days[index])) + '</div>' + rows;
      tip.classList.add('is-visible');
      var svgRect = svg.getBoundingClientRect();
      var wrapRect = container.getBoundingClientRect();
      var px = (x / geom.width) * svgRect.width + (svgRect.left - wrapRect.left);
      var py = (topY / geom.height) * svgRect.height + (svgRect.top - wrapRect.top);
      var tipWidth = tip.offsetWidth;
      var wrapWidth = container.clientWidth;
      px = Math.max(tipWidth / 2 + 4, Math.min(wrapWidth - tipWidth / 2 - 4, px));
      py = Math.max(py, tip.offsetHeight + 10);
      tip.style.left = px + 'px';
      tip.style.top = py + 'px';
    }

    function hide() {
      hover.style.display = 'none';
      tip.classList.remove('is-visible');
      touchSticky = false;
    }

    var touchSticky = false;
    activeTooltipHide = hide;
    bindTooltipOutside();

    svg.addEventListener('pointerdown', function (event) {
      show(indexFromEvent(event));
      if (event.pointerType === 'touch') touchSticky = true;
    });
    svg.addEventListener('pointermove', function (event) {
      if (event.pointerType === 'touch' && !touchSticky) return;
      show(indexFromEvent(event));
    });
    svg.addEventListener('pointerup', function (event) {
      if (event.pointerType === 'touch') return; /* 触摸轻点后保持显示，点图表外或切换标签再收起 */
      hide();
    });
    svg.addEventListener('pointerleave', function (event) {
      if (event.pointerType === 'touch') return;
      hide();
    });
    svg.addEventListener('pointercancel', function () {
      hide(); /* 触摸被页面滚动等手势接管时收起 */
    });
  }

  /* 触摸屏上轻点图表后，提示保持显示；点到图表外任意位置时收起。 */
  function bindTooltipOutside() {
    if (tooltipOutsideBound || !doc) return;
    tooltipOutsideBound = true;
    doc.addEventListener('pointerdown', function (event) {
      var chart = byId('statsChart');
      if (chart && event.target && chart.contains(event.target)) return;
      if (activeTooltipHide) activeTooltipHide();
    });
  }

  /* ---------- DOM 渲染 ---------- */

  function byId(id) {
    return doc ? doc.getElementById(id) : null;
  }

  function emptyMarkup(message, withRetry) {
    return '<div class="stats-empty">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M3 3v18h18"/><path d="M7 15l3.5-4 3 2.5L17 8"/><circle cx="17" cy="8" r="1.4" fill="currentColor" stroke="none"/></svg>' +
      '<p>' + escapeHtml(message) + '</p>' +
      (withRetry ? '<button class="btn stats-retry" id="statsRetry" type="button">重新加载</button>' : '') +
      '</div>';
  }

  function renderYearSelect() {
    var select = byId('statsYearSelect');
    if (!select) return;
    var html = state.years.map(function (year) {
      return '<option value="' + year + '"' + (year === state.selectedYear ? ' selected' : '') + '>' + year + ' 年</option>';
    }).join('');
    if (select.innerHTML !== html) select.innerHTML = html;
    select.value = String(state.selectedYear);
  }

  function updateTabs() {
    if (!doc) return;
    var buttons = doc.querySelectorAll('#statsTabs .stats-tab');
    Array.prototype.forEach.call(buttons, function (button) {
      var active = button.getAttribute('data-tab') === state.tab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
      button.tabIndex = active ? 0 : -1;
    });
  }

  function renderLegend(model) {
    var el = byId('statsLegend');
    if (!el) return;
    if (!model || model.series.length < 2) {
      el.innerHTML = '';
      return;
    }
    el.innerHTML = model.series.map(function (series) {
      return '<span class="stats-legend-item"><i class="stats-legend-dot" style="--dot:' + series.color + '"></i>' + escapeHtml(series.name) + '</span>';
    }).join('');
  }

  function renderSummary(model) {
    var el = byId('statsSummary');
    if (!el) return;
    if (!model || !model.summary.length) {
      el.innerHTML = '';
      return;
    }
    el.innerHTML = model.summary.map(function (item) {
      return '<span class="stats-metric">' +
        '<span class="stats-metric-label">' + escapeHtml(item.label) + '</span>' +
        '<strong class="stats-metric-value">' + escapeHtml(item.value) + '</strong>' +
        (item.sub ? '<span class="stats-metric-sub">' + escapeHtml(item.sub) + '</span>' : '') +
        '</span>';
    }).join('');
  }

  function render(animate) {
    var section = byId('siteStats');
    if (!section) return;
    renderYearSelect();
    updateTabs();
    var chart = byId('statsChart');
    var foot = byId('statsFoot');
    if (!chart) return;
    activeTooltipHide = null;
    var compact = chart.clientWidth > 0 && chart.clientWidth < 560;
    chart.classList.toggle('is-compact', compact);

    if (state.failed) {
      renderLegend(null);
      renderSummary(null);
      if (foot) foot.textContent = '';
      chart.setAttribute('aria-label', '网站数据暂不可用');
      chart.innerHTML = emptyMarkup('暂时无法加载网站数据。', true);
      return;
    }
    if (!state.loaded) return;

    var model = buildModel(state.tab, state.selectedYear);
    model.compact = compact;
    renderLegend(model);
    renderSummary(model);
    if (foot) foot.textContent = model.foot || '';
    chart.setAttribute('aria-label', model.ariaLabel || '网站数据折线图');
    if (model.empty) {
      chart.innerHTML = emptyMarkup(model.empty, false);
      return;
    }
    var built = buildSvg(model);
    chart.innerHTML = built.html;
    if (animate !== false) {
      chart.classList.remove('is-swapping');
      void chart.offsetWidth;
      chart.classList.add('is-swapping');
    }
    bindHover(chart, model, built.geom);
  }

  function loadAndRender(silent) {
    if (state.loading) return state.loading;
    if (!silent) {
      var chart = byId('statsChart');
      if (chart && !state.loaded) chart.innerHTML = '<div class="stats-empty stats-empty--loading"><p>正在加载网站数据…</p></div>';
    }
    state.loading = loadData().then(function () {
      state.loading = null;
      if (!state.failed) {
        var current = yearOf(todayKey());
        if (state.years.indexOf(state.selectedYear) === -1) state.selectedYear = current;
      }
      render();
    }).catch(function () {
      state.loading = null;
      state.failed = true;
      render();
    });
    return state.loading;
  }

  function checkYear() {
    var current = yearOf(todayKey());
    if (!state.years.length || state.years[0] === current) return;
    var wasLatest = state.selectedYear === state.years[0];
    rebuildYears();
    if (wasLatest) state.selectedYear = current;
    if (state.loaded && !state.loading) render();
  }

  function initSection() {
    var section = byId('siteStats');
    if (!section) return;
    state.selectedYear = yearOf(todayKey());
    state.tab = 'visits';

    var yearSelect = byId('statsYearSelect');
    if (yearSelect) {
      yearSelect.addEventListener('change', function () {
        var year = Number(yearSelect.value);
        if (!year || year === state.selectedYear) return;
        state.selectedYear = year;
        render();
      });
    }

    var tabsEl = byId('statsTabs');
    if (tabsEl) {
      tabsEl.addEventListener('click', function (event) {
        var button = event.target.closest('.stats-tab');
        if (!button) return;
        var tab = button.getAttribute('data-tab');
        if (!tab || tab === state.tab) return;
        state.tab = tab;
        render();
      });
      tabsEl.addEventListener('keydown', function (event) {
        var keys = { ArrowLeft: -1, ArrowRight: 1, Home: -100, End: 100 };
        if (!Object.prototype.hasOwnProperty.call(keys, event.key)) return;
        event.preventDefault();
        var order = TABS.map(function (tab) { return tab.key; });
        var idx = order.indexOf(state.tab);
        if (event.key === 'Home') idx = 0;
        else if (event.key === 'End') idx = order.length - 1;
        else idx = (idx + keys[event.key] + order.length) % order.length;
        state.tab = order[idx];
        render();
        var next = tabsEl.querySelector('.stats-tab[data-tab="' + state.tab + '"]');
        if (next) next.focus();
      });
    }

    var chart = byId('statsChart');
    if (chart) {
      chart.addEventListener('click', function (event) {
        var retry = event.target.closest('#statsRetry');
        if (!retry) return;
        state.failed = false;
        state.loaded = false;
        state.loading = null;
        loadAndRender(false);
      });
    }

    loadAndRender(false);
    var resizeTimer = null;
    root.addEventListener('resize', function () {
      if (!state.loaded || state.loading) return;
      root.clearTimeout(resizeTimer);
      resizeTimer = root.setTimeout(function () {
        var chart = byId('statsChart');
        if (chart && chart.querySelector('svg')) render(false);
      }, 180);
    });
    root.setInterval(checkYear, 60000);
    root.setInterval(function () {
      if (!doc || !doc.hidden) loadAndRender(true);
    }, 900000);
  }

  bindTracking();

  if (doc) {
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', initSection);
    else initSection();
  }
})(typeof window === 'object' ? window : globalThis);