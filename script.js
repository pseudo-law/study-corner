const $ = (id) => document.getElementById(id);
const SETS_KEY = "pixelStudy.sets.v1";
const PROG_KEY = "pixelStudy.progress.v1";
let sets = load(SETS_KEY, []);
let editingId = null, activeSetId = null, session = null;
function load(k, fb) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? fb; } catch { return fb; } }
function save(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
function uid() { return "id-" + Date.now().toString(36) + "-" + Math.floor(Math.random() * 1e6); }
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function norm(s) { return String(s ?? "").trim().toLowerCase().replace(/\s+/g, " "); }
function toast(msg) { const t = $("toast"); t.textContent = msg; t.classList.remove("hidden"); clearTimeout(t._x); t._x = setTimeout(() => t.classList.add("hidden"), 2200); }
function getProgress() { return load(PROG_KEY, { streak: 0, lastDay: "", sessions: 0, best: null }); }
function setProgress(p) { save(PROG_KEY, p); renderStats(); }

// ---- Spaced repetition (Leitner boxes) ----
// Correct: box up, next review in INTERVALS_DAYS[box] days.
// Wrong/skip: back to box 0, due again in 10 minutes.
// State lives in its own key (synced by sync.js), keyed by set + question hash,
// so reordering cards doesn't lose progress.
const SRS_KEY = "pixelStudy.srs.v1";
const SRS_INTERVALS_DAYS = [0, 1, 2, 4, 7, 15, 30];
function cardKey(c) {
    const s = norm(c.q);
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return "c" + h.toString(36);
}
function getSrs() { return load(SRS_KEY, {}); }
function gradeCard(setId, card, ok) {
    if (!setId || !card) return null;
    const srs = getSrs();
    const setMap = srs[setId] || (srs[setId] = {});
    const k = cardKey(card);
    const prev = setMap[k] || { box: 0, due: 0, reps: 0, lapses: 0, last: 0 };
    const now = Date.now();
    let box, due;
    if (ok) {
        box = Math.min(prev.box + 1, SRS_INTERVALS_DAYS.length - 1);
        due = now + SRS_INTERVALS_DAYS[box] * 86400000;
    } else {
        box = 0;
        due = now + 10 * 60000;
    }
    const next = { box, due, reps: prev.reps + 1, lapses: prev.lapses + (ok ? 0 : 1), last: now };
    setMap[k] = next;
    save(SRS_KEY, srs);
    return next;
}
function srsStateFor(setId, card, srs) {
    return (srs || getSrs())[setId]?.[cardKey(card)] || null;
}
function dueCardsForSet(s, srs, now) {
    const map = (srs || getSrs())[s.id] || {};
    return s.cards.filter(c => {
        const st = map[cardKey(c)];
        return !st || st.due <= (now || Date.now());
    });
}
function totalDueCount() {
    const srs = getSrs(), now = Date.now();
    return sets.reduce((n, s) => n + dueCardsForSet(s, srs, now).length, 0);
}
function nextReviewLabel(st) {
    if (!st) return "";
    const mins = Math.round((st.due - Date.now()) / 60000);
    if (mins <= 15) return "in 10 minutes";
    const days = Math.round((st.due - Date.now()) / 86400000);
    if (days <= 1) return "tomorrow";
    return `in ${days} days`;
}
function startReview() {
    const srs = getSrs(), now = Date.now();
    let due = [];
    sets.forEach(s => {
        s.cards.forEach((c, i) => {
            const st = srsStateFor(s.id, c, srs);
            if (!st || st.due <= now) due.push({ ...c, _idx: i, _setId: s.id, _due: st ? st.due : Infinity });
        });
    });
    if (!due.length) {
        let next = Infinity;
        Object.values(srs).forEach(m => Object.values(m).forEach(st => { if (st.due > now) next = Math.min(next, st.due); }));
        toast(next === Infinity ? "Nothing due — all caught up! 🎉" : `All caught up! Next review ${new Date(next).toLocaleDateString()}`);
        return;
    }
    due.sort((a, b) => a._due - b._due);
    due = due.slice(0, 30);
    let mode = "type";
    const picked = document.querySelector('input[name="studyMode"]:checked');
    if (picked) mode = picked.value;
    if (mode === "mc" && due.length < 4) mode = "type";
    if (mode === "tf" && due.length < 2) mode = "type";
    shuffleArr(due);
    session = { setId: null, setTitle: "🔁 Review due", cards: due, idx: 0, correct: 0, wrong: 0, locked: false, results: [], mode, isReview: true, pool: sets.flatMap(s => s.cards.map(c => c.a)) };
    show("study"); renderCard();
}

function show(page) {
    document.querySelectorAll(".page").forEach(p => p.classList.remove("active"));
    $("page-" + page).classList.add("active");
    window.scrollTo({ top: 0 });
}
function cardCount(s) { return s.cards.length; }
function setCardHTML(s) {
    const due = dueCardsForSet(s).length;
    return `<div class="set-card"><h3>${esc(s.title)}</h3><p>${esc(s.description || "")}</p><p><b>${cardCount(s)} cards</b>${due ? ` · <b>🔁 ${due} due</b>` : " · ✅ all caught up"}</p><div class="row"><button class="btn primary" data-study="${s.id}">Study</button><button class="btn" data-open="${s.id}">Open</button></div></div>`;
}
function renderAll() {
    if (typeof renderNoteBanner === "function") renderNoteBanner();
    $("homeSets").innerHTML = sets.slice(0, 6).map(setCardHTML).join("") || "<p>No sets yet.</p>";
    $("allSets").innerHTML = sets.map(setCardHTML).join("") || "<p>No sets yet.</p>";
    document.querySelectorAll("[data-study]").forEach(b => b.onclick = () => startStudy(b.dataset.study));
    document.querySelectorAll("[data-open]").forEach(b => b.onclick = () => openDetail(b.dataset.open));
    renderStats();
}
function renderStats() {
    $("statSets").textContent = sets.length;
    $("statCards").textContent = sets.reduce((n, s) => n + s.cards.length, 0);
    const p = getProgress();
    $("statStreak").textContent = p.streak;
    const rb = $("goReviewBtn");
    if (rb) { const d = totalDueCount(); rb.textContent = d ? `🔁 Review due (${d})` : "🔁 Review due"; }
}
document.querySelectorAll(".nav-btn").forEach(b => b.addEventListener("click", () => {
    const n = b.dataset.nav;
    if (n === "create") openEditor(null);
    else { if (n === "progress") renderProgress(); if (n === "openwhen") renderOpenWhen(); show(n); renderAll(); }
}));
function blankCardRow(c = {}) {
    const d = document.createElement("div"); d.className = "card-row";
    d.innerHTML = `<label class="field"><span>Question *</span><input type="text" data-f="q" value="${esc(c.q || "")}" /></label>
<label class="field"><span>Correct answer *</span><input type="text" data-f="a" value="${esc(c.a || "")}" /></label>
<label class="field"><span>Alternatives (comma separated)</span><input type="text" data-f="alt" value="${esc(c.alt || "")}" /></label>
<label class="field"><span>Topic</span><input type="text" data-f="topic" value="${esc(c.topic || "")}" /></label>
<label class="field"><span>Explanation (optional)</span><input type="text" data-f="expl" value="${esc(c.expl || "")}" /></label>
<button class="btn danger" data-del>Delete card</button>`;
    d.querySelector("[data-del]").onclick = () => { if (document.querySelectorAll(".card-row").length <= 1) { toast("Keep at least 1 card"); return; } d.remove(); };
    return d;
}
function openEditor(id) {
    editingId = id;
    const s = sets.find(x => x.id === id);
    $("editorTitle").textContent = s ? "Edit set" : "Create a new set";
    $("setTitle").value = s?.title || ""; $("setDesc").value = s?.description || "";
    $("cardEditor").innerHTML = "";
    (s?.cards?.length ? s.cards : [{}, {}]).forEach(c => $("cardEditor").appendChild(blankCardRow(c)));
    show("create");
}
$("addCardBtn").onclick = () => $("cardEditor").appendChild(blankCardRow({}));
$("cancelEditBtn").onclick = () => { editingId = null; show("home"); renderAll(); };
$("goCreateBtn").onclick = () => openEditor(null);

const _leaveNoteBtn = $("leaveNoteBtn");
if (_leaveNoteBtn) _leaveNoteBtn.onclick = () => {
    const text = $("noteInput").value.trim();
    if (!text) { toast("Write a little note first 💛"); return; }
    const notes = getNotes();
    notes.unshift({ id: uid(), text, from: noteIdentity(), createdAt: Date.now(), updatedAt: Date.now() });
    save(NOTES_KEY, notes);
    $("noteInput").value = "";
    renderNotes();
    toast("Note left 💌 It will sync to her devices.");
};
const _fromMe = $("noteFromMe"), _fromBabi = $("noteFromBabi");
if (_fromMe) _fromMe.onclick = () => { localStorage.setItem("pixelStudy.noteFrom", "me"); renderNotes(); renderNoteBanner(); };
if (_fromBabi) _fromBabi.onclick = () => { localStorage.setItem("pixelStudy.noteFrom", "babi"); renderNotes(); renderNoteBanner(); };
const _noteBanner = $("newNoteBanner");
if (_noteBanner) _noteBanner.onclick = () => { renderProgress(); show("progress"); };


// ---- Open When letters ----
const BUILTIN_LETTERS = [
    { id: "ow-sad", title: "Open when you're sad", emoji: "🌧️", body: "Hey babi. I don't know what made today heavy, but you don't have to carry it alone, okay? Cry if you need to, rest if you need to. I'm right here — one message away, always. Tomorrow will be softer, I promise. ily." },
    { id: "ow-tired", title: "Open when you're tired", emoji: "🌙", body: "You've been working so hard and I see it, even when nobody else does. Close the books for a bit. Drink water, stretch, breathe. Resting is not quitting — it's how you keep going. I'm proud of you. ily." },
    { id: "ow-exam", title: "Open before an exam", emoji: "🍀", body: "Deep breath, babi. You studied for this. You don't need to be perfect — you just need to show what you know, one question at a time. Whatever happens, I'm proud of you already. Good luck, my smart girl. ily." },
    { id: "ow-miss", title: "Open when you miss me", emoji: "💛", body: "I miss you too — probably at the exact same moment you're reading this. Distance is just a number; you're with me in everything I do. Count the days with me, okay? We'll be together soon. ily." },
    { id: "ow-sleep", title: "Open when you can't sleep", emoji: "⭐", body: "Still awake? Then stay with me a little. Imagine I'm right there, holding your hand until your eyes get heavy. No more overthinking tonight — you did enough today. Sleep well, babi. Dream of me. ily." },
    { id: "ow-proud", title: "Open when you achieve something", emoji: "🏆", body: "YOU DID IT! I knew you could — I always knew. Screenshot this moment in your heart, babi, because you earned every bit of it. Celebrate, you deserve it. I'm the proudest. ily." },
    { id: "ow-because", title: "Open just because", emoji: "🌸", body: "No reason. I just wanted you to smile today. You're my favorite notification, my favorite person, my favorite everything. That's it. That's the letter. ily." },
    { id: "ow-christmas", title: "Open on Christmas", emoji: "🎄", unlockDate: "2026-12-25", body: "Merry Christmas, babi. 💛🎄 If you're reading this, the envelope finally opened — so here's your reward: a reminder that you're doing better than you think, and that you're loved more than you know. I made this little corner for you, and I hope today is kind to you. I hope this whole year was kind to you too — and on the days it wasn't, I hope I was able to make it a little softer for you. Happy end of the year, my love. We made it through another one together. Eat well today, rest, and don't stress too much, okay? No overthinking on Christmas. I'm so grateful to have you, babi. Grateful for your effort, your patience, your kindness, and just for being you. Thank you for the time we spend together, for every laugh and every conversation, and for all the joy and happiness you bring into my life. You're beautiful, you're enough, and I'm so proud of you — always. Merry Christmas, my babi. ily, today and every day after." },
    { id: "ow-newyear", title: "Open on New Year", emoji: "🎆", unlockDate: "2027-01-01", body: "Happy New Year, babi. 🎆💛 If you're reading this, we made it to another year together — and before anything else, I need you to know this: I appreciate you. Not just for the big things, but for all the small ones you think nobody notices. Your effort, your patience, your kindness, the way you keep trying even on days when you're tired and doubting yourself. I notice. I always notice. I love you — more than last year, and somehow I already know I'll love you even more this year. And babi, you're beautiful. Not just today, not just when you dress up — always. On your good days and your messy days, when you're confident and when you're shy. So please, never doubt yourself. Never doubt your worth, your strength, or how loved you are. On the days your mind tries to tell you otherwise, come back and read this again, okay? I'm so grateful to have you. Thank you for the time we spent together this year, for every laugh, every conversation, and all the joy and happiness you brought into my life. Whatever this new year brings — the good days, the hard days, and everything in between — I want to face it with you, right beside you. I look forward to spending another year with you, making more memories, and choosing you again and again, every single day. Happy New Year, my babi. ily, always." }
];
const LETTERS_KEY = "pixelStudy.letters.v1";
const OPENWHEN_KEY = "pixelStudy.openWhen.v1";
function getCustomLetters() { return load(LETTERS_KEY, []); }
function getAllLetters() { return BUILTIN_LETTERS.concat(getCustomLetters()); }
function getOpened() { return load(OPENWHEN_KEY, { opened: {} }).opened || {}; }
function letterLocked(l) {
    if (!l.unlockDate) return false;
    const unlock = new Date(l.unlockDate + "T00:00:00");
    return Date.now() < unlock.getTime();
}
function daysUntil(l) {
    const unlock = new Date(l.unlockDate + "T00:00:00");
    return Math.ceil((unlock.getTime() - Date.now()) / 86400000);
}
function renderOpenWhen() {
    const grid = $("openWhenGrid");
    if (!grid) return;
    const opened = getOpened();
    grid.innerHTML = getAllLetters().map(l => {
        const locked = letterLocked(l);
        const wasOpened = !!opened[l.id];
        const status = locked
            ? `🔒 Unlocks in ${daysUntil(l)} day${daysUntil(l) === 1 ? "" : "s"}`
            : wasOpened ? "💌 Opened — read again" : "✉️ Sealed — tap to open";
        return `<button class="set-card" data-letter="${l.id}" type="button" style="text-align:left;cursor:pointer">
            <div style="font-size:34px">${locked ? "🔒" : l.emoji || "💌"}</div>
            <h3>${esc(l.title)}</h3>
            <p class="muted">${status}</p>
            ${l.custom ? `<span class="btn danger" data-delletter="${l.id}" style="padding:2px 8px">✕ remove</span>` : ""}
        </button>`;
    }).join("");
    grid.querySelectorAll("[data-letter]").forEach(card => card.onclick = e => {
        if (e.target.dataset.delletter) return;
        openLetter(card.dataset.letter);
    });
    grid.querySelectorAll("[data-delletter]").forEach(b => b.onclick = e => {
        e.stopPropagation();
        if (!confirm("Remove this letter?")) return;
        recordDeletion("pixelStudy.deletedLetters.v1", b.dataset.delletter);
        save(LETTERS_KEY, getCustomLetters().filter(l => l.id !== b.dataset.delletter));
        renderOpenWhen();
    });
}
function openLetter(id) {
    const l = getAllLetters().find(x => x.id === id);
    if (!l) return;
    if (letterLocked(l)) { toast(`🔒 Not yet, babi — ${daysUntil(l)} day${daysUntil(l) === 1 ? "" : "s"} to go.`); return; }
    const state = load(OPENWHEN_KEY, { opened: {} });
    if (!state.opened[id]) { state.opened[id] = Date.now(); save(OPENWHEN_KEY, state); }
    const reader = $("letterReader");
    reader.classList.remove("hidden");
    $("letterReaderTitle").textContent = `${l.emoji || "💌"} ${l.title}`;
    $("letterReaderBody").textContent = l.body;
    renderOpenWhen();
    if (reader.scrollIntoView) reader.scrollIntoView({ behavior: "smooth", block: "start" });
}
const _addLetterBtn = $("addLetterBtn");
if (_addLetterBtn) _addLetterBtn.onclick = () => {
    const title = $("letterTitleInput").value.trim();
    const body = $("letterBodyInput").value.trim();
    const unlockDate = $("letterDateInput").value || "";
    if (!title || !body) { toast("Give the letter a title and a message 💛"); return; }
    const letters = getCustomLetters();
    letters.push({ id: uid(), title, body, emoji: "💌", custom: true, unlockDate: unlockDate || undefined, createdAt: Date.now(), updatedAt: Date.now() });
    save(LETTERS_KEY, letters);
    $("letterTitleInput").value = ""; $("letterBodyInput").value = ""; $("letterDateInput").value = "";
    renderOpenWhen();
    toast("Letter sealed 💌 It will sync to her devices.");
};
const _closeReader = $("letterReaderClose");
if (_closeReader) _closeReader.onclick = () => $("letterReader").classList.add("hidden");

const _reviewBtn = $("goReviewBtn"); if (_reviewBtn) _reviewBtn.onclick = () => startReview();
$("goStudyBtn").onclick = () => { if (!sets.length) { toast("Create a set first!"); openEditor(null); return; } openDetail(sets[0].id); };
$("saveSetBtn").onclick = () => {
    const title = $("setTitle").value.trim();
    if (!title) { toast("Please add a set title"); return; }
    const rows = [...document.querySelectorAll(".card-row")];
    const cards = [];
    for (let i = 0; i < rows.length; i++) {
        const g = (f) => rows[i].querySelector(`[data-f="${f}"]`).value;
        const q = g("q").trim(), a = g("a").trim(), expl = g("expl").trim();
        if (!q && !a && !g("alt").trim() && !expl) continue;
        if (!q || !a) { toast(`Card ${i + 1}: question + answer required`); return; }
        cards.push({ q, a, alt: g("alt").trim(), topic: g("topic").trim(), expl });
    }
    if (!cards.length) { toast("Add at least 1 complete card"); return; }
    if (cards.length < 4) { toast("Tip: add 4+ cards to unlock multiple choice mode!"); }
    if (editingId) { Object.assign(sets.find(x => x.id === editingId), { title, description: $("setDesc").value.trim(), cards, updatedAt: Date.now() }); toast("Set updated!"); }
    else { sets.unshift({ id: uid(), title, description: $("setDesc").value.trim(), cards, createdAt: Date.now(), updatedAt: Date.now() }); toast("Set saved!"); }
    save(SETS_KEY, sets); editingId = null; renderAll(); show("home");
};

// Deletion tombstones so cloud sync (sync.js) doesn't resurrect deleted items
function recordDeletion(key, id) {
    const tomb = load(key, {});
    tomb[id] = Date.now();
    save(key, tomb);
}
function openDetail(id) {
    activeSetId = id;
    const s = sets.find(x => x.id === id); if (!s) return;
    $("detailTitle").textContent = s.title; $("detailDesc").textContent = s.description || "";
    $("detailCount").textContent = s.cards.length + " cards";
    $("detailDate").textContent = new Date(s.createdAt || Date.now()).toLocaleDateString();
    $("detailPreview").innerHTML = s.cards.map((c, i) => `<div class="preview-item"><b>${i + 1}. ${esc(c.q)}</b><br/><span class="muted">Answer: ${esc(c.a)}</span></div>`).join("");
    show("detail");
}
$("studySetBtn").onclick = () => startStudy(activeSetId);
$("editSetBtn").onclick = () => openEditor(activeSetId);
$("deleteSetBtn").onclick = () => {
    if (!confirm("Delete this set permanently?")) return;
    recordDeletion("pixelStudy.deletedSets.v1", activeSetId);
    sets = sets.filter(x => x.id !== activeSetId); save(SETS_KEY, sets); renderAll(); show("home"); toast("Set deleted");
};
function acceptedAnswers(c) { return [c.a, ...(c.alt || "").split(",")].map(norm).filter(Boolean); }
function shuffleArr(a) {
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}
function startStudy(id, onlyMissed) {
    const s = sets.find(x => x.id === id); if (!s || !s.cards.length) { toast("No cards to study"); return; }
    let mode = "type";
    const picked = document.querySelector('input[name="studyMode"]:checked');
    if (picked) mode = picked.value;
    let cards = s.cards.map((c, i) => ({ ...c, _idx: i }));
    if (onlyMissed?.length) cards = cards.filter(c => onlyMissed.includes(c._idx));
    if (mode === "mc" && cards.length < 4) { toast("Multiple choice needs 4+ cards - using type mode"); mode = "type"; }
    if (mode === "tf" && s.cards.length < 2) { toast("True/False needs 2+ cards - using type mode"); mode = "type"; }
    shuffleArr(cards);
    session = { setId: id, setTitle: s.title, cards, idx: 0, correct: 0, wrong: 0, locked: false, results: [], mode, pool: s.cards.map(c => c.a) };
    show("study"); renderCard();
}
function pickTfDistractor(card) {
    const cands = shuffleArr([...(session.pool || [])]);
    for (const a of cands) {
        const t = String(a || "").trim();
        if (!t) continue;
        if (norm(t) === norm(card.a)) continue;
        if ((card.alt || "").split(",").map(norm).includes(norm(t))) continue;
        return t;
    }
    return null;
}
function buildTfStatement(card) {
    const truthful = Math.random() < 0.5;
    if (truthful) return { shown: card.a, isTrue: true };
    const fake = pickTfDistractor(card);
    if (!fake) return { shown: card.a, isTrue: true, forced: true };
    return { shown: fake, isTrue: false };
}
function buildMcOptions(card) {
    const correct = card.a;
    const distract = new Set();
    shuffleArr([...(session.pool || [])]).forEach(a => {
        if (distract.size >= 3) return;
        const t = String(a || "").trim();
        if (!t) return;
        if (norm(t) === norm(correct)) return;
        if ([...distract].some(d => norm(d) === norm(t))) return;
        distract.add(t);
    });
    const opts = shuffleArr([{ t: correct, ok: true }, ...[...distract].map(t => ({ t, ok: false }))]);
    return { opts: opts.slice(0, 4), usable: distract.size >= 3 };
}
function renderCard() {
    const c = session.cards[session.idx];
    session.locked = false;
    session.mcPick = null;
    $("studySetName").textContent = session.setTitle;
    $("studyProgress").textContent = `Card ${session.idx + 1} of ${session.cards.length}`;
    $("studyCorrect").textContent = session.correct; $("studyWrong").textContent = session.wrong;
    $("progressFill").style.width = `${(session.idx / session.cards.length) * 100}%`;
    $("qNum").textContent = String(session.idx + 1).padStart(2, "0");
    $("qTotal").textContent = String(session.cards.length).padStart(2, "0");
    $("studyQuestion").textContent = c.q;
    $("studyMascot").textContent = "(^_^)";
    const modeNow = session.mode || "type";
    const isMc = modeNow === "mc";
    const isTf = modeNow === "tf";
    $("answerInput").style.display = (isMc || isTf) ? "none" : "";
    $("submitAnswerBtn").style.display = (isMc || isTf) ? "none" : "";
    $("skipBtn").style.display = (isMc || isTf) ? "none" : "";
    const box = $("mcChoices");
    if (!isMc) { box.className = "mc-choices hidden"; box.innerHTML = ""; }
    else {
        let built = buildMcOptions(c);
        if (!built.usable) {
            box.className = "mc-choices hidden"; box.innerHTML = "";
            $("answerInput").style.display = ""; $("submitAnswerBtn").style.display = "";
            session.mcFallback = true;
            toast("Not enough unique answers - type it instead");
        } else {
            session.mcFallback = false;
            box.className = "mc-choices";
            const letters = ["A", "B", "C", "D"];
            box.innerHTML = built.opts.map((o, i) => `<button class="mc-choice" data-mc="${i}"><span class="mc-letter">${letters[i]}</span><span>${esc(o.t)}</span></button>`).join("");
            box.querySelectorAll("[data-mc]").forEach(btn => btn.onclick = () => {
                if (session.locked) return;
                session.locked = true;
                const pick = built.opts[Number(btn.dataset.mc)];
                session.mcPick = pick;
                box.querySelectorAll("[data-mc]").forEach(b => b.disabled = true);
                btn.classList.add(pick.ok ? "picked-correct" : "picked-wrong");
                if (!pick.ok) box.querySelectorAll("[data-mc]").forEach((b, i) => { if (built.opts[i].ok) b.classList.add("show-correct"); });
                recordResult(false, pick.t);
                showFeedback(false, pick.t);
            });
        }
    }
    $("answerInput").value = ""; $("answerInput").disabled = false;
    $("submitAnswerBtn").disabled = false;
    $("feedback").className = "feedback hidden";
    renderTfZone(c, isTf);
    if (!isMc && !isTf) setTimeout(() => $("answerInput").focus(), 50);
}
function renderTfZone(c, isTf) {
    const zone = $("tfZone");
    if (!isTf) { zone.className = "tf-zone hidden"; return; }
    zone.classList.remove("hidden");
    const stmt = buildTfStatement(c);
    session.tfShown = stmt.shown; session.tfTruth = stmt.isTrue;
    $("tfQuestion").textContent = c.q;
    $("tfAnswer").textContent = stmt.shown;
    const card = $("tfStatement");
    card.style.transform = ""; card.classList.remove("tf-drag-false", "tf-drag-true", "tf-right", "tf-wrong", "tf-locked");
    $("tfTrueBtn").disabled = false; $("tfFalseBtn").disabled = false;
}
function answerTf(sayTrue) {
    if (!session || session.locked || session.mode !== "tf") return;
    session.locked = true;
    const ok = (sayTrue === session.tfTruth);
    const card = $("tfStatement");
    card.classList.add("tf-locked", ok ? "tf-right" : "tf-wrong");
    card.style.transform = sayTrue ? "translateX(60px) rotate(4deg)" : "translateX(-60px) rotate(-4deg)";
    $("tfTrueBtn").disabled = true; $("tfFalseBtn").disabled = true;
    recordTfResult(ok);
    showTfFeedback(ok);
}
function recordTfResult(ok) {
    const c = session.cards[session.idx];
    session.lastSrs = gradeCard(c._setId || session.setId, c, ok);
    if (ok) { session.correct++; }
    else { session.wrong++; }
    session.results.push({ card: c, yours: (session.tfPickLabel || "") || (ok ? "TRUE" : "FALSE"), ok, mode: "tf", tfShown: session.tfShown, tfTruth: session.tfTruth });
    $("studyCorrect").textContent = session.correct; $("studyWrong").textContent = session.wrong;
}
function showTfFeedback(ok) {
    const c = session.cards[session.idx];
    const fb = $("feedback");
    fb.className = "feedback " + (ok ? "correct" : "wrong");
    $("feedbackBanner").textContent = ok ? "Correct! Great call!" : "Not quite! Check the real answer.";
    $("fbYours").textContent = (session.tfPickLabel || "") + " — statement was " + (session.tfTruth ? "TRUE" : "FALSE") + ": \"" + c.q + "\" → \"" + session.tfShown + "\"";
    $("fbExpected").textContent = c.a + ((c.alt) ? `  (also accepts: ${c.alt})` : "");
    $("fbExpl").textContent = c.expl || "—";
    $("fbExpl").parentElement.style.display = c.expl ? "" : "none";
    $("studyMascot").textContent = ok ? "\\(^_^)/" : `(>_<)`;
    $("answerInput").disabled = true; $("submitAnswerBtn").disabled = true;
    const srsEl = $("fbSrs"); if (srsEl) srsEl.textContent = session.lastSrs ? `🔁 Next review: ${nextReviewLabel(session.lastSrs)}` : "";
    $("nextBtn").textContent = session.idx + 1 >= session.cards.length ? "See Results" : "Next Question";
    $("progressFill").style.width = `${((session.idx + 1) / session.cards.length) * 100}%`;
}
$("tfTrueBtn").onclick = () => { session.tfPickLabel = "TRUE"; answerTf(true); };
$("tfFalseBtn").onclick = () => { session.tfPickLabel = "FALSE"; answerTf(false); };
document.addEventListener("keydown", e => {
    if (!session || session.mode !== "tf") return;
    if (!$("page-study").classList.contains("active")) return;
    if (session.locked) return;
    const tag = (document.activeElement && document.activeElement.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (e.key === "ArrowRight") { e.preventDefault(); session.tfPickLabel = "TRUE"; answerTf(true); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); session.tfPickLabel = "FALSE"; answerTf(false); }
});
(function initTfSwipe() {
    const card = document.getElementById("tfStatement");
    if (!card) return;
    let startX = null, dx = 0;
    const setDrag = (d) => {
        card.classList.toggle("tf-drag-true", d > 30);
        card.classList.toggle("tf-drag-false", d < -30);
        card.style.transform = d ? `translateX(${d}px) rotate(${d / 18}deg)` : "";
    };
    card.addEventListener("pointerdown", e => { if (!session || session.locked || session.mode !== "tf") return; startX = e.clientX; dx = 0; card.setPointerCapture && card.setPointerCapture(e.pointerId); });
    card.addEventListener("pointermove", e => { if (startX == null || !session || session.locked) return; dx = e.clientX - startX; setDrag(dx); });
    const end = () => {
        if (startX == null) return;
        const TH = 70;
        if (!session.locked && session && session.mode === "tf") {
            if (dx > TH) { session.tfPickLabel = "TRUE"; setDrag(0); startX = null; answerTf(true); return; }
            if (dx < -TH) { session.tfPickLabel = "FALSE"; setDrag(0); startX = null; answerTf(false); return; }
        }
        setDrag(0); startX = null;
    };
    card.addEventListener("pointerup", end);
    card.addEventListener("pointercancel", () => { setDrag(0); startX = null; });
    card.addEventListener("touchstart", e => { if (!session || session.locked || session.mode !== "tf") return; startX = e.touches[0].clientX; dx = 0; }, { passive: true });
    card.addEventListener("touchmove", e => { if (startX == null || !session || session.locked) return; dx = e.touches[0].clientX - startX; setDrag(dx); }, { passive: true });
    card.addEventListener("touchend", end);
})();
$("submitAnswerBtn").onclick = submitAnswer;
$("answerInput").addEventListener("keydown", e => { if (e.key === "Enter") submitAnswer(); });
$("skipBtn").onclick = () => { if (!session || session.locked) return; session.locked = true; recordResult(true); showFeedback(true); };
function submitAnswer() {
    if (!session || session.locked) return;
    const raw = $("answerInput").value;
    if (!norm(raw)) { toast("Please type an answer first!"); return; }
    session.locked = true;
    recordResult(false, raw);
    showFeedback(false, raw);
}
function recordResult(skipped, raw) {
    const c = session.cards[session.idx];
    const ok = !skipped && acceptedAnswers(c).includes(norm(raw || ""));
    session.lastSrs = gradeCard(c._setId || session.setId, c, ok);
    if (ok) { session.correct++; session.results.push({ card: c, yours: raw, ok: true, mode: session.mode }); }
    else { session.wrong++; session.results.push({ card: c, yours: raw || "(skipped)", ok: false, mode: session.mode }); }
    $("studyCorrect").textContent = session.correct; $("studyWrong").textContent = session.wrong;
}
function showFeedback(skipped, raw) {
    const c = session.cards[session.idx];
    const ok = !skipped && acceptedAnswers(c).includes(norm(raw || ""));
    const fb = $("feedback");
    fb.className = "feedback " + (ok ? "correct" : "wrong");
    $("feedbackBanner").textContent = ok ? "Correct! Great job!" : (skipped ? "Skipped - no worries!" : "Not quite! Don't give up.");
    $("fbYours").textContent = raw || "(skipped)";
    $("fbExpected").textContent = c.a + ((c.alt) ? `  (also accepts: ${c.alt})` : "");
    $("fbExpl").textContent = c.expl || "—";
    $("fbExpl").parentElement.style.display = c.expl ? "" : "none";
    $("studyMascot").textContent = ok ? "\\(^_^)/" : `(>_<)`;
    $("answerInput").disabled = true; $("submitAnswerBtn").disabled = true;
    const srsEl = $("fbSrs"); if (srsEl) srsEl.textContent = session.lastSrs ? `🔁 Next review: ${nextReviewLabel(session.lastSrs)}` : "";
    $("nextBtn").textContent = session.idx + 1 >= session.cards.length ? "See Results" : "Next Question";
    $("progressFill").style.width = `${((session.idx + 1) / session.cards.length) * 100}%`;
}
$("nextBtn").onclick = () => nextCard(false);
function nextCard(wasSkip) {
    if (session.idx + 1 >= session.cards.length) return finishSession();
    session.idx++; renderCard();
}
function finishSession() {
    $("scoreCorrect").textContent = session.correct;
    $("scoreTotal").textContent = session.cards.length;
    const pct = session.cards.length ? Math.round(session.correct / session.cards.length * 100) : 0;
    $("resultsTitle").textContent = pct === 100 ? "Perfect! Pixel Star!" : pct >= 70 ? "Great studying!" : pct >= 40 ? "Good effort! Keep going!" : "Don't give up - retry!";
    $("resultsMascot").textContent = pct === 100 ? "*" : pct >= 70 ? "(^_^)" : `(>_<)`;
    const badges = [];
    if (pct === 100) badges.push("PERFECT");
    if (session.correct >= 5) badges.push("5+ CORRECT");
    if (session.wrong === 0 && session.cards.length > 0) badges.push("FLAWLESS");
    if (session.cards.length >= 5) badges.push("BIG SET");
    $("badgeBox").innerHTML = badges.map(b => `<span class="badge">${b}</span>`).join("") || "<span class='muted'>Answer more to earn badges</span>";
    $("reviewList").innerHTML = session.results.map((r, i) => {
        let extra = "";
        if (r.mode === "tf") extra = `<br/><span class="muted">Statement: "${esc(r.card.q)}" → "${esc(r.tfShown || "")}" (${r.tfTruth ? "TRUE" : "FALSE"})</span>`;
        else if (r.card.expl) extra = `<br/><span class="muted">${esc(r.card.expl)}</span>`;
        return `<div class="preview-item ${r.ok ? "correct" : "wrong"}"><b>${i + 1}. ${esc(r.card.q)}</b><br/>Yours: ${esc(r.yours)}<br/>Correct: ${esc(r.card.a)}${extra}</div>`;
    }).join("");
    const p = getProgress();
    const today = new Date().toDateString();
    if (p.lastDay !== today) { p.streak = (p.lastDay && ((Date.now() - new Date(p.lastDay).getTime()) < 86400000 * 2)) ? p.streak + 1 : 1; p.lastDay = today; }
    p.sessions++;
    const score = `${session.correct}/${session.cards.length}`;
    if (!p.best || session.correct > parseInt(p.best)) p.best = score;
    setProgress(p);
    const missed = session.results.map((r, i) => r.ok ? null : session.cards[i]._idx).filter(v => v != null);
    const missedCards = session.results.filter(r => !r.ok).map(r => r.card);
    $("retryMissedBtn").style.display = missed.length ? "" : "none";
    $("retryMissedBtn").onclick = () => {
        if (session.isReview) {
            const cards = shuffleArr([...missedCards]);
            session = { ...session, cards, idx: 0, correct: 0, wrong: 0, locked: false, results: [] };
            show("study"); renderCard();
        } else startStudy(session.setId, missed);
    };
    show("results");
}
$("retryMissedBtn").onclick = () => { };
$("backHomeBtn").onclick = () => { renderAll(); show("home"); };
const loveNotes = [
    "I'm so proud of you for studying today. You've got this!",
    "Remember to take a deep breath. I believe in you.",
    "Every page you read is a step closer to your goals. I love you!",
    "Don't forget to smile today, babi. You're doing amazing.",
    "You are capable, smart, and so loved.",
    "Take a little break if you need to. I'm cheering for you.",
    "Mwah! Keep going, you're almost there."
];

function renderProgress() {
    // This picks a note based on the day of the year, so it changes daily
    const dayIndex = Math.floor(Date.now() / 86400000);
    const note = loveNotes[dayIndex % loveNotes.length];
    const noteEl = $("dailyLoveNote");
    if (noteEl) noteEl.textContent = `"${note}"`;
    renderNotes();
    markNotesSeen();
}

// ---- Notes for each other (synced) ----
const NOTES_KEY = "pixelStudy.notes.v1";
function getNotes() {
    return load(NOTES_KEY, []).slice().sort((a, b) => b.createdAt - a.createdAt);
}
function noteIdentity() { return localStorage.getItem("pixelStudy.noteFrom") || "me"; }
function noteFromLabel(from) { return from === "babi" ? "🌸 Babi" : "💛 Me"; }
function renderNotes() {
    const list = $("notesList");
    if (!list) return;
    const notes = getNotes();
    list.innerHTML = notes.length ? notes.map(n => `
        <div class="preview-item">
            <b>${noteFromLabel(n.from)}</b> <span class="muted">· ${new Date(n.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${new Date(n.createdAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</span>
            <button class="btn danger" data-delnote="${n.id}" style="float:right;padding:2px 8px">✕</button>
            <br/>${esc(n.text)}
        </div>`).join("") : "<p class='muted'>No notes yet. Leave the first one 💛</p>";
    list.querySelectorAll("[data-delnote]").forEach(b => b.onclick = () => {
        if (!confirm("Delete this note?")) return;
        recordDeletion("pixelStudy.deletedNotes.v1", b.dataset.delnote);
        save(NOTES_KEY, getNotes().filter(n => n.id !== b.dataset.delnote));
        renderNotes(); renderNoteBanner();
    });
    const me = noteIdentity();
    const meBtn = $("noteFromMe"), babiBtn = $("noteFromBabi");
    if (meBtn) meBtn.classList.toggle("primary", me === "me");
    if (babiBtn) babiBtn.classList.toggle("primary", me === "babi");
}
function renderNoteBanner() {
    const banner = $("newNoteBanner");
    if (!banner) return;
    const seenAt = parseInt(localStorage.getItem("pixelStudy.notesSeenAt") || "0", 10);
    const fresh = getNotes().find(n => n.from !== noteIdentity() && n.createdAt > seenAt);
    banner.classList.toggle("hidden", !fresh);
    if (fresh) banner.textContent = "💌 You have a new note! Tap to read";
}
function markNotesSeen() {
    localStorage.setItem("pixelStudy.notesSeenAt", String(Date.now()));
    renderNoteBanner();
}

const _resetBtn = $("resetProgressBtn"); if (_resetBtn) _resetBtn.onclick = () => { if (confirm("Reset streak + sessions?")) { setProgress({ streak: 0, lastDay: "", sessions: 0, best: null }); renderProgress(); } };
if (!sets.length) {
    sets = [{
        id: "starter-set", title: "HI nigga", description: "Starter pixel set", createdAt: Date.now(), cards: [
            { q: "What is encapsulation?", a: "Encapsulation", alt: "Data encapsulation", topic: "OOP", expl: "Encapsulation bundles data and methods while controlling access." },
            { q: "What does OOP stand for?", a: "Object-Oriented Programming", alt: "OOP, object oriented programming", topic: "OOP", expl: "OOP organizes code into objects combining state and behavior." },
            { q: "What is inheritance?", a: "Inheritance", alt: "", topic: "OOP", expl: "Inheritance lets a class reuse and extend a parent class." }
        ]
    }];
    save(SETS_KEY, sets);
}
// Swap emoji buddies for PNGs when the files exist
document.querySelectorAll(".buddy[data-img]").forEach(el => {
    const src = el.dataset.img;
    const img = new Image();
    img.onload = () => { el.style.backgroundImage = `url("${src}")`; el.classList.add("has-img"); };
    img.src = src;
});

// ---- Study Docs: import -> read -> summarize -> quiz ----
const DOCS_KEY = "pixelStudy.docs.v1";
let docs = load(DOCS_KEY, []);
let activeDocId = null;
let draftQuiz = [];
function getDocText() { return ($("docInput").value || "").trim(); }
function setDocText(t) { $("docInput").value = t; renderDocReader(); }
function renderDocReader() {
    const t = getDocText();
    if (!t) { $("docReader").innerHTML = `<p class="muted">No document yet.</p>`; return; }
    const paras = t.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
    $("docReader").innerHTML = paras.map(p => {
        if (/^#{1,3}\s/.test(p)) return `<h4>${esc(p.replace(/^#{1,3}\s*/, ""))}</h4>`;
        return `<p>${esc(p)}</p>`;
    }).join("");
}
function hideDocOutputs() { $("docSummaryPanel").classList.add("hidden"); $("docQuizPanel").classList.add("hidden"); }
function persistActiveDoc() {
    const t = getDocText(); if (!t) return;
    const title = $("docTitle").value.trim() || "Untitled doc";
    if (activeDocId) {
        const d = docs.find(x => x.id === activeDocId);
        if (d) { d.title = title; d.text = t; d.updatedAt = Date.now(); }
    } else {
        activeDocId = uid();
        docs.unshift({ id: activeDocId, title, text: t, createdAt: Date.now(), updatedAt: Date.now() });
    }
    save(DOCS_KEY, docs); renderDocsList();
}
function renderDocsList() {
    const el = $("docsList"); if (!el) return;
    el.innerHTML = docs.map(d => `<div class="set-card"><h3>${esc(d.title)}</h3><p>${esc((d.text || "").slice(0, 90))}...</p><div class="row"><button class="btn primary" data-loaddoc="${d.id}">Open</button><button class="btn danger" data-deldoc="${d.id}">Delete</button></div></div>`).join("") || "<p class='muted'>No saved docs yet.</p>";
    el.querySelectorAll("[data-loaddoc]").forEach(b => b.onclick = () => {
        const d = docs.find(x => x.id === b.dataset.loaddoc); if (!d) return;
        activeDocId = d.id; $("docTitle").value = d.title; setDocText(d.text); hideDocOutputs(); show("docs");
    });
    el.querySelectorAll("[data-deldoc]").forEach(b => b.onclick = () => {
        if (!confirm("Delete this doc?")) return;
        recordDeletion("pixelStudy.deletedDocs.v1", b.dataset.deldoc);
        docs = docs.filter(x => x.id !== b.dataset.deldoc);
        if (activeDocId === b.dataset.deldoc) activeDocId = null;
        save(DOCS_KEY, docs); renderDocsList();
    });
}
$("docInput").addEventListener("input", () => { renderDocReader(); hideDocOutputs(); });
$("docFile").addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const name = f.name || "";
    const ext = (name.split(".").pop() || "").toLowerCase();
    try {
        toast("Reading file...");
        let text = "";
        if (ext === "pdf") {
            if (!window.pdfjsLib) { toast("PDF reader failed to load (need internet for CDN). Try .txt instead."); return; }
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
            const buf = await f.arrayBuffer();
            const pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
            const pages = [];
            const max = Math.min(pdf.numPages, 50);
            for (let p = 1; p <= max; p++) {
                const page = await pdf.getPage(p);
                const tc = await page.getTextContent();
                pages.push(tc.items.map(it => it.str).join(" "));
            }
            text = pages.join("\n\n");
        } else if (ext === "docx") {
            if (!window.mammoth) { toast("Word reader failed to load (need internet for CDN). Try .txt instead."); return; }
            const buf = await f.arrayBuffer();
            const out = await window.mammoth.extractRawText({ arrayBuffer: buf });
            text = out.value || "";
        } else if (ext === "doc") {
            toast("Old .doc files can't be read in-browser. In Word: File > Save As > .docx, then import that.");
            return;
        } else if (/\.(txt|md|markdown)$/i.test(name) || String(f.type || "").startsWith("text/")) {
            text = await f.text();
        } else {
            toast("Please import .txt, .md, .docx, or .pdf");
            return;
        }
        text = String(text || "").replace(/\r/g, "").trim();
        if (!text) { toast("No readable text found in that file (scanned PDF images need OCR)."); return; }
        if (text.length > 60000) { text = text.slice(0, 60000); toast("Big file! Using first 60k characters."); }
        if (!$("docTitle").value) $("docTitle").value = name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
        setDocText(text); hideDocOutputs(); persistActiveDoc();
        toast("Document loaded - happy reading!");
    } catch (err) {
        console.error(err);
        toast("Could not read that file. Try .txt or .docx.");
    } finally {
        e.target.value = "";
    }
});
$("docClearBtn").onclick = () => { setDocText(""); $("docTitle").value = ""; activeDocId = null; hideDocOutputs(); renderDocsList(); };
function splitSentences(text) {
    return (String(text).replace(/\s+/g, " ").match(/[^.!?]+[.!?]+["']?|\S[^.!?]*$/g) || []).map(s => s.trim()).filter(s => s.length > 25);
}
function scoreSentence(s, freq) {
    const words = s.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).filter(w => w.length > 3);
    let score = 0;
    words.forEach(w => { score += (freq[w] || 0); });
    if (/^(in summary|overall|therefore|because|important|key|note that|remember|definition|means|refers to)/i.test(s)) score += 5;
    if (s.length > 200) score -= 3;
    return score / Math.sqrt(words.length + 1);
}
$("docSummaryBtn").onclick = () => {
    const t = getDocText();
    if (!t) { toast("Import or paste notes first!"); return; }
    const sents = splitSentences(t);
    if (!sents.length) { toast("Not enough text to summarize"); return; }
    const freq = {};
    t.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).forEach(w => { if (w.length > 3) freq[w] = (freq[w] || 0) + 1; });
    const ranked = sents.map((s, i) => ({ s, i, sc: scoreSentence(s, freq) })).sort((a, b) => b.sc - a.sc);
    const n = Math.min(6, Math.max(3, Math.round(sents.length / 4)));
    const top = ranked.slice(0, n).sort((a, b) => a.i - b.i);
    $("docSummaryList").innerHTML = top.map(x => `<li>${esc(x.s)}</li>`).join("");
    $("docSummaryPanel").classList.remove("hidden");
    persistActiveDoc();
};
function makeQuestionsFromText(t) {
    const sents = splitSentences(t);
    const cards = [];
    const seen = new Set();
    const topic = $("docTitle").value.trim() || "Study Doc";
    const push = (q, a, expl) => {
        const k = norm(q);
        if (!q || !a || seen.has(k)) return;
        seen.add(k);
        cards.push({ q, a, alt: "", topic, expl });
    };
    const isRe = /^(.{3,60}?)\s+(is|are|means?|refers to|describes?)\s+(.{10,160}?)[.!?]$/i;
    for (const s of sents) {
        if (cards.length >= 10) break;
        const m = s.match(isRe);
        if (!m) continue;
        const term = m[1].trim(), rest = m[3].trim();
        if (term.split(/\s+/).length > 8) continue;
        if (/^(this|that|it|they|these|those|there|here)$/i.test(term)) continue;
        const short = rest.split(/,|;/)[0].trim().slice(0, 60) || rest;
        push(`What ${m[2].toLowerCase() === "are" ? "are" : "is"} ${term}?`, short, `From your doc: "${s}"`);
    }
    for (const line of String(t).split("\n")) {
        if (cards.length >= 12) break;
        const m = line.match(/^(.{2,40}?)\s*:\s*(.{10,160})$/);
        if (!m) continue;
        push(`What does "${m[1].trim()}" mean?`, m[2].trim().split(/[.!?]/)[0], `From your doc: "${line.trim()}"`);
    }
    for (const s of sents) {
        if (cards.length >= 12) break;
        const words = s.split(/\s+/);
        if (words.length < 8) continue;
        const key = words.filter(w => w.length > 5).slice(0, 3).join(" ");
        if (key) push(`Complete this idea: "${s.slice(0, 60)}..."?`, s.slice(0, 80), `Full sentence: "${s}"`);
    }
    return cards.slice(0, 10);
}
$("docQuizBtn").onclick = () => {
    const t = getDocText();
    if (!t) { toast("Import or paste notes first!"); return; }
    draftQuiz = makeQuestionsFromText(t);
    if (!draftQuiz.length) { toast("Could not find quiz-worthy sentences. Try longer notes!"); return; }
    $("docQuizList").innerHTML = draftQuiz.map((c, i) => `<div class="preview-item"><div class="quiz-edit">
<label class="field"><span>Q${i + 1}</span><input type="text" data-qq="${i}" value="${esc(c.q)}" /></label>
<label class="field"><span>Answer</span><input type="text" data-qa="${i}" value="${esc(c.a)}" /></label>
<label class="field"><span>Why / explanation (optional)</span><input type="text" data-qe="${i}" value="${esc(c.expl)}" /></label>
</div></div>`).join("");
    $("docQuizPanel").classList.remove("hidden");
    persistActiveDoc();
    toast(`${draftQuiz.length} questions drafted - review them!`);
};
$("docSaveQuizBtn").onclick = () => {
    const rows = [...document.querySelectorAll("#docQuizList .quiz-edit")];
    if (!rows.length) { toast("Generate questions first!"); return; }
    const cards = [];
    rows.forEach((r, i) => {
        const q = r.querySelector(`[data-qq="${i}"]`).value.trim();
        const a = r.querySelector(`[data-qa="${i}"]`).value.trim();
        const expl = r.querySelector(`[data-qe="${i}"]`).value.trim() || "Generated from your study doc.";
        if (q && a) cards.push({ q, a, alt: "", topic: $("docTitle").value.trim() || "Study Doc", expl });
    });
    if (!cards.length) { toast("Keep at least 1 complete question"); return; }
    const title = $("docTitle").value.trim() || `Doc Quiz ${new Date().toLocaleDateString()}`;
    sets.unshift({ id: uid(), title, description: `Auto-made from study doc (${cards.length} cards)`, cards, createdAt: Date.now(), updatedAt: Date.now() });
    save(SETS_KEY, sets); renderAll();
    toast("Saved! Find it in My Sets.");
    openDetail(sets[0].id);
};
const _origShow = show;
show = function (page) {
    _origShow(page);
    if (page === "docs") { renderDocReader(); renderDocsList(); }
};
renderAll();
// Deep link from the hub: study.html?page=openwhen / progress / sets / docs / love-letter
(function () {
    const page = new URLSearchParams(location.search).get("page");
    if (!page) return;
    if (page === "progress") renderProgress();
    if (page === "openwhen") renderOpenWhen();
    if (document.getElementById("page-" + page)) show(page);
})();

// ---- 30-Minute Water Reminder ----
const WATER_KEY = "pixelStudy.lastWater";
function checkWaterReminder() {
    const lastWater = parseInt(localStorage.getItem(WATER_KEY) || "0", 10);
    const now = Date.now();
    const thirtyMins = 30 * 60 * 1000;

    // If 30 minutes have passed (or it's the first time)
    if (now - lastWater >= thirtyMins) {
        toast("💧 Time to drink water, babi! Stay hydrated.");
        localStorage.setItem(WATER_KEY, now);
    }
}

// Check every 1 minute to see if 30 mins have passed
setInterval(checkWaterReminder, 60000);
// Run it once when the page loads
setTimeout(checkWaterReminder, 3000); 
