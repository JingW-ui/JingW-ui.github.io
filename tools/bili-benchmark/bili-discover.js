/* bilibili-up-insight · 新晋 / 涨粉榜与近期动态（对应移动端 featured / rising 模块） */
(function () {
  'use strict';
  var BUI = window.BUI || (window.BUI = {});
  var LS_FANS_BASE = 'bui-fans-base-v1';

  var st = {
    loaded: false, loadingProfiles: false, profilesReady: false,
    subTab: 'rising', metric: 'all', sector: '全部',
    ups: [], dyn: [], dynLoaded: false, dynLoading: false,
    insights: {}, insightsLoading: false, progressText: '',
  };

  function snapshotData() { return window.BILI_RISING_UPS || { snapshot: '', ups: [] }; }
  function seeds() { return snapshotData().ups || []; }
  function snapshotAt() {
    var d = snapshotData().snapshot || '';
    var t = Date.parse(d + 'T00:00:00+08:00');
    return isFinite(t) ? Math.floor(t / 1000) : 0;
  }
  function snapshotDays() {
    var sa = snapshotAt();
    if (!sa) return 1;
    return Math.max(1, (Date.now() / 1000 - sa) / 86400);
  }

  BUI.loadDiscoverTab = function () {
    renderDiscover();
    if (!st.loaded && !st.loadingProfiles) refreshRisingProfiles();
  };

  async function refreshRisingProfiles(force) {
    var list = seeds();
    if (!list.length) return;
    st.ups = list.map(function (s) {
      return { mid: String(s.mid), name: s.name, tag: s.tag || '', badge: s.badge || '', reason: s.reason || '', face: picUrl(s.face || ''), fans: s.fans || 0, archiveCount: s.archiveCount || 0, likes: s.likes || 0, sector: s.sector || '其他', live: false };
    });
    renderDiscover();
    if (!state.login) { st.progressText = '当前展示离线策展快照。登录 B 站后可刷新实时粉丝、动态与点赞/互动洞察。'; renderDiscover(); return; }

    st.loadingProfiles = true; st.progressText = '';
    var base = BUI.lsGet(LS_FANS_BASE, {}), dirty = false;
    for (var i = 0; i < list.length; i += 4) {
      var batch = list.slice(i, i + 4);
      st.progressText = '正在刷新实时资料 ' + Math.min(list.length, i + 4) + ' / ' + list.length;
      var results = await Promise.all(batch.map(async function (s) {
        try {
          var info = await signedFetch('x/space/wbi/acc/info', Object.assign({ mid: s.mid, platform: 'web', web_location: 1550101 }, DM_PARAMS));
          var prof = info && info.code === 0 && info.data ? info.data : null;
          var fans = 0;
          try { var stj = await biliFetch('api', 'x/relation/stat', { vmid: s.mid }); if (stj && stj.code === 0 && stj.data) fans = Number(stj.data.follower) || 0; } catch (e) {}
          return { s: s, prof: prof, fans: fans };
        } catch (e) { return { s: s, prof: null, fans: 0 }; }
      }));
      results.forEach(function (r) {
        var up = st.ups.find(function (u) { return u.mid === String(r.s.mid); });
        if (!up) return;
        if (r.prof) {
          if (r.prof.name) up.name = r.prof.name;
          if (r.prof.face) up.face = picUrl(r.prof.face);
          if (r.prof.official && r.prof.official.title && !up.badge) up.badge = r.prof.official.title;
          up.live = true;
        }
        if (r.fans > 0) up.fans = r.fans;
        if (up.fans > 0) {
          if (!(up.mid in base)) { base[up.mid] = up.fans; dirty = true; }
          else {
            var delta = up.fans - base[up.mid];
            if (delta > 0) {
              var dt = delta >= 10000 ? (delta / 10000).toFixed(1) + ' 万' : String(delta);
              if (up.reason.indexOf('已追踪 +') < 0) up.reason = up.reason + '（已追踪 +' + dt + ' 粉）';
            }
          }
        }
      });
      renderDiscover();
      if (i + 4 < list.length) await sleep(90);
    }
    if (dirty) BUI.lsSet(LS_FANS_BASE, base);
    st.loadingProfiles = false; st.loaded = true; st.profilesReady = true; st.progressText = '';
    renderDiscover();
    if (st.metric === 'likes' || st.metric === 'interactions') ensureInsights(false);
  }

  async function ensureDynamics(force) {
    if (st.dynLoading) return;
    if (st.dynLoaded && !force) return;
    if (!state.login) { toast('近期动态需登录 B 站后拉取'); openLogin('查看新晋 UP 主近期动态需要登录 B 站'); return; }
    st.dynLoading = true; renderDiscover();
    var list = seeds(), dyn = [];
    for (var i = 0; i < list.length; i += 3) {
      var batch = list.slice(i, i + 3);
      var parts = await Promise.all(batch.map(async function (s) {
        try {
          var j = await signedFetch('x/space/wbi/arc/search', Object.assign({ mid: s.mid, pn: 1, ps: 2, order: 'pubdate', platform: 'web', web_location: 1550101 }, DM_PARAMS));
          var raw = (j && j.code === 0 && j.data && j.data.list && j.data.list.vlist) || [];
          return raw.map(function (v) {
            return { mid: String(s.mid), upName: s.name, sector: s.sector || '其他', video: { bvid: v.bvid, title: v.title || '', pic: picUrl(v.pic || ''), created: v.created || 0, length: parseDurSec(v.length), play: Number(v.play) || 0, danmaku: Number(v.video_review) || 0 } };
          });
        } catch (e) { return []; }
      }));
      parts.forEach(function (p) { dyn = dyn.concat(p); });
      st.progressText = '正在拉取近期动态 ' + Math.min(list.length, i + 3) + ' / ' + list.length;
      renderDiscover();
      if (i + 3 < list.length) await sleep(120);
    }
    dyn.sort(function (a, b) { return b.video.created - a.video.created; });
    st.dyn = dyn; st.dynLoaded = true; st.dynLoading = false; st.progressText = '';
    renderDiscover();
  }

  async function ensureInsights(force) {
    if (st.insightsLoading) return;
    if (st.dynLoaded && st.dyn.length && Object.keys(st.insights).length && !force) return;
    if (!state.login) { toast('点赞 / 互动洞察需登录 B 站'); return; }
    st.insightsLoading = true; renderDiscover();
    await ensureDynamics(force);
    var dyn = st.dyn, bvids = [], seen = {};
    dyn.forEach(function (d) { if (d.video.bvid && !seen[d.video.bvid]) { seen[d.video.bvid] = 1; bvids.push(d.video.bvid); } });
    var eng = {};
    for (var i = 0; i < bvids.length; i += 6) {
      var batch = bvids.slice(i, i + 6);
      var res = await Promise.all(batch.map(async function (bvid) {
        try {
          var j = await biliFetch('api', 'x/web-interface/view', { bvid: bvid });
          return { bvid: bvid, stat: j && j.code === 0 && j.data ? j.data.stat : null };
        } catch (e) { return { bvid: bvid, stat: null }; }
      }));
      res.forEach(function (r) { if (r.stat) eng[r.bvid] = r.stat; });
      st.progressText = '正在计算近期点赞 / 互动洞察 ' + Math.min(bvids.length, i + 6) + ' / ' + bvids.length;
      renderDiscover();
      if (i + 6 < bvids.length) await sleep(90);
    }
    var nowSec = Math.floor(Date.now() / 1000), byMid = {};
    dyn.forEach(function (d) {
      var s = eng[d.video.bvid];
      if (!s || !(s.view > 0)) return;
      var age = Math.max(1, Math.min(365, (nowSec - d.video.created) / 86400));
      var inter = (s.like || 0) + (s.coin || 0) + (s.favorite || 0) + (s.reply || 0) + (s.danmaku || 0) + (s.share || 0);
      var arr = byMid[d.mid] || (byMid[d.mid] = []);
      arr.push({ like: s.like || 0, inter: inter, view: s.view, age: age });
    });
    var ins = {};
    Object.keys(byMid).forEach(function (mid) {
      var arr = byMid[mid], likePer = 0, interPer = 0, lt = 0, it = 0, vt = 0;
      arr.forEach(function (x) { likePer += x.like / x.age; interPer += x.inter / x.age; lt += x.like; it += x.inter; vt += x.view; });
      var n = arr.length;
      ins[mid] = { likePerDay: likePer / n, interactPerDay: interPer / n, likeRate: vt ? lt / vt : 0, interactRate: vt ? it / vt : 0, sampleCount: n };
    });
    st.insights = ins; st.insightsLoading = false; st.progressText = '';
    renderDiscover();
  }

  function fanPerDay(up) {
    var seed = seeds().find(function (s) { return String(s.mid) === up.mid; });
    if (!seed || seed.fans <= 0 || up.fans <= 0) return 0;
    return Math.max(0, up.fans - seed.fans) / snapshotDays();
  }
  function isFanHot(up) {
    var seed = seeds().find(function (s) { return String(s.mid) === up.mid; });
    if (!seed || seed.fans <= 0 || up.fans <= 0) return false;
    var delta = Math.max(0, up.fans - seed.fans);
    if (delta <= 0) return false;
    return delta / snapshotDays() * 7 >= 10000;
  }
  function fanDeltaText(up) {
    var seed = seeds().find(function (s) { return String(s.mid) === up.mid; });
    if (!seed || seed.fans <= 0 || up.fans <= 0) return '粉丝增量暂缺';
    var delta = Math.max(0, up.fans - seed.fans);
    if (delta <= 0) return ''; // 无增量时不占一行，卡片更紧凑
    var days = Math.round(snapshotDays());
    return (days <= 1 ? '较快照' : '近 ' + days + ' 天') + ' +' + fmtNum(delta) + '粉';
  }

  function dynSkelGridHtml() {
    var out = '';
    for (var i = 0; i < 8; i++) {
      out += '<div class="bui-sk-card" aria-hidden="true"><span class="bui-sk-thumb bui-sk-shimmer"></span><span class="bui-sk-txt bui-sk-shimmer"></span><span class="bui-sk-txt short bui-sk-shimmer"></span></div>';
    }
    return '<div class="bui-vskel-grid bui-d-dyn-skel" aria-hidden="true">' + out + '</div>';
  }

  function renderDiscover() {
    var box = document.getElementById('discoverBody');
    if (!box) return;
    var html = '<div class="bui-d-topbar"><div class="bui-utabs">'
      + '<button type="button" class="bui-utab' + (st.subTab === 'rising' ? ' active' : '') + '" data-dsub="rising">新晋 / 涨粉榜</button>'
      + '<button type="button" class="bui-utab' + (st.subTab === 'dyn' ? ' active' : '') + '" data-dsub="dyn">近期动态</button></div>'
      + '<div class="bui-d-acts">'
      + '<button type="button" class="btn ghost sm bui-d-btn" data-dact="refresh-prof">' + (st.loadingProfiles ? '<span class="spinner"></span>刷新中…' : '刷新资料') + '</button>'
      + (st.subTab === 'rising'
        ? '<button type="button" class="btn ghost sm bui-d-btn" data-dact="load-ins">' + (st.insightsLoading ? '<span class="spinner"></span>加载中…' : '互动洞察') + '</button>'
        : '<button type="button" class="btn ghost sm bui-d-btn" data-dact="refresh-dyn">' + (st.dynLoading ? '<span class="spinner"></span>刷新中…' : '刷新动态') + '</button>')
      + '</div></div>';

    if (st.subTab === 'rising') {
      var sectors = ['全部'];
      seeds().forEach(function (s) { var sec = s.sector || '其他'; if (sectors.indexOf(sec) < 0) sectors.push(sec); });
      var metrics = [['all', '综合'], ['fans', '涨粉快'], ['likes', '点赞快'], ['interactions', '互动快']];
      var filtered = st.ups.filter(function (u) {
        if (st.sector !== '全部') { var sd = seeds().find(function (s) { return String(s.mid) === u.mid; }); if (!sd || (sd.sector || '其他') !== st.sector) return false; }
        return true;
      });
      if (st.metric === 'fans') filtered.sort(function (a, b) { return fanPerDay(b) - fanPerDay(a) || b.fans - a.fans; });
      else if (st.metric === 'likes') filtered.sort(function (a, b) { return ((st.insights[b.mid] || {}).likePerDay != null ? st.insights[b.mid].likePerDay : -1) - ((st.insights[a.mid] || {}).likePerDay != null ? st.insights[a.mid].likePerDay : -1); });
      else if (st.metric === 'interactions') filtered.sort(function (a, b) { return ((st.insights[b.mid] || {}).interactPerDay != null ? st.insights[b.mid].interactPerDay : -1) - ((st.insights[a.mid] || {}).interactPerDay != null ? st.insights[a.mid].interactPerDay : -1); });

      html += '<div class="bui-d-filter-row"><div class="bui-tabs bui-d-metrics">' + metrics.map(function (m) {
          return '<button type="button" class="bui-tab' + (st.metric === m[0] ? ' active' : '') + '" data-dmetric="' + m[0] + '">' + m[1] + '</button>';
        }).join('') + '</div>'
        + '<select class="sel bui-d-sector" id="buiDiscoSector" aria-label="按分区筛选">' + sectors.map(function (s) { return '<option value="' + esc(s) + '"' + (st.sector === s ? ' selected' : '') + '>' + (s === '全部' ? '全部分区' : esc(s)) + '</option>'; }).join('') + '</select></div>';
      if (!state.login && !st.loadingProfiles) html += '<div class="bui-warn-bar bui-d-warn">正在展示离线策展快照（' + esc(snapshotData().snapshot || '') + '）。<a href="javascript:void(0)" onclick="openLogin(\'登录后可刷新新晋榜实时粉丝、近期动态与互动洞察\')">扫码登录 B 站 →</a></div>';

      if (!filtered.length) {
        html += '<div class="bui-d-empty"><b>当前筛选下没有 UP 主</b><span>换个分区或切换指标看看</span></div>';
      } else {
        html += '<div class="bui-rise-grid">' + filtered.map(function (u, idx) {
          var ins = st.insights[u.mid];
          var deltaText = fanDeltaText(u);
          var metricLine = [deltaText, ins ? ('日均点赞 ' + fmtNum(Math.round(ins.likePerDay))) : ''].filter(Boolean).join(' · ');
          if (st.metric === 'fans') metricLine = fanPerDay(u) > 0 ? ('日均涨粉约 ' + fmtNum(Math.round(fanPerDay(u))) + (deltaText ? ' · ' + deltaText : '')) : '';
          else if (st.metric === 'likes') metricLine = ins ? ('日均点赞 ' + fmtNum(Math.round(ins.likePerDay)) + ' · 点赞率 ' + (ins.likeRate * 100).toFixed(1) + '%') : '选「互动洞察」查看日均点赞';
          else if (st.metric === 'interactions') metricLine = ins ? ('日均互动 ' + fmtNum(Math.round(ins.interactPerDay)) + ' · 互动率 ' + (ins.interactRate * 100).toFixed(1) + '%') : '选「互动洞察」查看日均互动';
          var vHtml = st.dyn.length ? st.dyn.filter(function (d) { return d.mid === u.mid; }).slice(0, 2).map(function (d) {
            return '<div class="bui-rise-v"><a href="https://www.bilibili.com/video/' + esc(d.video.bvid) + '" target="_blank" rel="noopener" class="bui-rise-vt">' + esc(d.video.title) + '</a><span class="hint">' + fmtNum(d.video.play) + '</span></div>';
          }).join('') : '';
          var rankCls = idx < 3 ? ' r' + (idx + 1) : '';
          var metaBits = [esc(u.sector), '粉丝 ' + fmtNum(u.fans)];
          if (u.badge) metaBits.push(esc(u.badge));
          var hot = isFanHot(u);
          var hotCls = hot ? ' is-hot' : '';
          return '<div class="bui-rise-card" role="button" tabindex="0" data-parse-mid="' + esc(u.mid) + '" title="点击解析该 UP 主"><div class="bui-rise-head">'
            + '<span class="bui-rise-rank' + rankCls + '">' + (idx + 1) + '</span>'
            + '<a class="bui-rise-face-link" href="https://space.bilibili.com/' + esc(u.mid) + '" target="_blank" rel="noopener" title="打开 B 站主页" aria-label="打开 ' + esc(u.name) + ' 的 B 站主页"><img class="bui-rise-face" loading="lazy" referrerpolicy="no-referrer" src="' + esc(u.face) + '" alt=""></a>'
            + '<div class="bui-rise-info"><div class="bui-rise-name"><span class="bui-rise-nm">' + esc(u.name) + '</span>' + (u.tag ? '<span class="sub-tag">' + esc(u.tag) + '</span>' : '') + '</div>'
            + '<div class="bui-rise-meta">' + metaBits.join(' · ') + '</div></div></div>'
            + '<div class="bui-rise-reason" title="' + esc(u.reason) + '">' + esc(u.reason) + '</div>'
            + ((metricLine || hot) ? '<div class="bui-rise-metric' + hotCls + '">' + esc(metricLine) + (hot ? '<span class="bui-rise-hot-tag">涨粉突出</span>' : '') + '</div>' : '')
            + (vHtml ? '<div class="bui-rise-videos">' + vHtml + '</div>' : '')
            + '</div>';
        }).join('') + '</div>';
      }
    } else {
      var secs = ['全部'];
      seeds().forEach(function (s) { var sec = s.sector || '其他'; if (secs.indexOf(sec) < 0) secs.push(sec); });
      var dyn = st.dyn.filter(function (d) { return st.sector === '全部' || d.sector === st.sector; });
      html += '<div class="bui-d-filter-row bui-d-dynbar"><span class="bui-d-count">新晋 UP 主最近投稿 <b>' + dyn.length + '</b> 条</span><select class="sel bui-d-sector" id="buiDiscoSector" aria-label="按分区筛选">' + secs.map(function (s) { return '<option value="' + esc(s) + '"' + (st.sector === s ? ' selected' : '') + '>' + (s === '全部' ? '全部分区' : esc(s)) + '</option>'; }).join('') + '</select></div>';
      if (st.dynLoading && !dyn.length) {
        html += dynSkelGridHtml();
      } else if (!dyn.length && !st.dynLoading) {
        html += '<div class="bui-d-empty"><b>' + (st.dynLoaded ? '当前分区暂无近期动态' : '还没有加载近期动态') + '</b><span>' + (st.dynLoaded ? '试试切换其他分区' : '加载这些新晋 UP 主的最新投稿') + '</span>' + (st.dynLoaded ? '' : '<button type="button" class="btn sm" data-dact="load-dyn">加载近期动态</button>') + '</div>';
      } else {
        html += '<div class="bui-vcard-grid bui-d-dyn-grid">' + dyn.map(function (d) {
          return BUI.videoCardHtml(d.video, {
            metaHtml: '<a href="javascript:void(0)" class="bui-d-up" data-parse-mid="' + esc(d.mid) + '">UP · ' + esc(d.upName) + '</a> · ' + fmtDate(d.video.created)
          });
        }).join('') + '</div>';
      }
    }
    box.innerHTML = html;
  }

  document.addEventListener('click', function (e) {
    var sub = e.target.closest('[data-dsub]');
    if (sub) {
      st.subTab = sub.getAttribute('data-dsub'); renderDiscover();
      if (st.subTab === 'dyn' && !st.dynLoaded && state.login) ensureDynamics(false);
      return;
    }
    var m = e.target.closest('[data-dmetric]');
    if (m) {
      st.metric = m.getAttribute('data-dmetric'); renderDiscover();
      if (st.metric === 'likes' || st.metric === 'interactions') ensureInsights(false);
      return;
    }
    var da = e.target.closest('[data-dact]');
    if (da) {
      var a = da.getAttribute('data-dact');
      if (a === 'refresh-prof') refreshRisingProfiles(true);
      else if (a === 'load-ins') ensureInsights(true);
      else if (a === 'refresh-dyn') ensureDynamics(true);
      else if (a === 'load-dyn') ensureDynamics(true);
      return;
    }
    var pm = e.target.closest('[data-parse-mid]');
    if (pm) {
      var innerLink = e.target.closest('a');
      if (innerLink && !/^javascript:/i.test(innerLink.getAttribute('href') || '')) return;
      BUI.parseUpMid(pm.getAttribute('data-parse-mid'));
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var card = e.target.closest('.bui-rise-card[data-parse-mid]');
    if (!card || e.target !== card) return;
    e.preventDefault();
    BUI.parseUpMid(card.getAttribute('data-parse-mid'));
  });

  document.addEventListener('change', function (e) {
    if (e.target.id === 'buiDiscoSector') { st.sector = e.target.value; renderDiscover(); }
  });
})();
