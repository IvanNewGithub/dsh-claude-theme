/**
 * dsh-claude-sidebar-feed — client half.
 *
 * Replaces the workspace tree inside `sidebar.workspaces` with a flat,
 * filterable session feed. Everything else in the app is untouched: all
 * chrome CSS is scoped to `div[class*="sidebarCol"]:has([data-sidebar-scrollport])`
 * (the left sidebar column while it is expanded), and component classes use
 * the `sbf-` prefix that collides with nothing upstream.
 */

window.__ModuleLoader__.load({
  id: "dsh-claude-sidebar-feed",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require("react");
    var h = React.createElement;
    var useState = React.useState;
    var useEffect = React.useEffect;
    var useMemo = React.useMemo;
    var useRef = React.useRef;

    var SHADOW = -10;
    var TOP_PILLS = 5;
    var RECENT_LIMIT = 50;
    /* Registered host workspaces get "<title>-<hex>" names for worktree
       clones; a trailing 6+ char hex tail marks the worktree twin. */
    var WORKTREE_RE = /-[0-9a-f]{6,40}$/i;
    var NOISE_RE = /^(привет|hi|hello|hey|test|тест|yo|ку|sup|new session|новая сессия|test task|q+)$/i;
    var NOISE_AGE_MS = 60 * 60 * 1000;

    function cls() {
      var out = [];
      for (var i = 0; i < arguments.length; i++) {
        var a = arguments[i];
        if (a) out.push(a);
      }
      return out.join(" ");
    }

    function baseName(p) {
      if (!p) return "";
      var s = String(p).replace(/[\\/]+$/, "");
      var i = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
      return i < 0 ? s : s.slice(i + 1);
    }

    function isWorktreeTitle(title) {
      return WORKTREE_RE.test(String(title || ""));
    }

    function stripHash(title) {
      return String(title || "").replace(WORKTREE_RE, "");
    }

    function relTime(at, now) {
      var d = Math.max(0, now - at);
      var m = Math.floor(d / 60000);
      if (m < 1) return "сейчас";
      if (m < 60) return m + " мин";
      var hh = Math.floor(m / 60);
      if (hh < 24) return hh + " ч";
      var dd = Math.floor(hh / 24);
      if (dd < 30) return dd + " д";
      var mm = Math.floor(dd / 30);
      if (mm < 12) return mm + " мес";
      return Math.floor(mm / 12) + " г";
    }

    /* ------------------------------------------------------------ icons */

    function svg(props) {
      return h("svg", {
        width: props.s || 13,
        height: props.s || 13,
        viewBox: "0 0 16 16",
        fill: "none",
        stroke: "currentColor",
        strokeWidth: props.w || 1.5,
        strokeLinecap: "round",
        strokeLinejoin: "round",
        "aria-hidden": "true",
        focusable: "false",
      }, props.c);
    }
    function IcFolder(p) {
      return svg({ s: p && p.s, c: h("path", { d: "M2.5 4v8a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H8L6.5 3.5h-3a1 1 0 0 0-1 1z" }) });
    }
    function IcBranch(p) {
      return svg({ s: p && p.s, c: [
        h("circle", { key: 1, cx: 5, cy: 4, r: 1.8 }),
        h("circle", { key: 2, cx: 5, cy: 12, r: 1.8 }),
        h("circle", { key: 3, cx: 11, cy: 7, r: 1.8 }),
        h("path", { key: 4, d: "M5 5.8v4.4M11 5.2c0 2.6-3.4 3-4.8 4.2" }),
      ] });
    }
    function IcSearch() {
      return svg({ c: [
        h("circle", { key: 1, cx: 7, cy: 7, r: 4.2 }),
        h("path", { key: 2, d: "M10.4 10.4 13.5 13.5" }),
      ] });
    }
    function IcOptions() {
      return svg({ c: [
        h("path", { key: 1, d: "M2.5 5h11M2.5 8h11M2.5 11h11" }),
        h("circle", { key: 2, cx: 5.5, cy: 5, r: 1.6, fill: "var(--sbf-card-bg, #F4F1EA)", stroke: "currentColor" }),
        h("circle", { key: 3, cx: 10, cy: 8, r: 1.6, fill: "var(--sbf-card-bg, #F4F1EA)", stroke: "currentColor" }),
        h("circle", { key: 4, cx: 7, cy: 11, r: 1.6, fill: "var(--sbf-card-bg, #F4F1EA)", stroke: "currentColor" }),
      ] });
    }
    function IcFolderPlus() {
      return svg({ c: [
        h("path", { key: 1, d: "M2.5 4.5v7a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V6.5a1 1 0 0 0-1-1H8L6.5 4h-3a1 1 0 0 0-1 1z" }),
        h("path", { key: 2, d: "M8 7.8v3.4M6.3 9.5h3.4" }),
      ] });
    }
    function IcDots() {
      return svg({ c: [
        h("circle", { key: 1, cx: 3.5, cy: 8, r: 1.2, fill: "currentColor", stroke: "none" }),
        h("circle", { key: 2, cx: 8, cy: 8, r: 1.2, fill: "currentColor", stroke: "none" }),
        h("circle", { key: 3, cx: 12.5, cy: 8, r: 1.2, fill: "currentColor", stroke: "none" }),
      ] });
    }
    function IcChevron(p) {
      return svg({ s: (p && p.s) || 10, c: h("path", { d: p && p.up ? "M3 10.5 8 5.5l5 5" : "M3 5.5 8 10.5l5-5" }) });
    }
    function IcExpand() {
      return svg({ s: 15, c: [
        h("path", { key: 1, d: "M6 2.5H3.5V5M10 2.5h2.5V5M6 13.5H3.5V11M10 13.5h2.5V11" }),
      ] });
    }
    function IcEdit() {
      return svg({ c: [
        h("path", { key: 1, d: "M9.2 3.4 12.6 6.8 5.8 13.6l-3.9.5.5-3.9z" }),
        h("path", { key: 2, d: "M8.4 4.2l3.4 3.4" }),
      ] });
    }

    /* ------------------------------------------------------------ model */

    function buildModel(wsSnap, list, statusMap, now, descriptions) {
      var items = (wsSnap && wsSnap.items) || [];
      var archived = {};
      ((wsSnap && wsSnap.archivedSessionIds) || []).forEach(function (id) { archived[id] = true; });
      var byId = (list && list.byId) || {};
      var ids = (list && list.ids) || [];

      var wsOf = {};
      items.forEach(function (w) {
        (w.sessionIds || []).forEach(function (sid) { wsOf[sid] = w; });
      });

      var coreByLower = {};
      items.forEach(function (w) {
        if (!isWorktreeTitle(w.title)) coreByLower[String(w.title || "").toLowerCase()] = w;
      });
      var core = [];
      var worktrees = [];
      var wtParentOf = {};
      items.forEach(function (w) {
        if (isWorktreeTitle(w.title)) {
          var parent = coreByLower[stripHash(w.title).toLowerCase()];
          if (parent) wtParentOf[w.workspaceId] = parent.workspaceId;
          else worktrees.push(w);
        } else {
          core.push(w);
        }
      });

      var act = {};
      function bump(pid, at, running) {
        var a = act[pid] || (act[pid] = { last: 0, running: false, count: 0 });
        a.count++;
        if (at > a.last) a.last = at;
        if (running) a.running = true;
      }

      var cards = [];
      ids.forEach(function (id) {
        var s = byId[id];
        if (!s || archived[id]) return;
        var st = statusMap && typeof statusMap.get === "function" ? statusMap.get(id) : null;
        var running = !!(st && st.running) || s.running === true;
        var pending = !!(st && st.pendingInteraction);
        var w = wsOf[id] || null;
        var projectId = w ? (wtParentOf[w.workspaceId] || w.workspaceId) : null;
        var inProgress = running || pending;
        var card = {
          id: id,
          title: s.displayTitle || s.title || id,
          updatedAt: s.updatedAt || 0,
          running: running,
          pending: pending,
          unread: !!(st && st.completionUnread),
          inProgress: inProgress,
          current: !!(s.retainedBy && s.retainedBy.mainView > 0),
          wid: w ? w.workspaceId : null,
          wpath: w ? w.path : "",
          projectId: projectId,
          badge: w ? stripHash(w.title) : baseName(s.cwd),
          isWt: !!(w && isWorktreeTitle(w.title)),
          looseWt: !!(w && isWorktreeTitle(w.title) && !wtParentOf[w.workspaceId]),
          cwd: s.cwd || "",
        };
        if (projectId) bump(projectId, card.updatedAt, inProgress);
        cards.push(card);
      });

      cards.forEach(function (c) {
        c.noise = !c.inProgress && NOISE_RE.test(c.title.trim()) && (now - c.updatedAt) > NOISE_AGE_MS;
      });

      function projectOf(w) {
        var a = act[w.workspaceId] || { last: Date.parse(w.updatedAt || "") || 0, running: false, count: 0 };
        var sidecar = descriptions && descriptions[w.workspaceId];
        return {
          id: w.workspaceId,
          title: w.title,
          path: w.path,
          description: w.description || (sidecar && sidecar.description) || "",
          last: a.last,
          running: a.running,
          count: a.count,
        };
      }
      var projects = core.map(projectOf);
      projects.sort(function (x, y) { return y.last - x.last; });
      var looseWts = worktrees.map(projectOf);
      looseWts.sort(function (x, y) { return y.last - x.last; });

      return { cards: cards, projects: projects, worktrees: looseWts };
    }

    /* ------------------------------------------------------------ pills */

    function Pill(props) {
      return h("button", {
        type: "button",
        className: cls("sbf-pill", props.active && "sbf-pill-on"),
        title: props.hint || props.children,
        onClick: props.onClick,
        onContextMenu: props.onContextMenu,
      },
        props.dot ? h("span", { className: "sbf-pill-dot" }) : null,
        h("span", null, props.children),
        props.trail || null);
    }

    /* ------------------------------------------------------------ card */

    function Card(props) {
      var c = props.card;
      var onMenu = function (e) {
        e.stopPropagation();
        var r = e.currentTarget.getBoundingClientRect();
        props.onMenu(c, { x: r.left, y: r.bottom + 4 });
      };
      var onBadge = function (e) {
        e.stopPropagation();
        props.onBadge(c);
      };
      var icon = c.isWt ? h(IcBranch, { s: 11 }) : h(IcFolder, { s: 11 });
      return h("div", {
        className: cls(
          "sbf-card",
          c.inProgress && "sbf-card-run",
          c.current && props.currentVisible && "sbf-card-on"),
        role: "button",
        tabIndex: 0,
        title: c.title,
        onClick: function () { props.onOpen(c); },
        onKeyDown: function (e) {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            props.onOpen(c);
          }
        },
        onDoubleClick: function () { props.onRename(c); },
      },
        h("div", { className: "sbf-card-r1" },
          c.inProgress ? h("span", { className: "sbf-spin", "aria-hidden": "true" }) : null,
          h("span", { className: "sbf-card-title" }, c.title)),
        h("div", { className: "sbf-card-r2" },
          h("button", {
            type: "button",
            className: "sbf-badge",
            title: c.wpath || c.cwd || "без проекта",
            onClick: onBadge,
          }, icon, h("span", { className: "sbf-badge-name" }, c.badge || "—")),
          h("span", { className: "sbf-time" }, relTime(c.updatedAt, props.now)),
          c.unread ? h("span", { className: "sbf-unread" }) : null),
        h("div", { className: "sbf-card-actions" },
          h("button", {
            type: "button",
            className: "sbf-mini-btn",
            "aria-label": "Действия над сессией",
            title: "Действия",
            onClick: onMenu,
          }, h(IcDots))));
    }

    /* ------------------------------------------------------------ main */

    function SidebarFeed(props) {
      var wide = props.wide !== false;
      var scroller = props.useSectionScroller ? props.useSectionScroller() : null;
      var nowState = useState(function () { return Date.now(); });
      var now = nowState[0];
      var setNow = nowState[1];
      var wsSnap = props.useWorkspaces ? props.useWorkspaces(function (s) { return s; }) : null;
      var list = props.useSessions ? props.useSessions(function (s) { return s; }) : null;
      var statusMap = props.useSessionStatus ? props.useSessionStatus(function (s) { return s; }) : null;
      var panelActive = props.usePanelInfo ? props.usePanelInfo(function (i) { return !!(i && i.activePanelId); }) : false;

      var filterState = useState("all");
      var filter = filterState[0], setFilter = filterState[1];
      var queryState = useState("");
      var query = queryState[0], setQuery = queryState[1];
      var searchState = useState(false);
      var searchOpen = searchState[0], setSearchOpen = searchState[1];
      var moreState = useState(false);
      var moreOpen = moreState[0], setMoreOpen = moreState[1];
      var optsState = useState(false);
      var optsOpen = optsState[0], setOptsOpen = optsState[1];
      var noiseState = useState(false);
      var noiseOpen = noiseState[0], setNoiseOpen = noiseState[1];
      var emptyState = useState(true);
      var showEmpty = emptyState[0], setShowEmpty = emptyState[1];
      var addState = useState(false);
      var adding = addState[0], setAdding = addState[1];
      var noteState = useState(null);
      var notice = noteState[0], setNotice = noteState[1];
      var descState = useState({});
      var descriptions = descState[0], setDescriptions = descState[1];
      var editorState = useState(null);
      var descEditor = editorState[0], setDescEditor = editorState[1];

      var inputRef = useRef(null);

      useEffect(function () {
        var t = setInterval(function () { setNow(Date.now()); }, 30000);
        return function () { clearInterval(t); };
      }, [setNow]);

      useEffect(function () {
        if (searchOpen && inputRef.current) inputRef.current.focus();
      }, [searchOpen]);

      useEffect(function () {
        if (typeof props.listDescriptions !== "function") return;
        var cancelled = false;
        props.listDescriptions().then(function (items) {
          if (!cancelled) setDescriptions(items || {});
        }).catch(function () {
          if (!cancelled) setNotice("Не удалось загрузить описания проектов");
        });
        return function () { cancelled = true; };
      }, [props.listDescriptions]);

      var model = useMemo(function () {
        return buildModel(wsSnap, list, statusMap, now, descriptions);
      }, [wsSnap, list, statusMap, now, descriptions]);

      var visibleProjects = useMemo(function () {
        return showEmpty ? model.projects : model.projects.filter(function (p) { return p.count > 0 || p.running; });
      }, [model, showEmpty]);

      var derived = useMemo(function () {
        var live = {};
        model.projects.concat(model.worktrees).forEach(function (p) { live[p.id] = true; });
        var effFilter = filter !== "all" && !live[filter] ? "all" : filter;
        var q = query.trim().toLowerCase();
        function hit(c) {
          if (effFilter !== "all" && c.projectId !== effFilter) return false;
          if (!q) return true;
          return c.title.toLowerCase().indexOf(q) >= 0
            || c.badge.toLowerCase().indexOf(q) >= 0
            || c.wpath.toLowerCase().indexOf(q) >= 0
            || c.cwd.toLowerCase().indexOf(q) >= 0;
        }
        var running = [];
        var recent = [];
        var noise = [];
        model.cards.forEach(function (c) {
          if (!hit(c)) return;
          if (c.inProgress) running.push(c);
          else if (c.noise) noise.push(c);
          else recent.push(c);
        });
        running.sort(function (a, b) { return b.updatedAt - a.updatedAt; });
        recent.sort(function (a, b) { return b.updatedAt - a.updatedAt; });
        return { running: running, recent: recent.slice(0, RECENT_LIMIT), noise: noise, q: q, effFilter: effFilter };
      }, [model, filter, query]);

      if (!wide) {
        var runningCount = model.cards.filter(function (c) { return c.inProgress; }).length;
        return h("div", { className: "sbf-rail" },
          h("button", {
            type: "button",
            className: "sbf-rail-btn",
            "aria-label": "Развернуть сайдбар",
            title: "Развернуть сайдбар",
            onClick: function () { if (props.expandSidebar) props.expandSidebar(); },
          }, h(IcExpand)),
          runningCount > 0 ? h("span", { className: "sbf-rail-dot" }) : null);
      }

      var effFilter = derived.effFilter;
      var topPills = visibleProjects.slice(0, TOP_PILLS);
      var overflow = visibleProjects.slice(TOP_PILLS);
      var looseOverflow = model.worktrees.filter(function (p) { return showEmpty || p.count > 0 || p.running; });
      var filterProject = null;
      if (effFilter !== "all") {
        filterProject = model.projects.concat(model.worktrees).filter(function (p) { return p.id === effFilter; })[0] || null;
      }
      var extraChip = filterProject && !topPills.some(function (p) { return p.id === effFilter; }) ? filterProject : null;

      var openSession = function (c) { if (props.open) props.open(c.id); };
      var menuFor = function (c, point) {
        if (props.openSessionMenu) props.openSessionMenu(c.id, c.title, point, "toggle");
      };
      var renameFor = function (c) {
        if (props.requestSessionRename) props.requestSessionRename(c.id, c.title);
      };
      var badgeClick = function (c) {
        if (c.projectId) setFilter(c.projectId === effFilter ? "all" : c.projectId);
      };
      var addWorkspace = function () {
        if (adding || typeof props.pickDirectory !== "function") return;
        setAdding(true);
        setNotice(null);
        Promise.resolve(props.pickDirectory()).then(function (path) {
          if (!path || typeof props.createWorkspace !== "function") return null;
          return props.createWorkspace({ path: path });
        }).then(function () {
          setAdding(false);
        }).catch(function (err) {
          setAdding(false);
          setNotice("Не удалось добавить папку: " + ((err && err.message) || err || "ошибка"));
        });
      };
      var startInFilter = function () {
        if (props.startSession) props.startSession(effFilter === "all" ? undefined : effFilter);
      };
      var openDescriptionEditor = function (project) {
        setDescEditor({
          workspaceId: project.id,
          title: project.title,
          path: project.path,
          draft: project.description || "",
          base: project.description || "",
          saving: false,
          error: null,
        });
      };
      useEffect(function () {
        var onEdit = function (event) {
          var detail = event.detail || {};
          openDescriptionEditor({
            id: detail.workspaceId,
            title: detail.title,
            path: detail.path,
            description: detail.description || "",
          });
        };
        window.addEventListener("dsh-claude-sidebar-feed:edit-description", onEdit);
        return function () { window.removeEventListener("dsh-claude-sidebar-feed:edit-description", onEdit); };
      }, []);
      var openWorkspaceMenu = function (project, event) {
        event.preventDefault();
        if (typeof props.openWorkspaceMenu === "function") {
          props.openWorkspaceMenu(project.id, project.path, project.title, { x: event.clientX, y: event.clientY }, project.description || "");
        } else {
          openDescriptionEditor(project);
        }
      };
      var saveDescription = function () {
        if (!descEditor || descEditor.saving || typeof props.saveDescription !== "function") return;
        var draft = descEditor.draft.trim();
        setDescEditor(Object.assign({}, descEditor, { saving: true, error: null }));
        props.saveDescription(descEditor.workspaceId, draft).then(function (saved) {
          setDescriptions(function (current) {
            var next = Object.assign({}, current);
            if (!saved.description) delete next[descEditor.workspaceId];
            else next[descEditor.workspaceId] = saved;
            return next;
          });
          setDescEditor(null);
        }).catch(function (err) {
          setDescEditor(function (current) {
            return current ? Object.assign({}, current, {
              saving: false,
              error: (err && err.message) || "Не удалось сохранить описание",
            }) : current;
          });
        });
      };

      function renderCard(c) {
        return h(Card, { key: c.id, card: c, now: now, currentVisible: !panelActive, onOpen: openSession, onMenu: menuFor, onBadge: badgeClick, onRename: renameFor });
      }

      var emptyAll = derived.running.length === 0 && derived.recent.length === 0 && derived.noise.length === 0;

      return h("div", { className: "sbf-root" },
        h("div", { className: "sbf-head", "data-sidebar-workspace-header": "" },
          h("span", { className: "sbf-head-label" }, "Сессии"),
          h("div", { className: "sbf-head-actions" },
            h("button", {
              type: "button",
              className: cls("sbf-icon-btn", searchOpen && "sbf-icon-on"),
              "aria-label": "Поиск по сессиям",
              title: "Поиск",
              onClick: function () {
                var next = !searchOpen;
                setSearchOpen(next);
                if (!next) setQuery("");
              },
            }, h(IcSearch)),
            h("button", {
              type: "button",
              className: cls("sbf-icon-btn", optsOpen && "sbf-icon-on"),
              "aria-label": "Настройки списка",
              title: "Настройки списка",
              onClick: function () { setOptsOpen(!optsOpen); setMoreOpen(false); },
            }, h(IcOptions)),
            typeof props.pickDirectory === "function" ? h("button", {
              type: "button",
              className: "sbf-icon-btn",
              "aria-label": "Добавить папку",
              title: "Добавить папку",
              disabled: adding,
              onClick: addWorkspace,
            }, h(IcFolderPlus)) : null),
          null),

        optsOpen ? h("div", { className: "sbf-opts" },
          h("div", { className: "sbf-opts-inner" },
            h("label", { className: "sbf-check" },
              h("input", {
                type: "checkbox",
                checked: showEmpty,
                onChange: function (e) { setShowEmpty(e.target.checked); },
              }),
              h("span", null, "Показывать пустые проекты")))) : null,

        searchOpen ? h("div", { className: "sbf-search" },
          h("input", {
            ref: inputRef,
            value: query,
            placeholder: "Поиск по сессиям…",
            onChange: function (e) { setQuery(e.target.value); },
            onKeyDown: function (e) {
              if (e.key === "Escape") {
                setQuery("");
                setSearchOpen(false);
              }
            },
          })) : null,

        h("div", { className: "sbf-pills-wrap" },
          h("div", { className: "sbf-pills" },
            h(Pill, {
              active: effFilter === "all",
              onClick: function () { setFilter("all"); },
            }, "Все"),
            topPills.map(function (p) {
              return h(Pill, {
                key: p.id,
                active: effFilter === p.id,
                dot: p.running,
                hint: p.path || p.title,
                onClick: function () { setFilter(effFilter === p.id ? "all" : p.id); },
                onContextMenu: function (event) { openWorkspaceMenu(p, event); },
              }, p.title);
            }),
            extraChip ? h(Pill, {
              active: true,
              dot: extraChip.running,
              hint: extraChip.path || extraChip.title,
              onClick: function () { setFilter("all"); },
            }, extraChip.title) : null,
            (overflow.length > 0 || looseOverflow.length > 0) ? h(Pill, {
              active: moreOpen,
              hint: "Остальные проекты",
              onClick: function () { setMoreOpen(!moreOpen); setOptsOpen(false); },
              trail: h(IcChevron),
            }, "Ещё") : null),
          moreOpen ? h("div", { className: "sbf-pop" },
            overflow.length > 0 ? h("div", { className: "sbf-pop-label" }, "Проекты") : null,
            overflow.map(function (p) {
              return h("button", {
                key: p.id,
                type: "button",
                className: "sbf-pop-item",
                title: p.path || p.title,
                onClick: function () { setFilter(p.id); setMoreOpen(false); },
                onContextMenu: function (event) { setMoreOpen(false); openWorkspaceMenu(p, event); },
              },
                h(IcFolder, { s: 11 }),
                h("span", { className: "sbf-pop-name" }, p.title),
                p.running ? h("span", { className: "sbf-pill-dot" }) : null,
                p.count > 0 ? h("span", { className: "sbf-pop-count" }, String(p.count)) : null);
            }),
            looseOverflow.length > 0 ? h("div", { className: "sbf-pop-label" }, "Ворктри") : null,
            looseOverflow.map(function (p) {
              return h("button", {
                key: p.id,
                type: "button",
                className: "sbf-pop-item",
                title: p.path || p.title,
                onClick: function () { setFilter(p.id); setMoreOpen(false); },
                onContextMenu: function (event) { setMoreOpen(false); openWorkspaceMenu(p, event); },
              },
                h(IcBranch, { s: 11 }),
                h("span", { className: "sbf-pop-name" }, p.title),
                p.running ? h("span", { className: "sbf-pill-dot" }) : null,
                p.count > 0 ? h("span", { className: "sbf-pop-count" }, String(p.count)) : null);
            })) : null),

        h("div", {
          className: "sbf-feed",
          "data-sidebar-list-area": "",
          ref: scroller ? scroller.bindScrollerRef : undefined,
        },
          derived.running.length > 0 ? h("div", { className: "sbf-sec" },
            h("div", { className: "sbf-sec-title" }, "Сейчас работают"),
            derived.running.map(renderCard)) : null,

          derived.recent.length > 0 ? h("div", { className: "sbf-sec" },
            h("div", { className: "sbf-sec-title" }, derived.q || effFilter !== "all" ? "Найдено" : "Недавние"),
            derived.recent.map(renderCard)) : null,

          filterProject ? h("div", { className: "sbf-desc" },
            h("div", { className: "sbf-desc-text" },
              h("div", { className: "sbf-desc-title" }, filterProject.title),
              h("div", { className: "sbf-desc-body" }, filterProject.description || "Описание проекта не задано")),
            h("button", {
              type: "button",
              className: "sbf-icon-btn",
              "aria-label": "Изменить описание проекта",
              title: "Изменить описание",
              onClick: function () { openDescriptionEditor(filterProject); },
            }, h(IcEdit))) : null,

          emptyAll ? h("div", { className: "sbf-empty" },
            effFilter !== "all" && filterProject
              ? h(React.Fragment, null,
                  h("div", null, "В проекте «" + filterProject.title + "» пока нет сессий"),
                  h("button", { type: "button", className: "sbf-empty-btn", onClick: startInFilter }, "+ Начать сессию"))
              : h(React.Fragment, null,
                  h("div", null, derived.q ? "Ничего не найдено" : "Сессий пока нет"),
                  !derived.q ? h("button", { type: "button", className: "sbf-empty-btn", onClick: startInFilter }, "+ Новая сессия") : null)) : null,

          derived.noise.length > 0 ? h("button", {
            type: "button",
            className: "sbf-spoiler",
            onClick: function () { setNoiseOpen(!noiseOpen); },
          },
            h(IcChevron, { up: noiseOpen }),
            h("span", null, "Мусорные сессии (" + derived.noise.length + ")")) : null,
          noiseOpen ? derived.noise.map(renderCard) : null),

        descEditor ? h("div", { className: "sbf-modal-veil", onClick: function () {
            if (!descEditor.saving) setDescEditor(null);
          } },
          h("div", {
            className: "sbf-modal",
            role: "dialog",
            "aria-modal": "true",
            "aria-label": "Описание проекта",
            onClick: function (event) { event.stopPropagation(); },
          },
            h("div", { className: "sbf-modal-title" }, "Описание проекта"),
            h("div", { className: "sbf-modal-sub" }, descEditor.title),
            h("textarea", {
              className: "sbf-desc-input",
              value: descEditor.draft,
              disabled: descEditor.saving,
              placeholder: "Опишите цель, стек и соглашения проекта…",
              "aria-label": "Описание проекта",
              onChange: function (event) {
                setDescEditor(Object.assign({}, descEditor, { draft: event.target.value, error: null }));
              },
              onKeyDown: function (event) {
                if (event.key === "Escape") setDescEditor(null);
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) saveDescription();
              },
            }),
            descEditor.error ? h("div", { className: "sbf-modal-error", role: "alert" }, descEditor.error) : null,
            h("div", { className: "sbf-modal-actions" },
              h("button", {
                type: "button",
                className: "sbf-empty-btn",
                disabled: descEditor.saving,
                onClick: function () { setDescEditor(null); },
              }, "Отмена"),
              h("button", {
                type: "button",
                className: "sbf-empty-btn sbf-primary-btn",
                disabled: descEditor.saving || descEditor.draft.trim() === descEditor.base,
                onClick: saveDescription,
              }, descEditor.saving ? "Сохранение…" : "Сохранить")))) : null,

        notice ? h("div", { className: "sbf-note", role: "status" },
          h("span", null, notice),
          h("button", { type: "button", className: "sbf-mini-btn", "aria-label": "Скрыть", onClick: function () { setNotice(null); } }, "✕")) : null,

        (moreOpen || optsOpen) ? h("div", {
          className: "sbf-veil",
          onClick: function () { setMoreOpen(false); setOptsOpen(false); },
        }) : null);
    }

    /* ------------------------------------------------------------ css */

    var SC = 'div[class*="sidebarCol"]:has([data-sidebar-scrollport])';

    var CSS = [
      /* warm canvas, opaque — no macOS vibrancy bleed-through */
      SC + "{--sbf-card-bg:#F4F1EA;background:#F4F1EA !important;background-color:#F4F1EA !important;opacity:1 !important;filter:none;backdrop-filter:none;-webkit-backdrop-filter:none;-webkit-mask-image:none;mask-image:none}",
      SC + ">[class*=\"_root\"]{background:#F4F1EA !important;backdrop-filter:none;-webkit-backdrop-filter:none}",
      SC + " [class*=\"scrollRegion\"]," + SC + " [class*=\"scrollArea\"]," + SC + " [class*=\"regionArea\"]," + SC + " [class*=\"topStrip\"]," + SC + " [class*=\"logoRow\"]," + SC + " [class*=\"footer\"]{background:#F4F1EA;backdrop-filter:none;-webkit-backdrop-filter:none}",
      /* an accent :focus-within ring around the column leaves a stray 1-2px
         line on the far left edge whenever a sidebar control has focus */
      SC + "," + SC + " *{outline:none !important}",

      /* Zone A — brand row and new-session bar */
      SC + " [class*=\"logoRow\"]{height:40px;padding:0 12px 0 10px}",
      SC + " [class*=\"brandName\"]{font-size:16px;font-weight:600;letter-spacing:.02em}",
      SC + " button[class*=\"newSession\"]{height:34px;margin:0 12px 10px;border-radius:8px;font-size:13px;font-weight:500}",

      /* Zone B — panels collapse into a deterministic 6-column grid */
      SC + " nav[class*=\"panelList\"]{display:grid;grid-template-columns:repeat(6,1fr);gap:5px;padding:0 12px 10px;margin-bottom:2px;border-bottom:1px solid rgba(25,25,24,.07)}",
      SC + " nav[class*=\"panelList\"]>*{min-width:0}",
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]," + SC + " nav[class*=\"panelList\"]>[class*=\"moreAnchor\"]{border-inline:0;position:relative;min-width:0}",
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Доска\"])," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Board\"])," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Канбан\"]){grid-row:1;grid-column:1/span 3}",
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Суперагент\"])," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Super Agent\"])," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Super agent\"]){grid-row:1;grid-column:4/span 3}",
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Задачи автоматизации\"])," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Автоматизация\"])," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Automations\"])," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Automation tasks\"])," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Automation\"]){grid-row:2;grid-column:1/span 3}",
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Плагины\"])," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Plugins\"]){grid-row:2;grid-column:4/span 2}",
      SC + " nav[class*=\"panelList\"]>[class*=\"moreAnchor\"]{grid-row:2;grid-column:6/span 1}",

      /* shorten the automation tab label so it fits its track */
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Задачи автоматизации\"]) [class*=\"panelTitle\"]{font-size:0}",
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Задачи автоматизации\"]) [class*=\"panelTitle\"]::after{content:\"Автоматизации\";font-size:11.5px}",
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Automation tasks\"]) [class*=\"panelTitle\"]{font-size:0}",
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Automation tasks\"]) [class*=\"panelTitle\"]::after{content:\"Automations\";font-size:11.5px}",

      /* grid tiles — tall first row, uniform 28px chips on the second */
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"] [class*=\"panelRow\"]," + SC + " nav[class*=\"panelList\"]>[class*=\"moreAnchor\"]{width:100%;min-width:0;min-height:28px;height:28px;padding:0 8px;border-inline:0;border-radius:8px;font-size:12px;color:#57544D;background:rgba(25,25,24,.035);gap:4px;justify-content:flex-start;overflow:hidden}",
      SC + " nav[class*=\"panelList\"]>[class*=\"moreAnchor\"]{display:inline-flex;align-items:center;justify-content:center;padding:0}",
      SC + " nav[class*=\"panelList\"]>[class*=\"moreAnchor\"] [class*=\"panelRow\"]{width:100%;height:28px;min-height:28px;border-radius:8px;background:rgba(25,25,24,.035);color:#57544D;justify-content:center;padding:0;gap:4px}",
      SC + " nav[class*=\"panelList\"]>[class*=\"moreAnchor\"] [class*=\"panelTitle\"]{display:none}",
      SC + " nav[class*=\"panelList\"] [class*=\"panelTitle\"]{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      SC + " nav[class*=\"panelList\"] [class*=\"panelRow\"] svg{width:13px;height:13px;flex:none}",
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Доска\"]) [class*=\"panelRow\"] svg," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Board\"]) [class*=\"panelRow\"] svg," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Суперагент\"]) [class*=\"panelRow\"] svg," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Super Agent\"]) [class*=\"panelRow\"] svg," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Super agent\"]) [class*=\"panelRow\"] svg{width:15px;height:15px}",
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Доска\"]) [class*=\"panelRow\"]," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Board\"]) [class*=\"panelRow\"]," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Суперагент\"]) [class*=\"panelRow\"]," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Super Agent\"]) [class*=\"panelRow\"]," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Super agent\"]) [class*=\"panelRow\"]{height:34px;min-height:34px;border-radius:8px;font-size:13px;font-weight:500;color:#3C3A35;background:rgba(25,25,24,.035);padding:0 10px}",
      SC + " nav[class*=\"panelList\"] [class*=\"panelRow\"]:hover{background:rgba(25,25,24,.08);color:#191918}",
      SC + " nav[class*=\"panelList\"] [class*=\"panelEntryActive\"] [class*=\"panelRow\"]," +
      SC + " nav[class*=\"panelList\"] [class*=\"panelEntryActive\"]{background:transparent}",
      SC + " nav[class*=\"panelList\"] [class*=\"panelEntryActive\"] [class*=\"panelRow\"]{background:#E6E2D8;color:#191918}",
      /* pins overlay chip labels on hover — the «Ещё» menu still offers unpin */
      SC + " nav[class*=\"panelList\"] [class*=\"panelUnpin\"]{display:none}",
      /* compact row-2 chips are text-only; icons kept on the tiles and «Ещё» */
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Задачи автоматизации\"]) [class*=\"panelRow\"] svg," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Автоматизация\"]) [class*=\"panelRow\"] svg," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Automations\"]) [class*=\"panelRow\"] svg," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Automation tasks\"]) [class*=\"panelRow\"] svg," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Automation\"]) [class*=\"panelRow\"] svg," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Плагины\"]) [class*=\"panelRow\"] svg," +
      SC + " nav[class*=\"panelList\"]>[class*=\"panelEntry\"]:has([aria-label=\"Plugins\"]) [class*=\"panelRow\"] svg{display:none}",

      /* Zone C — the feed itself (component classes, global prefix) */
      ".sbf-root{position:relative;flex:none;max-height:100cqh;min-height:0;display:flex;flex-direction:column;box-sizing:border-box;color:#191918}",
      ".sbf-head{flex:none;display:flex;align-items:center;justify-content:space-between;gap:4px;height:32px;padding:4px 12px 0;position:relative}",
      ".sbf-head-label{font-size:11px;letter-spacing:.05em;font-weight:600;color:#8E8B82;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".sbf-head-actions{display:flex;align-items:center;gap:2px}",
      ".sbf-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:0;border-radius:5px;background:transparent;color:#8E8B82;cursor:pointer}",
      ".sbf-icon-btn:hover{background:rgba(25,25,24,.08);color:#3C3A35}",
      ".sbf-icon-btn:disabled{opacity:.4;cursor:default}",
      ".sbf-icon-on{background:rgba(25,25,24,.08);color:#191918}",
      ".sbf-search{flex:none;padding:4px 12px 2px}",
      ".sbf-search input{width:100%;height:30px;padding:0 8px;box-sizing:border-box;border:1px solid rgba(25,25,24,.12);border-radius:7px;background:rgba(255,255,255,.55);font-size:12.5px;color:#191918;outline:none}",
      ".sbf-search input:focus{border-color:#D97757}",
      ".sbf-search input::placeholder{color:#A3A09A}",
      ".sbf-pills-wrap{position:relative;flex:none}",
      ".sbf-pills{display:flex;flex-wrap:wrap;gap:5px;padding:6px 12px 8px}",
      ".sbf-pill{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 9px;border:1px solid transparent;border-radius:999px;background:rgba(25,25,24,.045);color:#57544D;font-size:12px;font-weight:500;cursor:pointer;max-width:100%}",
      ".sbf-pill>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}",
      ".sbf-pill:hover{background:rgba(25,25,24,.085);color:#191918}",
      ".sbf-pill-on{background:#E3DEC9;border-color:#C8C2AE;color:#191918}",
      ".sbf-pill-dot{flex:none;width:6px;height:6px;border-radius:50%;background:#D97757;animation:sbf-pulse 1.6s ease-in-out infinite}",
      "@keyframes sbf-pulse{0%,100%{opacity:1}50%{opacity:.25}}",

      ".sbf-feed{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding-bottom:10px;scrollbar-width:thin}",
      ".sbf-sec{padding-top:2px}",
      ".sbf-sec-title{padding:8px 14px 3px;font-size:11px;letter-spacing:.05em;font-weight:600;color:#8E8B82;text-transform:uppercase}",

      ".sbf-card{position:relative;margin:2px 8px;padding:7px 26px 7px 10px;border-radius:8px;cursor:pointer}",
      "@media (hover:hover){.sbf-card:hover{background:rgba(25,25,24,.045)}}",
      ".sbf-card:focus-visible{outline:2px solid rgba(217,119,87,.55);outline-offset:-2px}",
      ".sbf-card-on{background:#E6E3DA;box-shadow:inset 0 0 0 1px rgba(25,25,24,.08)}",
      ".sbf-card-run{background:rgba(217,119,87,.06);box-shadow:inset 0 0 0 1px rgba(217,119,87,.2)}",
      ".sbf-card-run.sbf-card-on{background:rgba(217,119,87,.13);box-shadow:inset 0 0 0 1px rgba(217,119,87,.3)}",
      ".sbf-card-r1{display:flex;align-items:center;gap:6px;font-size:13.5px;line-height:1.32;color:#191918}",
      ".sbf-card-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:450}",
      ".sbf-card-on .sbf-card-title{font-weight:600}",
      ".sbf-spin{flex:none;width:13px;height:13px;border-radius:50%;border:2px solid rgba(217,119,87,.25);border-top-color:#D97757;animation:sbf-rotate .8s linear infinite}",
      "@keyframes sbf-rotate{to{transform:rotate(360deg)}}",
      ".sbf-card-r2{display:flex;align-items:center;gap:5px;margin-top:3px;font-size:11.5px;line-height:1.25;color:#7A766E}",
      ".sbf-badge{display:inline-flex;align-items:center;gap:4px;max-width:64%;min-width:0;padding:0;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer}",
      "@media (hover:hover){.sbf-badge:hover{color:#191918}}",
      ".sbf-badge>svg{flex:none;opacity:.75}",
      ".sbf-badge-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}",
      ".sbf-time{margin-left:auto;flex:none;color:#8E8B82;font-variant-numeric:tabular-nums}",
      ".sbf-unread{flex:none;width:6px;height:6px;border-radius:50%;background:#D97757}",
      ".sbf-card-actions{position:absolute;top:5px;right:6px;display:flex;gap:2px;opacity:0;transition:opacity .12s ease}",
      "@media (hover:hover){.sbf-card:hover .sbf-card-actions,.sbf-card:focus-within .sbf-card-actions{opacity:1}}",
      "@media (hover:none){.sbf-card-actions{opacity:1}}",
      ".sbf-mini-btn{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:0;border-radius:5px;background:rgba(244,241,234,.92);color:#6B6860;cursor:pointer;font-size:11px}",
      ".sbf-mini-btn:hover{background:#E6E2D8;color:#191918}",

      ".sbf-spoiler{display:flex;align-items:center;gap:6px;width:calc(100% - 16px);margin:6px 8px 0;padding:6px 10px;border:0;border-radius:8px;background:transparent;color:#8E8B82;font-size:12px;text-align:left;cursor:pointer}",
      ".sbf-spoiler:hover{background:rgba(25,25,24,.045);color:#57544D}",
      ".sbf-empty{margin:16px 12px;padding:14px 10px;border:1px dashed rgba(25,25,24,.15);border-radius:10px;text-align:center;color:#8E8B82;font-size:12.5px;line-height:1.4}",
      ".sbf-empty-btn{margin-top:9px;height:26px;padding:0 11px;border:1px solid rgba(25,25,24,.15);border-radius:999px;background:rgba(255,255,255,.65);color:#191918;font-size:12px;cursor:pointer}",
      ".sbf-empty-btn:hover{background:#fff}",

      ".sbf-pop{position:absolute;left:8px;right:8px;top:100%;z-index:30;max-height:56%;overflow-y:auto;padding:4px;background:#FBFAF6;border:1px solid rgba(25,25,24,.1);border-radius:10px;box-shadow:0 8px 24px rgba(25,25,24,.14)}",
      ".sbf-pop-opts{top:100%;left:auto;right:8px;width:196px;box-sizing:border-box}",
      ".sbf-pop-label{padding:7px 8px 3px;font-size:10.5px;letter-spacing:.05em;font-weight:600;color:#8E8B82;text-transform:uppercase}",
      ".sbf-pop-item{display:flex;align-items:center;gap:6px;width:100%;padding:6px 8px;border:0;border-radius:6px;background:transparent;font-size:12.5px;color:#3C3A35;text-align:left;cursor:pointer}",
      ".sbf-pop-item:hover{background:rgba(25,25,24,.05)}",
      ".sbf-pop-item>svg{flex:none;opacity:.7}",
      ".sbf-pop-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".sbf-pop-count{flex:none;color:#A3A09A;font-size:11px;font-variant-numeric:tabular-nums}",
      ".sbf-opts{flex:none;padding:2px 12px 4px}",
      ".sbf-opts-inner{display:flex;align-items:center;border-radius:8px;background:rgba(25,25,24,.035)}",
      ".sbf-check{display:flex;align-items:center;gap:8px;width:100%;padding:7px 10px;font-size:12.5px;color:#3C3A35;cursor:pointer;border-radius:6px}",
      ".sbf-check:hover{background:rgba(25,25,24,.05)}",
      ".sbf-check input{accent-color:#D97757;margin:0}",
      ".sbf-veil{position:absolute;inset:0;z-index:25}",

      ".sbf-desc{flex:none;display:flex;align-items:flex-start;gap:8px;margin:0 12px 7px;padding:8px 10px;border:1px solid rgba(25,25,24,.1);border-radius:9px;background:rgba(255,255,255,.34)}",
      ".sbf-desc-text{flex:1;min-width:0}",
      ".sbf-desc-title{font-size:11px;font-weight:600;color:#57544D;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".sbf-desc-body{margin-top:2px;font-size:12px;line-height:1.35;color:#7A766E;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;white-space:pre-wrap}",
      ".sbf-modal-veil{position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;background:rgba(25,25,24,.28)}",
      ".sbf-modal{width:min(560px,calc(100vw - 32px));box-sizing:border-box;padding:18px;border-radius:14px;background:#FBFAF6;border:1px solid rgba(25,25,24,.12);box-shadow:0 18px 60px rgba(25,25,24,.22);color:#191918}",
      ".sbf-modal-title{font-size:16px;font-weight:600}",
      ".sbf-modal-sub{margin-top:3px;font-size:12px;color:#8E8B82;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".sbf-desc-input{box-sizing:border-box;width:100%;height:180px;min-height:120px;max-height:45vh;margin-top:12px;padding:10px;border:1px solid rgba(25,25,24,.14);border-radius:9px;background:rgba(255,255,255,.68);color:#191918;font:inherit;font-size:13px;line-height:1.45;resize:vertical;outline:none}",
      ".sbf-desc-input:focus{border-color:#D97757}",
      ".sbf-modal-error{margin-top:8px;font-size:12px;color:#9A3412}",
      ".sbf-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:12px}",
      ".sbf-primary-btn{background:#D97757;border-color:#D97757;color:#fff}",
      ".sbf-primary-btn:hover:not(:disabled){background:#C96648}",
      ".sbf-primary-btn:disabled,.sbf-empty-btn:disabled{opacity:.45;cursor:default}",
      ".sbf-note{flex:none;display:flex;align-items:center;gap:6px;margin:4px 12px 6px;padding:6px 9px;border-radius:8px;background:rgba(217,87,87,.08);border:1px solid rgba(217,87,87,.2);color:#8A3B2E;font-size:12px;line-height:1.35}",
      ".sbf-note>span{flex:1;min-width:0}",

      /* rail while the sidebar is collapsed */
      ".sbf-rail{display:flex;flex-direction:column;align-items:center;gap:10px;padding:2px 0;position:relative}",
      ".sbf-rail-btn{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border:0;border-radius:12px;background:transparent;color:#3C3A35;cursor:pointer}",
      ".sbf-rail-btn:hover{background:rgba(25,25,24,.07)}",
      ".sbf-rail-dot{width:7px;height:7px;border-radius:50%;background:#D97757;animation:sbf-pulse 1.6s ease-in-out infinite}",
    ].join("\n");

    /* ------------------------------------------------------------ apply */

    function apply(ctx) {
      var pickDirectory = function () {
        var svc = ctx.get("uiWorkspace");
        if (!svc || typeof svc.pickDirectory !== "function") {
          return Promise.resolve(null);
        }
        return svc.pickDirectory();
      };

      var menus = ctx.get("contextMenus");
      if (menus !== undefined && typeof menus.register === "function") {
        ctx.effect(function () {
          return menus.register({
            id: "dsh-claude-sidebar-feed.description",
            target: "workspace",
            order: 200,
            resolve: function (target) {
              var upstream = ctx.get("workspaces");
              if (upstream !== undefined && typeof upstream.setDescription === "function") return [];
              return [{
                id: "description",
                label: "Описание проекта",
                run: function () {
                  window.dispatchEvent(new CustomEvent("dsh-claude-sidebar-feed:edit-description", {
                    detail: {
                      workspaceId: target.workspaceId,
                      path: target.path,
                      title: target.displayTitle,
                      description: target.description || "",
                    },
                  }));
                },
              }];
            },
          });
        }, "dsh-claude-sidebar-feed: workspace description menu");
      }

      var slots = ctx.get("slots");
      if (slots !== undefined) {
        slots.inject("sidebar.workspaces", function () {
          return slots.register(
            {
              name: "sidebar.workspaces",
              priority: SHADOW,
              inject: function () {
                var uiWorkspace = ctx.get("uiWorkspace");
                var menus = ctx.get("contextMenus");
                var workspaces = ctx.get("workspaces");
                return {
                  pickDirectory: pickDirectory,
                  listDescriptions: function () {
                    return fetch("/api/dsh-claude-sidebar-feed/descriptions", { credentials: "same-origin" })
                      .then(function (response) {
                        if (!response.ok) throw new Error("HTTP " + response.status);
                        return response.json();
                      })
                      .then(function (body) { return body.descriptions || {}; });
                  },
                  saveDescription: function (workspaceId, description) {
                    return fetch("/api/dsh-claude-sidebar-feed/descriptions", {
                      method: "PUT",
                      credentials: "same-origin",
                      headers: { "content-type": "application/json" },
                      body: JSON.stringify({ workspaceId: workspaceId, description: description }),
                    }).then(function (response) {
                      return response.json().then(function (body) {
                        if (!response.ok) throw new Error(body.error || ("HTTP " + response.status));
                        return body.workspace;
                      });
                    });
                  },
                  open: uiWorkspace ? function (id) { uiWorkspace.openSession(id); } : undefined,
                  openSessionMenu: menus ? function (id, title, point, mode) {
                    var target = menus.active && menus.active.getSnapshot ? menus.active.getSnapshot() : null;
                    if (mode === "toggle" && target && target.kind === "session" && target.value.sessionId === id) menus.close();
                    else menus.open({ kind: "session", value: { sessionId: id, displayTitle: title } }, point);
                  } : undefined,
                  openWorkspaceMenu: menus ? function (workspaceId, path, title, point, description) {
                    menus.open({ kind: "workspace", value: { workspaceId: workspaceId, path: path, displayTitle: title, description: description } }, point);
                  } : undefined,
                  startSession: uiWorkspace ? function (workspaceId) { uiWorkspace.startSession(workspaceId); } : undefined,
                  createWorkspace: workspaces ? function (input) { return workspaces.create(input); } : undefined,
                };
              },
            },
            SidebarFeed,
          );
        });
      }

      ctx.effect(function () {
        var style = document.createElement("style");
        style.dataset.plugin = "dsh-claude-sidebar-feed";
        style.textContent = CSS;
        document.head.appendChild(style);
        return function () { style.remove(); };
      }, "dsh-claude-sidebar-feed:styles");
    }

    exports.name = "dsh-claude-sidebar-feed";
    exports.inject = ["slots"];
    exports.apply = apply;
    return module.exports;
  },
});
