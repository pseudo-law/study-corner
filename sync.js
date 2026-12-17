/* Study Corner cloud sync ---------------------------------------------------
   Syncs flashcard sets, progress/streak, study docs, deletions and timer
   stats across devices through Firestore, reusing the same Firebase
   project as the shared album (separate "studyCorner" collection).

   The firebaseConfig is NEVER in this file or the repo: it is pasted once
   per device (or opened via a private sync link) and kept only in that
   browser's localStorage. Without a config, the site works exactly as
   before, fully offline/local.
--------------------------------------------------------------------------- */
(function () {
    "use strict";

    var CONFIG_KEY = "pixelStudy.fbConfig";
    var META_KEY = "pixelStudy.syncMeta.v1";
    var KEYS = {
        sets: "pixelStudy.sets.v1",
        progress: "pixelStudy.progress.v1",
        docs: "pixelStudy.docs.v1",
        deletedSets: "pixelStudy.deletedSets.v1",
        deletedDocs: "pixelStudy.deletedDocs.v1",
        albumUrl: "pixelStudy.albumUrl",
        letters: "pixelStudy.letters.v1",
        deletedLetters: "pixelStudy.deletedLetters.v1",
        openWhen: "pixelStudy.openWhen.v1",
        notes: "pixelStudy.notes.v1",
        deletedNotes: "pixelStudy.deletedNotes.v1",
        srs: "pixelStudy.srs.v1",
        timer: "babisTimer"
    };
    var KEY_BY_STORAGE = {};
    Object.keys(KEYS).forEach(function (k) { KEY_BY_STORAGE[KEYS[k]] = k; });

    var origSet = localStorage.setItem.bind(localStorage);
    var origRemove = localStorage.removeItem.bind(localStorage);

    function readJSON(k, fb) {
        try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? fb : v; }
        catch (e) { return fb; }
    }
    var meta = readJSON(META_KEY, {});
    if (!meta.deviceId) meta.deviceId = "dev-" + Date.now().toString(36) + "-" + Math.floor(Math.random() * 1e6);
    if (!meta.stamps) meta.stamps = {};
    function saveMeta() { origSet(META_KEY, JSON.stringify(meta)); }
    saveMeta();

    /* ---------- merge logic (pure, per key) ---------- */
    function itemTs(x) { return (x && (x.updatedAt || x.createdAt)) || 0; }
    function mergeById(a, b, tombstones) {
        var byId = {};
        (Array.isArray(a) ? a : []).concat(Array.isArray(b) ? b : []).forEach(function (item) {
            if (!item || !item.id) return;
            if (!byId[item.id] || itemTs(item) >= itemTs(byId[item.id])) byId[item.id] = item;
        });
        return Object.keys(byId).map(function (id) { return byId[id]; })
            .filter(function (item) { return !(tombstones && tombstones[item.id] > itemTs(item)); })
            .sort(function (x, y) { return itemTs(y) - itemTs(x); });
    }
    function mergeTombstones(a, b) {
        var out = {}, cutoff = Date.now() - 180 * 86400000;
        [a, b].forEach(function (src) {
            if (!src || typeof src !== "object") return;
            Object.keys(src).forEach(function (id) {
                if (src[id] > cutoff) out[id] = Math.max(out[id] || 0, src[id]);
            });
        });
        return out;
    }
    function mergeOpenWhen(local, remote) {
        var out = { opened: {} };
        [local, remote].forEach(function (src) {
            var opened = (src && src.opened) || {};
            Object.keys(opened).forEach(function (id) {
                if (!out.opened[id] || opened[id] < out.opened[id]) out.opened[id] = opened[id];
            });
        });
        return out;
    }
    function mergeValue(name, local, remote, ctx) {
        if (name === "sets") return mergeById(local, remote, ctx.deletedSets);
        if (name === "docs") return mergeById(local, remote, ctx.deletedDocs);
        if (name === "notes") return mergeById(local, remote, ctx.deletedNotes);
        if (name === "letters") return mergeById(local, remote, ctx.deletedLetters);
        if (name === "openWhen") return mergeOpenWhen(local, remote);
        if (name === "deletedSets" || name === "deletedDocs" || name === "deletedNotes" || name === "deletedLetters") return mergeTombstones(local, remote);
        if (name === "srs") {
            var out = {};
            [local, remote].forEach(function (src) {
                if (!src || typeof src !== "object") return;
                Object.keys(src).forEach(function (setId) {
                    out[setId] = out[setId] || {};
                    Object.keys(src[setId] || {}).forEach(function (k) {
                        var cur = out[setId][k], nxt = src[setId][k];
                        if (!cur || (nxt && nxt.last >= cur.last)) out[setId][k] = nxt;
                    });
                });
            });
            return out;
        }
        if (name === "progress") {
            var base = ctx.remoteNewer ? (remote || {}) : (local || {});
            var other = ctx.remoteNewer ? (local || {}) : (remote || {});
            var out = Object.assign({}, other, base);
            out.streak = Math.max(local && local.streak || 0, remote && remote.streak || 0);
            out.sessions = Math.max(local && local.sessions || 0, remote && remote.sessions || 0);
            return out;
        }
        if (name === "timer") {
            var tBase = ctx.remoteNewer ? (remote || {}) : (local || {});
            var tOther = ctx.remoteNewer ? (local || {}) : (remote || {});
            var tOut = Object.assign({}, tOther, tBase);
            ["focusSessionsCompleted", "totalFocusMinutes", "breaksTaken"].forEach(function (f) {
                tOut[f] = Math.max(local && local[f] || 0, remote && remote[f] || 0);
            });
            return tOut;
        }
        return ctx.remoteNewer ? remote : local;
    }
    // envelope: { v: value, ts: number, by: deviceId }
    function mergePayloads(local, remote) {
        local = local || {}; remote = remote || {};
        var tomb = {
            deletedSets: mergeTombstones(local.deletedSets && local.deletedSets.v, remote.deletedSets && remote.deletedSets.v),
            deletedDocs: mergeTombstones(local.deletedDocs && local.deletedDocs.v, remote.deletedDocs && remote.deletedDocs.v),
            deletedNotes: mergeTombstones(local.deletedNotes && local.deletedNotes.v, remote.deletedNotes && remote.deletedNotes.v),
            deletedLetters: mergeTombstones(local.deletedLetters && local.deletedLetters.v, remote.deletedLetters && remote.deletedLetters.v)
        };
        var out = {};
        Object.keys(KEYS).forEach(function (name) {
            var l = local[name], r = remote[name];
            if (!l && !r) return;
            var ctx = {
                deletedSets: tomb.deletedSets, deletedDocs: tomb.deletedDocs, deletedNotes: tomb.deletedNotes, deletedLetters: tomb.deletedLetters,
                remoteNewer: !!r && (!l || r.ts > l.ts)
            };
            var v = mergeValue(name, l && l.v, r && r.v, ctx);
            out[name] = {
                v: v,
                ts: Math.max(l && l.ts || 0, r && r.ts || 0),
                by: ctx.remoteNewer ? r.by : (l && l.by)
            };
        });
        return out;
    }
    function canonical(payload) {
        var out = {};
        Object.keys(KEYS).forEach(function (name) {
            if (payload && payload[name]) out[name] = { v: payload[name].v, ts: payload[name].ts };
        });
        return JSON.stringify(out);
    }

    /* ---------- local payload ---------- */
    function localPayload() {
        var out = {};
        Object.keys(KEYS).forEach(function (name) {
            var raw = localStorage.getItem(KEYS[name]);
            if (raw == null) return;
            var v;
            try { v = JSON.parse(raw); } catch (e) { v = raw; }
            out[name] = { v: v, ts: meta.stamps[name] || 0, by: meta.deviceId };
        });
        return out;
    }
    var applyingRemote = false;
    var lastSeen = {};
    function applyPayload(payload) {
        var changed = [];
        applyingRemote = true;
        try {
            Object.keys(KEYS).forEach(function (name) {
                if (!payload[name]) return;
                var next = JSON.stringify(payload[name].v);
                if (localStorage.getItem(KEYS[name]) !== next) {
                    origSet(KEYS[name], next);
                    changed.push(name);
                }
                lastSeen[name] = next;
                meta.stamps[name] = Math.max(meta.stamps[name] || 0, payload[name].ts || 0);
            });
            saveMeta();
        } finally { applyingRemote = false; }
        if (changed.length) refreshPage(changed);
        return changed;
    }
    function refreshPage(changed) {
        try {
            if (typeof sets !== "undefined" && typeof load === "function") {
                sets = load(KEYS.sets, []); // eslint-disable-line no-global-assign
            }
            if (typeof docs !== "undefined" && typeof load === "function") {
                docs = load(KEYS.docs, []); // eslint-disable-line no-global-assign
            }
            if (typeof renderAll === "function") renderAll();
            if (typeof renderDocsList === "function") renderDocsList();
            if (typeof renderNotes === "function") renderNotes();
            if (typeof renderOpenWhen === "function") renderOpenWhen();
            if (typeof renderNoteBanner === "function") renderNoteBanner();
            if (changed.indexOf("timer") !== -1 && typeof syncFromStorage === "function") syncFromStorage();
        } catch (e) { /* page without those globals */ }
    }

    /* ---------- config parsing (paste anything from Firebase console) ---------- */
    function parseConfig(text) {
        if (!text) return null;
        var cfg = {};
        ["apiKey", "authDomain", "projectId", "storageBucket", "messagingSenderId", "appId", "measurementId", "databaseURL"]
            .forEach(function (k) {
                var m = text.match(new RegExp(k + "\\s*[:=]\\s*[\"']([^\"']+)[\"']"));
                if (m) cfg[k] = m[1];
            });
        return cfg.apiKey && cfg.projectId ? cfg : null;
    }
    function getConfig() { return readJSON(CONFIG_KEY, null); }

    /* ---------- Firebase ---------- */
    var db = null, docRef = null, unsubscribe = null, lastRemote = null, pushTimer = null, status = "off";
    function loadFirebase() {
        if (window.firebase && window.firebase.firestore) return Promise.resolve();
        function script(src) {
            return new Promise(function (res, rej) {
                var s = document.createElement("script");
                s.src = src; s.onload = res; s.onerror = rej;
                document.head.appendChild(s);
            });
        }
        var base = "https://www.gstatic.com/firebasejs/10.12.2/";
        return script(base + "firebase-app-compat.js")
            .then(function () { return script(base + "firebase-firestore-compat.js"); });
    }
    function setStatus(s, label) {
        status = s;
        var pill = document.getElementById("syncPill");
        if (pill) pill.textContent = label;
        var st = document.getElementById("syncStatusText");
        if (st) st.textContent = label.replace(/^☁\s*/, "");
    }
    function connect(cfg) {
        setStatus("connecting", "☁ SYNCING…");
        return loadFirebase().then(function () {
            var app;
            try { app = window.firebase.app("studyCorner"); }
            catch (e) { app = window.firebase.initializeApp(cfg, "studyCorner"); }
            db = app.firestore();
            docRef = db.collection("studyCorner").doc("state");
            if (unsubscribe) unsubscribe();
            unsubscribe = docRef.onSnapshot(function (snap) {
                var remote = null;
                if (snap.exists) {
                    try { remote = JSON.parse(snap.data().payload || "null"); } catch (e) { remote = null; }
                }
                lastRemote = remote;
                var merged = mergePayloads(localPayload(), remote);
                applyPayload(merged);
                setStatus("on", "☁ SYNC ON");
                if (canonical(merged) !== canonical(remote)) schedulePush();
            }, function () { setStatus("error", "☁ SYNC ERROR"); });
        }).catch(function () { setStatus("error", "☁ SYNC ERROR"); });
    }
    function schedulePush() {
        if (!docRef) return;
        clearTimeout(pushTimer);
        pushTimer = setTimeout(push, 800);
    }
    function push() {
        if (!docRef) return;
        var merged = mergePayloads(localPayload(), lastRemote);
        applyPayload(merged);
        var payload = JSON.stringify(merged);
        if (payload.length > 950000) {
            // Firestore doc limit is 1 MiB; drop study docs from sync rather than fail everything.
            var trimmed = Object.assign({}, merged); delete trimmed.docs;
            payload = JSON.stringify(trimmed);
            setStatus("on", "☁ SYNC ON (docs too big)");
        }
        if (canonical(merged) === canonical(lastRemote)) return;
        docRef.set({ payload: payload, updatedAt: Date.now(), by: meta.deviceId })
            .then(function () { lastRemote = merged; if (status !== "on") setStatus("on", "☁ SYNC ON"); })
            .catch(function () { setStatus("error", "☁ SYNC ERROR"); });
    }

    /* Watch for local writes by polling. (Overriding localStorage.setItem
       is unreliable: Storage's named-property setter swallows it.) */
    Object.keys(KEYS).forEach(function (name) { lastSeen[name] = localStorage.getItem(KEYS[name]); });
    function checkLocalChanges() {
        if (applyingRemote) return;
        var dirty = false;
        Object.keys(KEYS).forEach(function (name) {
            var raw = localStorage.getItem(KEYS[name]);
            if (raw !== lastSeen[name]) {
                lastSeen[name] = raw;
                meta.stamps[name] = Date.now();
                dirty = true;
            }
        });
        if (dirty) { saveMeta(); schedulePush(); }
    }
    setInterval(checkLocalChanges, 1500);
    document.addEventListener("visibilitychange", function () {
        if (document.visibilityState === "hidden") { checkLocalChanges(); push(); }
    });

    /* ---------- sync link (private: contains the config, send only to her) ---------- */
    function b64urlEncode(str) {
        return btoa(unescape(encodeURIComponent(str))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    }
    function b64urlDecode(str) {
        str = str.replace(/-/g, "+").replace(/_/g, "/");
        while (str.length % 4) str += "=";
        return decodeURIComponent(escape(atob(str)));
    }
    function importFromHash() {
        var m = location.hash.match(/sync=([A-Za-z0-9\-_]+)/);
        if (!m) return false;
        try {
            var cfg = JSON.parse(b64urlDecode(m[1]));
            if (!cfg.apiKey || !cfg.projectId) return false;
            origSet(CONFIG_KEY, JSON.stringify(cfg));
            history.replaceState(null, "", location.pathname + location.search);
            return true;
        } catch (e) { return false; }
    }

    /* ---------- UI ---------- */
    function buildUI() {
        var style = document.createElement("style");
        style.textContent =
            "#syncPill{position:fixed;left:12px;bottom:12px;z-index:9998;background:#FFD23F;color:#2B2118;" +
            "border:3px solid #2B2118;box-shadow:4px 4px 0 #2B2118;padding:8px 12px;cursor:pointer;" +
            "font-family:'Press Start 2P',monospace;font-size:10px}" +
            "#syncPill:active{transform:translate(2px,2px);box-shadow:2px 2px 0 #2B2118}" +
            "#syncOverlay{position:fixed;inset:0;background:rgba(43,33,24,.55);z-index:9999;display:none;" +
            "align-items:center;justify-content:center;padding:16px}" +
            "#syncOverlay.open{display:flex}" +
            "#syncCard{background:#FFF3C4;color:#2B2118;border:4px solid #2B2118;box-shadow:8px 8px 0 #2B2118;" +
            "max-width:460px;width:100%;padding:20px;font-family:'VT323',monospace;font-size:20px}" +
            "#syncCard h3{font-family:'Press Start 2P',monospace;font-size:14px;margin:0 0 12px}" +
            "#syncCard textarea{width:100%;min-height:90px;border:3px solid #2B2118;background:#fff;" +
            "font-family:monospace;font-size:12px;padding:8px;box-sizing:border-box}" +
            "#syncCard .row{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}" +
            "#syncCard button{background:#FFD23F;color:#2B2118;border:3px solid #2B2118;box-shadow:3px 3px 0 #2B2118;" +
            "padding:9px 14px;cursor:pointer;font-family:'Press Start 2P',monospace;font-size:10px}" +
            "#syncCard button:active{transform:translate(2px,2px);box-shadow:1px 1px 0 #2B2118}" +
            "#syncCard .muted{opacity:.75;font-size:18px}";
        document.head.appendChild(style);

        var pill = document.createElement("button");
        pill.id = "syncPill";
        pill.type = "button";
        pill.textContent = getConfig() ? "☁ SYNCING…" : "☁ SYNC OFF";
        document.body.appendChild(pill);

        var overlay = document.createElement("div");
        overlay.id = "syncOverlay";
        overlay.innerHTML =
            '<div id="syncCard" role="dialog" aria-label="Cloud sync">' +
            "<h3>☁ CLOUD SYNC</h3>" +
            '<p>Status: <b id="syncStatusText">' + (getConfig() ? "connecting…" : "off — this device only") + "</b></p>" +
            '<p class="muted">Syncs flashcard sets, streak, study docs and timer stats across devices. ' +
            "Paste the same firebaseConfig as the shared album, once per device. It stays in this browser only — never in the code.</p>" +
            '<textarea id="syncConfigInput" spellcheck="false" placeholder="Paste firebaseConfig here…"></textarea>' +
            '<div class="row">' +
            '<button id="syncConnectBtn" type="button">CONNECT</button>' +
            '<button id="syncLinkBtn" type="button">COPY SYNC LINK</button>' +
            '<button id="syncOffBtn" type="button">TURN OFF</button>' +
            '<button id="syncCloseBtn" type="button">CLOSE</button>' +
            "</div>" +
            '<p class="muted">The sync link connects another device in one tap — send it privately, it contains the config.</p>' +
            "</div>";
        document.body.appendChild(overlay);

        pill.onclick = function () { overlay.classList.add("open"); };
        overlay.addEventListener("click", function (e) { if (e.target === overlay) overlay.classList.remove("open"); });
        document.getElementById("syncCloseBtn").onclick = function () { overlay.classList.remove("open"); };
        document.getElementById("syncConnectBtn").onclick = function () {
            var cfg = parseConfig(document.getElementById("syncConfigInput").value);
            if (!cfg) { alert("That doesn't look like a firebaseConfig — it needs apiKey and projectId."); return; }
            origSet(CONFIG_KEY, JSON.stringify(cfg));
            document.getElementById("syncConfigInput").value = "";
            connect(cfg);
        };
        document.getElementById("syncLinkBtn").onclick = function () {
            var cfg = getConfig();
            if (!cfg) { alert("Connect this device first, then copy the link for the other device."); return; }
            var url = new URL("study.html", location.href).href + "#sync=" + b64urlEncode(JSON.stringify(cfg));
            function done() { alert("Sync link copied. Send it privately — opening it connects that device."); }
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(url).then(done, function () { prompt("Copy this sync link:", url); });
            } else { prompt("Copy this sync link:", url); }
        };
        document.getElementById("syncOffBtn").onclick = function () {
            origRemove(CONFIG_KEY);
            if (unsubscribe) unsubscribe();
            unsubscribe = null; docRef = null; db = null; lastRemote = null;
            setStatus("off", "☁ SYNC OFF");
            var st = document.getElementById("syncStatusText");
            if (st) st.textContent = "off — this device only";
        };
    }

    /* ---------- boot ---------- */
    var imported = importFromHash();
    function boot() {
        buildUI();
        var cfg = getConfig();
        if (cfg) connect(cfg);
        if (imported) setTimeout(function () { alert("☁ Sync connected on this device! Sets, streak, docs and timer stats will now follow you."); }, 600);
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
    else boot();

    // exposed for tests
    window.__studySync = { mergePayloads: mergePayloads, parseConfig: parseConfig, canonical: canonical };
})();
