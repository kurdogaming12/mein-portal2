const express = require('express');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = process.env.PORT || 3000;

// --- DEINE BESITZER-DATEN (Hier anpassen!) ---
const ADMIN_NAME = "Admin";
const ADMIN_PASS = "@@Sizar09";
// ----------------------------------------------

// --- DEIN GEMINI API-KEY (aus Google AI Studio) ---
const API_KEY = process.env.GEMINI_API_KEY || "GEMINI_API_KEY";
// ----------------------------------------------------

// --- SUPABASE KONFIGURATION ---
const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '';
const SUPABASE_TABLE = process.env.SUPABASE_STORE_TABLE || 'portal_store';
const SUPABASE_ROW_ID = 'main';
const hasSupabase = Boolean(SUPABASE_URL && SUPABASE_KEY);
const supabase = hasSupabase ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;
// ------------------------------

// --- GEMINI MODELL & SYSTEM-ANWEISUNG ---
const GEMINI_PRIMARY_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_FALLBACK_MODEL = 'gemini-2.5-flash';
const GEMINI_SYSTEM_INSTRUCTION =
    'Antworte klar, hilfreich und strukturiert auf Deutsch. Nutze sauberes Markdown für Überschriften, Listen und Codeblöcke. ' +
    'Schreibe mathematische Formeln mit standardkonformem LaTeX in $...$ (inline) und $$...$$ (Block).';
// -----------------------------------------

// --- LOKALER DATA-ORDNER (Fallback / Cache) ---
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
// -----------------------------------------------

app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/fotos', express.static(path.join(__dirname, 'fotos')));

process.on('unhandledRejection', (err) => {
    console.error('Unhandled Promise Rejection:', err?.message || err);
});
process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception:', err?.message || err);
});

function escapeRegex(str) {
    return String(str || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function exactCiRegex(str) {
    return new RegExp(`^${escapeRegex(str)}$`, 'i');
}

function createEmptyStore() {
    return {
        portalUsers: [],
        friendRequests: [],
        friendNicknames: [],
        directMessages: [],
        groupChats: [],
        groupMessages: [],
        chatSessions: [],
        chatMessages: [],
        userActivities: [],
        gameReactions: {}
    };
}

function normalizeStore(parsed) {
    const base = createEmptyStore();
    const src = parsed && typeof parsed === 'object' ? parsed : {};
    const rawReactions = src.gameReactions && typeof src.gameReactions === 'object' ? src.gameReactions : {};
    const cleanReactions = {};
    for (const [gameId, val] of Object.entries(rawReactions)) {
        cleanReactions[gameId] = {
            likes: Number(val?.likes) || 0,
            dislikes: Number(val?.dislikes) || 0,
            favorites: Number(val?.favorites) || 0,
            updated_at: val?.updated_at || new Date().toISOString()
        };
    }

    return {
        ...base,
        ...src,
        portalUsers: Array.isArray(src.portalUsers) ? src.portalUsers : [],
        friendRequests: Array.isArray(src.friendRequests) ? src.friendRequests : [],
        friendNicknames: Array.isArray(src.friendNicknames) ? src.friendNicknames : [],
        directMessages: Array.isArray(src.directMessages) ? src.directMessages : [],
        groupChats: Array.isArray(src.groupChats) ? src.groupChats : [],
        groupMessages: Array.isArray(src.groupMessages) ? src.groupMessages : [],
        chatSessions: Array.isArray(src.chatSessions) ? src.chatSessions : [],
        chatMessages: Array.isArray(src.chatMessages) ? src.chatMessages : [],
        userActivities: Array.isArray(src.userActivities) ? src.userActivities : [],
        gameReactions: cleanReactions
    };
}

let storeCache = createEmptyStore();
let writeChain = Promise.resolve();

async function writeLocalFallback() {
    await fsp.mkdir(DATA_DIR, { recursive: true });
    const tmpFile = DB_FILE + '.tmp';
    const payload = JSON.stringify(storeCache, null, 2);
    await fsp.writeFile(tmpFile, payload, 'utf8');
    await fsp.rename(tmpFile, DB_FILE);
}

async function readLocalFallback() {
    await fsp.mkdir(DATA_DIR, { recursive: true });
    if (!fs.existsSync(DB_FILE)) {
        storeCache = createEmptyStore();
        await writeLocalFallback();
        return;
    }
    const raw = await fsp.readFile(DB_FILE, 'utf8');
    const parsed = raw.trim() ? JSON.parse(raw) : {};
    storeCache = normalizeStore(parsed);
}

async function ensureStore() {
    if (hasSupabase) {
        try {
            const { data, error } = await supabase
                .from(SUPABASE_TABLE)
                .select('data')
                .eq('id', SUPABASE_ROW_ID)
                .maybeSingle();

            if (error) {
                throw new Error(error.message);
            }

            if (data && data.data) {
                storeCache = normalizeStore(data.data);
                return;
            }

            storeCache = createEmptyStore();
            const { error: insertErr } = await supabase
                .from(SUPABASE_TABLE)
                .upsert({
                    id: SUPABASE_ROW_ID,
                    data: storeCache,
                    updated_at: new Date().toISOString()
                });
            if (insertErr) throw new Error(insertErr.message);
            return;
        } catch (err) {
            console.error('Supabase Init-Fehler, nutze lokalen Fallback:', err?.message || err);
        }
    }

    try {
        await readLocalFallback();
    } catch (err) {
        console.error('Fehler beim Lesen von data/db.json, erstelle frischen Store:', err?.message || err);
        storeCache = createEmptyStore();
        await saveStore();
    }
}

function saveStore() {
    writeChain = writeChain
        .then(async () => {
            if (hasSupabase) {
                const { error } = await supabase
                    .from(SUPABASE_TABLE)
                    .upsert({
                        id: SUPABASE_ROW_ID,
                        data: storeCache,
                        updated_at: new Date().toISOString()
                    });
                if (error) {
                    console.error('Fehler beim Speichern in Supabase:', error.message);
                    await writeLocalFallback();
                }
                return;
            }
            await writeLocalFallback();
        })
        .catch((err) => {
            console.error('Fehler beim Speichern des Stores:', err?.message || err);
        });
    return writeChain;
}

function matchesFilter(doc, filter) {
    if (!filter || Object.keys(filter).length === 0) return true;
    for (const [key, val] of Object.entries(filter)) {
        const docVal = doc[key];
        if (val instanceof RegExp) {
            if (!val.test(String(docVal ?? ''))) return false;
        } else if (val && typeof val === 'object' && !Array.isArray(val) && !(val instanceof Date)) {
            if ('$ne' in val && docVal === val.$ne) return false;
            if ('$not' in val && val.$not instanceof RegExp && val.$not.test(String(docVal ?? ''))) return false;
            if ('$in' in val && Array.isArray(val.$in) && !val.$in.includes(docVal)) return false;
            if ('$gt' in val && !(new Date(docVal) > new Date(val.$gt))) return false;
        } else {
            if (docVal !== val) return false;
        }
    }
    return true;
}

function matchesQuery(doc, query) {
    if (!query || Object.keys(query).length === 0) return true;
    if (Array.isArray(query.$or)) {
        const anyMatch = query.$or.some((sub) => matchesQuery(doc, sub));
        if (!anyMatch) return false;
    }
    const { $or, ...rest } = query;
    return matchesFilter(doc, rest);
}

// --- GEMINI RETRY + FALLBACK HELPER ---
async function callGeminiModel(modelName, payload) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(API_KEY)}`;
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });
    const data = await response.json();
    return { statusCode: response.status, data };
}

async function generateGeminiWithResilience(payload, preferredModel = GEMINI_PRIMARY_MODEL) {
    const modelsToTry = preferredModel === GEMINI_FALLBACK_MODEL
        ? [GEMINI_FALLBACK_MODEL]
        : [preferredModel, GEMINI_FALLBACK_MODEL];
    let lastResult = null;
    for (const modelName of modelsToTry) {
        for (let attempt = 0; attempt <= 2; attempt++) {
            const result = await callGeminiModel(modelName, payload);
            lastResult = result;
            const is503 = result.statusCode === 503 || result.data?.error?.code === 503;
            if (!is503) {
                return result;
            }
            if (attempt < 2) {
                await new Promise((resolve) => setTimeout(resolve, 650 * (attempt + 1)));
            }
        }
    }
    return lastResult;
}

// --- STUFENWEISE ZAHLEN-IDs (2 -> 3 -> 4 -> ...) ---
function generateTieredNumberId(usedIdsSet, startDigits = 2, maxDigits = 10) {
    const used = usedIdsSet || new Set();
    for (let digits = startDigits; digits <= maxDigits; digits++) {
        const min = digits === 1 ? 0 : Math.pow(10, digits - 1);
        const max = Math.pow(10, digits) - 1;
        const totalAtLevel = max - min + 1;
        const usedAtLevel = new Set(
            [...used]
                .filter((id) => /^\d+$/.test(String(id || '').trim()) && String(id).trim().length === digits)
                .map((id) => Number(String(id).trim()))
        );
        if (usedAtLevel.size >= totalAtLevel) {
            continue;
        }
        if (usedAtLevel.size > totalAtLevel * 0.6) {
            for (let n = min; n <= max; n++) {
                if (!usedAtLevel.has(n)) {
                    const candidate = String(n);
                    used.add(candidate);
                    return candidate;
                }
            }
        }
        for (let attempt = 0; attempt < 300; attempt++) {
            const num = crypto.randomInt(min, max + 1);
            const candidate = String(num);
            if (!used.has(candidate)) {
                used.add(candidate);
                return candidate;
            }
        }
        for (let n = min; n <= max; n++) {
            const candidate = String(n);
            if (!used.has(candidate)) {
                used.add(candidate);
                return candidate;
            }
        }
    }
    let nextNum = Math.pow(10, maxDigits);
    while (used.has(String(nextNum))) nextNum++;
    const fallback = String(nextNum);
    used.add(fallback);
    return fallback;
}

// --- HILFSFUNKTIONEN ---
function shouldLogActivity(actionType, tabName) {
    const ignoredTypes = new Set(['tab_switch', 'game_open', 'game_action', 'friend_tab', 'ui_click']);
    if (ignoredTypes.has(String(actionType || '').toLowerCase())) return false;
    const ignoredTabs = new Set(['spiel', 'spiele', 'freunde & chat', 'freunde']);
    if (tabName && ignoredTabs.has(String(tabName).trim().toLowerCase())) return false;
    return true;
}

async function logActivity(username, actionType, tabName, detail) {
    if (!username || !shouldLogActivity(actionType, tabName)) return;
    try {
        const id = 'act_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
        storeCache.userActivities.push({
            id,
            username: String(username).trim(),
            action_type: actionType || 'action',
            tab_name: tabName || null,
            detail: String(detail || ''),
            created_at: new Date().toISOString()
        });
        await saveStore();
    } catch (err) {
        console.error('Activity-Log Fehler:', err?.message || err);
    }
}

function stripUserFields(user, includeAvatars = false, includePassword = false) {
    if (!user) return null;
    const copy = { ...user };
    if (!includePassword) delete copy.passwort;
    if (!includeAvatars) {
        delete copy.avatar_data;
        delete copy.avatar_mime;
    }
    return copy;
}

function getAllUsers(includeAvatars = false) {
    return [...storeCache.portalUsers]
        .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0))
        .map((u) => stripUserFields(u, includeAvatars, true));
}

function findUserByName(nameClean, includeAvatars = false) {
    if (!nameClean) return null;
    const rx = exactCiRegex(nameClean);
    const found = storeCache.portalUsers.find((u) => rx.test(String(u.vorname || '')));
    return found ? stripUserFields(found, includeAvatars, true) : null;
}

function isPrimaryOwner(userDoc) {
    if (!userDoc) return false;
    if (String(userDoc.id || '').trim() === '1') return true;
    return String(userDoc.vorname || '').trim().toLowerCase() === ADMIN_NAME.toLowerCase();
}

function isSecondaryAdmin(userDoc) {
    if (!userDoc || isPrimaryOwner(userDoc)) return false;
    if (String(userDoc.status || '').toLowerCase() !== 'aktiv') return false;
    const roleStr = String(userDoc.role || '').trim().toLowerCase();
    return roleStr === 'admin' || roleStr === 'co-admin' || roleStr === 'second_admin';
}

function isSupportOrAdminUser(userDoc) {
    if (!userDoc) return false;
    if (isPrimaryOwner(userDoc)) return true;
    if (isSecondaryAdmin(userDoc)) return true;
    const roleStr = String(userDoc.role || '').trim().toLowerCase();
    return roleStr === 'support';
}

function hasApprovalPermission({ adminPass, actorUsername }) {
    if (adminPass && adminPass === ADMIN_PASS) {
        return { allowed: true, isOwner: true, actorName: ADMIN_NAME };
    }
    const cleanActor = String(actorUsername || '').trim();
    if (!cleanActor) return { allowed: false, isOwner: false, actorName: '' };
    const actorDoc = findUserByName(cleanActor, false);
    if (isPrimaryOwner(actorDoc)) {
        return { allowed: true, isOwner: true, actorName: actorDoc.vorname };
    }
    if (isSecondaryAdmin(actorDoc)) {
        return { allowed: true, isOwner: false, actorName: actorDoc.vorname };
    }
    return { allowed: false, isOwner: false, actorName: cleanActor };
}

function getSupportActorSet() {
    const users = getAllUsers(false);
    const set = new Set([ADMIN_NAME.toLowerCase(), 'support']);
    for (const u of users) {
        if (isSupportOrAdminUser(u) && u.vorname) {
            set.add(String(u.vorname).trim().toLowerCase());
        }
    }
    return set;
}

function resolveUserIdentifier(ident) {
    const clean = String(ident || '').trim();
    if (!clean) return null;
    const all = getAllUsers(false);
    const byId = all.find((u) => String(u.id).trim() === clean);
    if (byId) return byId;
    return findUserByName(clean, false);
}

function getNextTieredUserId() {
    const all = getAllUsers(false);
    const usedIds = new Set(['1', ...all.map((u) => String(u.id || '').trim()).filter(Boolean)]);
    return generateTieredNumberId(usedIds, 2, 10);
}

function getAcceptedFriendsForUser(username) {
    if (!username) return [];
    const clean = String(username).trim();
    const rows = storeCache.friendRequests.filter((r) =>
        matchesQuery(r, {
            status: 'accepted',
            $or: [
                { from_user: exactCiRegex(clean) },
                { to_user: exactCiRegex(clean) }
            ]
        })
    );
    const names = [];
    const seen = new Set();
    for (const r of rows) {
        const other = String(r.from_user).toLowerCase() === clean.toLowerCase() ? r.to_user : r.from_user;
        const key = String(other || '').trim().toLowerCase();
        if (key && !seen.has(key)) {
            seen.add(key);
            names.push(String(other).trim());
        }
    }
    return names;
}

function buildGroupPayload(groupDoc, viewerUsername) {
    const allUsers = getAllUsers(true);
    const userMap = new Map();
    for (const u of allUsers) {
        userMap.set(String(u.vorname).toLowerCase(), u);
    }
    const nickRows = viewerUsername
        ? storeCache.friendNicknames.filter((n) => exactCiRegex(viewerUsername).test(String(n.owner_user || '')))
        : [];
    const nickMap = new Map();
    for (const n of nickRows) {
        nickMap.set(String(n.friend_user).toLowerCase(), n.nickname);
    }
    const memberNames = [...new Set((groupDoc.members || []).map((m) => String(m).trim()).filter(Boolean))];
    const membersDetailed = memberNames.map((mName) => {
        const uInfo = userMap.get(mName.toLowerCase());
        const realName = uInfo?.vorname || mName;
        return {
            username: realName,
            id: uInfo?.id || '',
            nickname: nickMap.get(realName.toLowerCase()) || '',
            avatar_data: uInfo?.avatar_data || null,
            avatar_mime: uInfo?.avatar_mime || null,
            isOwner: realName.toLowerCase() === String(groupDoc.owner_user || '').toLowerCase()
        };
    });
    return {
        id: groupDoc.id,
        name: groupDoc.name,
        owner_user: groupDoc.owner_user,
        avatar_data: groupDoc.avatar_data || null,
        avatar_mime: groupDoc.avatar_mime || null,
        members: membersDetailed,
        updated_at: groupDoc.updated_at
    };
}

// --- SPIELE: LIKES / DISLIKES / FAVORITEN ---
function ensureGameReactionEntry(gameId) {
    const key = String(gameId || '').trim();
    if (!storeCache.gameReactions[key]) {
        storeCache.gameReactions[key] = {
            likes: 0,
            dislikes: 0,
            favorites: 0,
            updated_at: new Date().toISOString()
        };
    }
    return storeCache.gameReactions[key];
}

app.get('/api/games/reactions', (req, res) => {
    try {
        const reactions = storeCache.gameReactions || {};
        res.json({ status: 'ok', reactions });
    } catch (err) {
        console.error('Game-Reactions Fehler:', err?.message || err);
        res.status(500).json({ status: 'error', error: 'Fehler beim Laden der Reaktionen' });
    }
});

app.post('/api/games/react', async (req, res) => {
    try {
        const gameId = String(req.body?.game_id || req.body?.gameId || '').trim();
        const action = String(req.body?.action || '').trim().toLowerCase();
        const deltaRaw = Number(req.body?.delta);
        const delta = Number.isFinite(deltaRaw) && deltaRaw !== 0 ? (deltaRaw > 0 ? 1 : -1) : 1;

        if (!gameId || !['like', 'dislike', 'favorite'].includes(action)) {
            return res.status(400).json({ status: 'error', error: 'Ungültige game_id oder action' });
        }

        const entry = ensureGameReactionEntry(gameId);
        if (action === 'like') entry.likes = Math.max(0, (Number(entry.likes) || 0) + delta);
        if (action === 'dislike') entry.dislikes = Math.max(0, (Number(entry.dislikes) || 0) + delta);
        if (action === 'favorite') entry.favorites = Math.max(0, (Number(entry.favorites) || 0) + delta);
        entry.updated_at = new Date().toISOString();

        await saveStore();
        res.json({ status: 'ok', game_id: gameId, reaction: entry });
    } catch (err) {
        console.error('Game-React Fehler:', err?.message || err);
        res.status(500).json({ status: 'error', error: 'Fehler beim Speichern der Reaktion' });
    }
});

// 0. Registrierung
app.post('/api/register', async (req, res) => {
    try {
        const vorname = String(req.body?.vorname || '').trim();
        const passwort = String(req.body?.passwort || '');
        const geburtsdatum = String(req.body?.geburtsdatum || '').trim();
        const klasse = String(req.body?.klasse || '').trim();
        if (!vorname || !passwort || !geburtsdatum || !klasse) {
            return res.json({
                status: 'error',
                message: 'Bitte Vorname, Passwort, Geburtsdatum und Klasse ausfüllen.'
            });
        }
        if (vorname.toLowerCase() === ADMIN_NAME.toLowerCase() || vorname.toLowerCase() === 'support') {
            return res.json({
                status: 'error',
                message: 'Dieser Name wurde schon eingegeben.'
            });
        }
        const vorhanden = findUserByName(vorname, false);
        if (vorhanden) {
            return res.json({
                status: 'error',
                message: 'Dieser Name wurde schon eingegeben.'
            });
        }
        const nextId = getNextTieredUserId();
        storeCache.portalUsers.push({
            id: nextId,
            vorname,
            passwort,
            geburtsdatum,
            klasse,
            role: 'user',
            avatar_data: null,
            avatar_mime: null,
            status: 'wartend',
            created_at: new Date().toISOString()
        });
        await saveStore();
        return res.json({ status: 'wartend', vorname, id: nextId });
    } catch (err) {
        console.error('Registrierungs-Fehler:', err?.message || err);
        return res.json({ status: 'error', message: 'Fehler bei der Registrierung.' });
    }
});

// 1. Login
app.post('/api/auth', async (req, res) => {
    try {
        const kennung = String(req.body?.vorname || req.body?.id || '').trim();
        const passwort = String(req.body?.passwort || '');
        if (!kennung || !passwort) {
            return res.json({ status: 'error', message: 'Bitte Vorname und Passwort eingeben.' });
        }
        if (kennung.toLowerCase() === ADMIN_NAME.toLowerCase() || kennung === '1') {
            if (passwort === ADMIN_PASS) {
                await logActivity(ADMIN_NAME, 'login', 'KI', 'Besitzer/Admin eingeloggt');
                const adminUser = findUserByName(ADMIN_NAME, true);
                return res.json({
                    status: 'ok',
                    role: 'admin',
                    adminLevel: 'owner',
                    id: '1',
                    vorname: ADMIN_NAME,
                    geburtsdatum: adminUser?.geburtsdatum || '',
                    klasse: adminUser?.klasse || 'Admin',
                    avatar_data: adminUser?.avatar_data || null,
                    avatar_mime: adminUser?.avatar_mime || null
                });
            }
            return res.json({ status: 'error', message: 'Falsches Besitzer-Passwort!' });
        }
        let gefunden = findUserByName(kennung, true);
        if (!gefunden) {
            const allUsers = getAllUsers(true);
            gefunden = allUsers.find((u) => String(u.id).trim() === kennung) || null;
        }
        if (!gefunden) {
            return res.json({
                status: 'error',
                message: 'Kein Konto gefunden. Bitte unten auf Registrierung klicken.'
            });
        }
        if (gefunden.passwort !== passwort) {
            return res.json({ status: 'error', message: 'Falsches Passwort für diesen Vornamen.' });
        }
        if (gefunden.status === 'wartend') {
            return res.json({ status: 'wartend', vorname: gefunden.vorname });
        }
        if (gefunden.status === 'abgelehnt') {
            return res.json({ status: 'error', message: 'Deine Anfrage wurde vom Besitzer abgelehnt.' });
        }
        const isSecond = isSecondaryAdmin(gefunden);
        const roleOut = isSecond ? 'admin' : 'user';
        await logActivity(gefunden.vorname, 'login', 'KI', 'Im Portal angemeldet');
        return res.json({
            status: 'ok',
            role: roleOut,
            adminLevel: isSecond ? 'secondary' : 'none',
            id: gefunden.id,
            vorname: gefunden.vorname,
            geburtsdatum: gefunden.geburtsdatum || '',
            klasse: gefunden.klasse || '',
            avatar_data: gefunden.avatar_data || null,
            avatar_mime: gefunden.avatar_mime || null
        });
    } catch (err) {
        console.error('Auth-Fehler:', err?.message || err);
        return res.json({ status: 'error', message: 'Fehler beim Login.' });
    }
});

// 1B. Profil abrufen
app.get('/api/profile/:username', (req, res) => {
    try {
        const username = decodeURIComponent(req.params.username).trim();
        if (username.toLowerCase() === ADMIN_NAME.toLowerCase()) {
            const adminRow = findUserByName(ADMIN_NAME, true);
            return res.json({
                profile: {
                    id: '1',
                    vorname: ADMIN_NAME,
                    geburtsdatum: adminRow?.geburtsdatum || '',
                    klasse: adminRow?.klasse || 'Admin',
                    avatar_data: adminRow?.avatar_data || null,
                    avatar_mime: adminRow?.avatar_mime || null,
                    status: 'aktiv'
                }
            });
        }
        const user = findUserByName(username, true);
        if (!user) return res.json({ profile: null });
        const { passwort, ...safeUser } = user;
        res.json({ profile: safeUser });
    } catch (err) {
        console.error('Profil-Abruf Fehler:', err?.message || err);
        res.status(500).json({ error: 'Fehler beim Laden des Profils' });
    }
});

// 1C. Profil ändern
app.post('/api/profile/update', async (req, res) => {
    try {
        const currentUsername = String(req.body?.currentUsername || '').trim();
        const neuerVorname = String(req.body?.vorname || '').trim();
        const geburtsdatum = String(req.body?.geburtsdatum || '').trim();
        const klasse = String(req.body?.klasse || '').trim();
        const avatarData = req.body?.avatarData ?? undefined;
        const avatarMime = req.body?.avatarMime ?? undefined;
        if (!currentUsername || !neuerVorname) {
            return res.json({ status: 'error', message: 'Vorname darf nicht leer sein.' });
        }
        const isAdmin = currentUsername.toLowerCase() === ADMIN_NAME.toLowerCase();
        if (!isAdmin && neuerVorname.toLowerCase() === ADMIN_NAME.toLowerCase()) {
            return res.json({ status: 'error', message: 'Dieser Name wurde schon eingegeben.' });
        }
        const existingWithName = findUserByName(neuerVorname, false);
        if (
            existingWithName &&
            existingWithName.vorname.toLowerCase() !== currentUsername.toLowerCase()
        ) {
            return res.json({ status: 'error', message: 'Dieser Name wurde schon eingegeben.' });
        }
        const currentUserRow = findUserByName(currentUsername, true);
        const nextAvData = avatarData !== undefined ? avatarData : (currentUserRow?.avatar_data || null);
        const nextAvMime = avatarMime !== undefined ? avatarMime : (currentUserRow?.avatar_mime || null);
        if (isAdmin) {
            const idx = storeCache.portalUsers.findIndex(
                (u) => currentUserRow && String(u.id) === String(currentUserRow.id)
            );
            if (idx >= 0) {
                storeCache.portalUsers[idx] = {
                    ...storeCache.portalUsers[idx],
                    vorname: neuerVorname,
                    geburtsdatum,
                    klasse,
                    avatar_data: nextAvData,
                    avatar_mime: nextAvMime
                };
            } else {
                storeCache.portalUsers.push({
                    id: '1',
                    vorname: neuerVorname,
                    passwort: ADMIN_PASS,
                    geburtsdatum,
                    klasse,
                    role: 'admin',
                    avatar_data: nextAvData,
                    avatar_mime: nextAvMime,
                    status: 'aktiv',
                    created_at: new Date().toISOString()
                });
            }
            if (neuerVorname !== currentUsername) {
                const rx = exactCiRegex(currentUsername);
                storeCache.chatSessions.forEach((s) => { if (rx.test(s.username)) s.username = neuerVorname; });
                storeCache.userActivities.forEach((a) => { if (rx.test(a.username)) a.username = neuerVorname; });
            }
            await saveStore();
            await logActivity(neuerVorname, 'profile_update', null, 'Profil / Avatar aktualisiert');
            return res.json({
                status: 'ok',
                profile: {
                    id: '1',
                    vorname: neuerVorname,
                    geburtsdatum,
                    klasse,
                    avatar_data: nextAvData,
                    avatar_mime: nextAvMime,
                    status: 'aktiv'
                }
            });
        }
        if (!currentUserRow) {
            return res.json({ status: 'error', message: 'Nutzer nicht gefunden.' });
        }
        const idx = storeCache.portalUsers.findIndex((u) => String(u.id) === String(currentUserRow.id));
        if (idx >= 0) {
            storeCache.portalUsers[idx] = {
                ...storeCache.portalUsers[idx],
                vorname: neuerVorname,
                geburtsdatum,
                klasse,
                avatar_data: nextAvData,
                avatar_mime: nextAvMime
            };
        }
        if (neuerVorname !== currentUsername) {
            const rx = exactCiRegex(currentUsername);
            storeCache.chatSessions.forEach((s) => { if (rx.test(s.username)) s.username = neuerVorname; });
            storeCache.userActivities.forEach((a) => { if (rx.test(a.username)) a.username = neuerVorname; });
        }
        await saveStore();
        await logActivity(neuerVorname, 'profile_update', null, 'Profil / Avatar aktualisiert');
        return res.json({
            status: 'ok',
            profile: {
                id: currentUserRow.id,
                vorname: neuerVorname,
                geburtsdatum,
                klasse,
                avatar_data: nextAvData,
                avatar_mime: nextAvMime,
                status: currentUserRow.status
            }
        });
    } catch (err) {
        console.error('Profil-Update Fehler:', err?.message || err);
        return res.json({ status: 'error', message: 'Fehler beim Speichern des Profils.' });
    }
});

// 2. Status-Check
app.get('/api/status/:vorname', (req, res) => {
    const gefunden = findUserByName(req.params.vorname.trim(), false);
    if (!gefunden) return res.json({ status: 'error' });
    res.json({ status: gefunden.status });
});

// 3. Aktivität speichern
app.post('/api/activity', async (req, res) => {
    const { username, type, tab, detail } = req.body || {};
    if (!username || !detail) return res.json({ ok: false });
    await logActivity(username, type || 'action', tab || null, detail);
    res.json({ ok: true });
});

// 4. Admin: Alle Nutzer
app.post('/api/admin/users', (req, res) => {
    const perm = hasApprovalPermission({
        adminPass: req.body?.adminPass,
        actorUsername: req.body?.actorUsername
    });
    if (!perm.allowed) return res.status(403).json({ error: 'Kein Zugriff' });
    const users = getAllUsers(true);
    res.json(
        users.map(({ passwort, ...rest }) => ({
            ...rest,
            isOwner: isPrimaryOwner(rest),
            isSecondaryAdmin: isSecondaryAdmin(rest)
        }))
    );
});

// Admin: Alle Daten komplett löschen (nur Haupt-Besitzer)
app.post('/api/admin/wipe-all', async (req, res) => {
    try {
        const adminPass = req.body?.adminPass;
        if (adminPass !== ADMIN_PASS) {
            return res.status(403).json({ status: 'error', message: 'Nur der Haupt-Admin darf alles löschen.' });
        }
        const adminRx = exactCiRegex(ADMIN_NAME);
        const keptAdmins = storeCache.portalUsers.filter(
            (u) => String(u.id) === '1' || adminRx.test(String(u.vorname || ''))
        );
        storeCache = createEmptyStore();
        storeCache.portalUsers = keptAdmins;
        await saveStore();
        return res.json({ status: 'ok', message: 'Alle Daten wurden gelöscht.' });
    } catch (err) {
        console.error('Wipe-All Fehler:', err?.message || err);
        return res.status(500).json({ status: 'error', message: 'Fehler beim Löschen aller Daten.' });
    }
});

// 5. Admin: Freigabe / 2. Admin setzen / Aktion
app.post('/api/admin/action', async (req, res) => {
    try {
        const { adminPass, actorUsername, id, action, role } = req.body || {};
        const perm = hasApprovalPermission({ adminPass, actorUsername });
        if (!perm.allowed) {
            return res.status(403).json({ status: 'error', error: 'Kein Zugriff' });
        }
        const target = storeCache.portalUsers.find((u) => String(u.id) === String(id));
        if (!target) {
            return res.status(404).json({ status: 'error', error: 'Nutzer nicht gefunden' });
        }
        if (isPrimaryOwner(target)) {
            return res.status(403).json({
                status: 'error',
                error: 'Der Haupt-Admin kann nicht geändert oder gelöscht werden.'
            });
        }
        if (!perm.isOwner) {
            if (action === 'delete' || action === 'toggle_second_admin' || role !== undefined) {
                return res.status(403).json({
                    status: 'error',
                    error: 'Als zweiter Admin darfst du nur Freigaben (aktiv/wartend/abgelehnt) durchführen.'
                });
            }
            if (!['aktiv', 'wartend', 'abgelehnt'].includes(String(action || ''))) {
                return res.status(400).json({ status: 'error', error: 'Ungültige Freigabe-Aktion.' });
            }
        }
        if (action === 'delete') {
            storeCache.portalUsers = storeCache.portalUsers.filter((u) => String(u.id) !== String(id));
        } else if (action === 'toggle_second_admin' && perm.isOwner) {
            const currentlySecond = isSecondaryAdmin(target);
            if (!currentlySecond) {
                target.status = 'aktiv';
                target.role = 'admin';
            } else {
                target.role = 'user';
            }
        } else if (action) {
            target.status = action;
            if (action !== 'aktiv' && String(target.role || '').toLowerCase() === 'admin') {
                target.role = 'user';
            }
        }
        if (perm.isOwner && role !== undefined) {
            const cleanRole = String(role || 'user').trim().toLowerCase();
            target.role = cleanRole === 'admin' ? 'admin' : 'user';
            if (target.role === 'admin') {
                target.status = 'aktiv';
            }
        }
        await saveStore();
        return res.json({
            success: true,
            status: 'ok',
            user: {
                ...stripUserFields(target, false, false),
                isOwner: isPrimaryOwner(target),
                isSecondaryAdmin: isSecondaryAdmin(target)
            }
        });
    } catch (err) {
        console.error('Admin-Aktion Fehler:', err?.message || err);
        return res.status(500).json({ status: 'error', error: 'Fehler bei der Admin-Aktion.' });
    }
});

// 6. Admin: Ansehen (nur Profil, Chats & KI)
app.post('/api/admin/inspect/:username', (req, res) => {
    try {
        const perm = hasApprovalPermission({
            adminPass: req.body?.adminPass,
            actorUsername: req.body?.actorUsername
        });
        if (!perm.allowed) return res.status(403).json({ error: 'Kein Zugriff' });
        const targetUser = decodeURIComponent(req.params.username).trim();
        const foundUser = findUserByName(targetUser, true);
        const realName = foundUser?.vorname || targetUser;
        const userRx = exactCiRegex(realName);
        const profile = foundUser
            ? {
                  id: foundUser.id,
                  vorname: foundUser.vorname,
                  geburtsdatum: foundUser.geburtsdatum || '',
                  klasse: foundUser.klasse || '',
                  role: isPrimaryOwner(foundUser) ? 'owner' : (isSecondaryAdmin(foundUser) ? 'secondary_admin' : 'user'),
                  avatar_data: foundUser.avatar_data || null,
                  avatar_mime: foundUser.avatar_mime || null,
                  status: foundUser.status || 'aktiv',
                  created_at: foundUser.created_at || null
              }
            : { vorname: targetUser };
        const dms = storeCache.directMessages
            .filter(
                (m) =>
                    userRx.test(String(m.sender_user || '')) ||
                    userRx.test(String(m.recipient_user || ''))
            )
            .map((m) => ({
                id: m.id,
                type: 'direct',
                with: userRx.test(String(m.sender_user || '')) ? m.recipient_user : m.sender_user,
                sender_user: m.sender_user,
                recipient_user: m.recipient_user,
                content: m.content,
                created_at: m.created_at
            }));
        const groupNameMap = new Map(storeCache.groupChats.map((g) => [g.id, g.name]));
        const groupMsgs = storeCache.groupMessages
            .filter((m) => userRx.test(String(m.sender_user || '')))
            .map((m) => ({
                id: m.id,
                type: 'group',
                with: groupNameMap.get(m.group_id) || m.group_id,
                sender_user: m.sender_user,
                content: m.content,
                created_at: m.created_at
            }));
        const chats = [...dms, ...groupMsgs]
            .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))
            .slice(0, 50);
        const sessions = storeCache.chatSessions
            .filter((s) => userRx.test(String(s.username || '')))
            .sort((a, b) => new Date(b.updated_at || 0) - new Date(a.updated_at || 0));
        const sessionIds = sessions.map((s) => s.id);
        const titleMap = new Map(sessions.map((s) => [s.id, s.title]));
        const messages = sessionIds.length
            ? storeCache.chatMessages
                  .filter((m) => sessionIds.includes(m.session_id))
                  .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))
                  .slice(0, 50)
                  .map((m) => ({
                      id: m.id,
                      session_id: m.session_id,
                      session_title: titleMap.get(m.session_id) || '',
                      role: m.role,
                      content: m.content,
                      created_at: m.created_at
                  }))
            : [];
        res.json({
            username: realName,
            profile,
            chats,
            ki: {
                sessions,
                messages
            },
            sessions,
            messages
        });
    } catch (err) {
        console.error('Inspect-Fehler:', err?.message || err);
        res.status(500).json({ error: 'Fehler beim Laden der Nutzerdaten' });
    }
});

// --- FREUNDE, SUPPORT & CHAT ---
app.get('/api/support/senders/:adminName', (req, res) => {
    try {
        const adminName = decodeURIComponent(req.params.adminName).trim();
        const rows = storeCache.directMessages.filter((m) =>
            matchesQuery(m, {
                recipient_user: exactCiRegex(adminName),
                sender_user: { $not: exactCiRegex(adminName) }
            })
        );
        const uniqueNames = [];
        const seen = new Set();
        for (const r of rows) {
            const key = String(r.sender_user || '').toLowerCase();
            if (key && !seen.has(key)) {
                seen.add(key);
                uniqueNames.push(r.sender_user);
            }
        }
        const allUsers = getAllUsers(false);
        const idMap = new Map();
        for (const u of allUsers) idMap.set(String(u.vorname).toLowerCase(), u.id);
        const senders = uniqueNames.map((name) => ({
            username: name,
            id: idMap.get(String(name).toLowerCase()) || ''
        }));
        res.json({ senders });
    } catch (err) {
        console.error('Support senders Fehler:', err?.message || err);
        res.status(500).json({ error: 'Fehler' });
    }
});

app.get('/api/support/threads/:username', (req, res) => {
    try {
        const username = decodeURIComponent(req.params.username).trim();
        const users = getAllUsers(true);
        const me = users.find((u) => String(u.vorname).toLowerCase() === username.toLowerCase());
        const isOwnerAdmin = username.toLowerCase() === ADMIN_NAME.toLowerCase();
        if (!isOwnerAdmin && !isSupportOrAdminUser(me)) {
            return res.json({ threads: [] });
        }
        const supportActors = getSupportActorSet();
        const allDms = storeCache.directMessages
            .filter((m) =>
                matchesQuery(m, {
                    $or: [
                        { recipient_user: /^support$/i },
                        { recipient_user: exactCiRegex(ADMIN_NAME) },
                        { sender_user: /^support$/i }
                    ]
                })
            )
            .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
        const userMap = new Map();
        for (const u of users) {
            userMap.set(String(u.vorname).toLowerCase(), u);
        }
        const threadMap = new Map();
        for (const m of allDms) {
            const sLower = String(m.sender_user || '').trim().toLowerCase();
            const rLower = String(m.recipient_user || '').trim().toLowerCase();
            let customerName = '';
            if ((rLower === 'support' || rLower === ADMIN_NAME.toLowerCase()) && !supportActors.has(sLower)) {
                customerName = String(m.sender_user || '').trim();
            } else if (sLower === 'support' && rLower !== 'support' && !supportActors.has(rLower)) {
                customerName = String(m.recipient_user || '').trim();
            }
            if (!customerName) continue;
            const key = customerName.toLowerCase();
            const uInfo = userMap.get(key);
            if (!threadMap.has(key)) {
                threadMap.set(key, {
                    username: uInfo?.vorname || customerName,
                    avatar_data: uInfo?.avatar_data || null,
                    avatar_mime: uInfo?.avatar_mime || null,
                    lastMessage: m.content || '',
                    lastTime: m.created_at
                });
            } else {
                const existing = threadMap.get(key);
                existing.lastMessage = m.content || existing.lastMessage;
                existing.lastTime = m.created_at;
            }
        }
        const threads = [...threadMap.values()].sort(
            (a, b) => new Date(b.lastTime || 0) - new Date(a.lastTime || 0)
        );
        res.json({ threads });
    } catch (err) {
        console.error('Support-Threads Fehler:', err?.message || err);
        res.status(500).json({ error: 'Fehler beim Laden der Support-Chats' });
    }
});

app.post('/api/support/reply', async (req, res) => {
    try {
        const actor = String(req.body?.actorUser || '').trim();
        const customerUser = String(req.body?.customerUser || '').trim();
        const content = String(req.body?.content || '').trim();
        const imageData = req.body?.imageData || null;
        const imageMime = req.body?.imageMime || 'image/jpeg';
        const users = getAllUsers(true);
        const me = users.find((u) => String(u.vorname).toLowerCase() === actor.toLowerCase());
        const isOwnerAdmin = actor.toLowerCase() === ADMIN_NAME.toLowerCase();
        if (!isOwnerAdmin && !isSupportOrAdminUser(me)) {
            return res.json({ status: 'error', message: 'Keine Berechtigung.' });
        }
        if (!customerUser || (!content && !imageData)) {
            return res.json({ status: 'error', message: 'Nachricht oder Bild fehlt.' });
        }
        const now = new Date().toISOString();
        const created = {
            id: 'dm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            sender_user: 'Support',
            recipient_user: customerUser,
            content: content || 'Bild gesendet',
            image_data: imageData,
            image_mime: imageData ? imageMime : null,
            edited: false,
            created_at: now,
            updated_at: now
        };
        storeCache.directMessages.push(created);
        await saveStore();
        res.json({
            status: 'ok',
            message: created
        });
    } catch (err) {
        console.error('Support-Antwort Fehler:', err?.message || err);
        res.json({ status: 'error', message: 'Fehler beim Senden.' });
    }
});

app.get('/api/friends/:username', (req, res) => {
    try {
        const username = decodeURIComponent(req.params.username).trim();
        if (!username) return res.json({ friends: [], incoming: [], outgoing: [] });
        const reqRows = storeCache.friendRequests
            .filter((r) =>
                matchesQuery(r, {
                    $or: [
                        { from_user: exactCiRegex(username) },
                        { to_user: exactCiRegex(username) }
                    ]
                })
            )
            .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
        const nickRows = storeCache.friendNicknames.filter((n) =>
            exactCiRegex(username).test(String(n.owner_user || ''))
        );
        const nickMap = new Map();
        for (const n of nickRows) nickMap.set(String(n.friend_user).toLowerCase(), n.nickname);
        const allUsers = getAllUsers(true);
        const userMap = new Map();
        for (const u of allUsers) userMap.set(String(u.vorname).toLowerCase(), u);
        const friends = [];
        const incoming = [];
        const outgoing = [];
        for (const r of reqRows) {
            const isFromMe = String(r.from_user).toLowerCase() === username.toLowerCase();
            const otherName = isFromMe ? r.to_user : r.from_user;
            const uInfo = userMap.get(String(otherName).toLowerCase());
            const otherId = uInfo?.id || '';
            const avData = uInfo?.avatar_data || null;
            const avMime = uInfo?.avatar_mime || null;
            if (r.status === 'accepted') {
                friends.push({
                    username: otherName,
                    id: otherId,
                    nickname: nickMap.get(String(otherName).toLowerCase()) || '',
                    avatar_data: avData,
                    avatar_mime: avMime
                });
            } else if (r.status === 'pending') {
                if (isFromMe) {
                    outgoing.push({ requestId: r.id, username: otherName, id: otherId, avatar_data: avData, avatar_mime: avMime });
                } else {
                    incoming.push({ requestId: r.id, username: otherName, id: otherId, avatar_data: avData, avatar_mime: avMime });
                }
            }
        }
        res.json({ friends, incoming, outgoing });
    } catch (err) {
        console.error('Freunde laden Fehler:', err?.message || err);
        res.status(500).json({ error: 'Fehler beim Laden der Freunde' });
    }
});

app.post('/api/friends/request', async (req, res) => {
    try {
        const fromUser = String(req.body?.fromUser || '').trim();
        const targetId = String(req.body?.targetId || '').trim();
        if (!fromUser || !targetId) {
            return res.json({ status: 'error', message: 'Bitte eine ID eingeben.' });
        }
        const targetUser = resolveUserIdentifier(targetId);
        if (!targetUser || isSupportOrAdminUser(targetUser)) {
            return res.json({ status: 'error', message: 'Keine Person mit dieser ID gefunden.' });
        }
        if (String(targetUser.vorname).toLowerCase() === fromUser.toLowerCase()) {
            return res.json({ status: 'error', message: 'Du kannst nicht deine eigene ID hinzufügen.' });
        }
        const existing = storeCache.friendRequests.find((r) =>
            matchesQuery(r, {
                $or: [
                    { from_user: exactCiRegex(fromUser), to_user: exactCiRegex(targetUser.vorname) },
                    { from_user: exactCiRegex(targetUser.vorname), to_user: exactCiRegex(fromUser) }
                ]
            })
        );
        if (existing) {
            if (existing.status === 'accepted') return res.json({ status: 'error', message: 'Ihr seid bereits befreundet.' });
            if (existing.status === 'pending') return res.json({ status: 'error', message: 'Anfrage ist bereits offen.' });
        }
        const id = 'freq_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
        storeCache.friendRequests.push({
            id,
            from_user: fromUser,
            to_user: targetUser.vorname,
            status: 'pending',
            created_at: new Date().toISOString()
        });
        await saveStore();
        res.json({ status: 'ok', targetName: targetUser.vorname });
    } catch (err) {
        console.error('Freundesanfrage Fehler:', err?.message || err);
        res.json({ status: 'error', message: 'Fehler beim Senden der Anfrage.' });
    }
});

app.post('/api/friends/remove', async (req, res) => {
    try {
        const username = String(req.body?.username || '').trim();
        const friendUsername = String(req.body?.friendUsername || '').trim();
        if (!username || !friendUsername) {
            return res.status(400).json({ status: 'error', message: 'Fehlende Daten.' });
        }
        storeCache.friendRequests = storeCache.friendRequests.filter(
            (r) =>
                !matchesQuery(r, {
                    $or: [
                        { from_user: exactCiRegex(username), to_user: exactCiRegex(friendUsername) },
                        { from_user: exactCiRegex(friendUsername), to_user: exactCiRegex(username) }
                    ]
                })
        );
        storeCache.friendNicknames = storeCache.friendNicknames.filter(
            (n) =>
                !matchesQuery(n, {
                    $or: [
                        { owner_user: exactCiRegex(username), friend_user: exactCiRegex(friendUsername) },
                        { owner_user: exactCiRegex(friendUsername), friend_user: exactCiRegex(username) }
                    ]
                })
        );
        await saveStore();
        return res.json({ status: 'ok' });
    } catch (err) {
        console.error('Freund löschen Fehler:', err?.message || err);
        return res.status(500).json({ status: 'error', message: 'Fehler beim Entfernen des Freundes.' });
    }
});

app.post('/api/friends/block', (req, res) => {
    return res.json({ status: 'ok' });
});

app.post('/api/friends/respond', async (req, res) => {
    try {
        const requestId = String(req.body?.requestId || '').trim();
        const decision = String(req.body?.decision || '').trim();
        if (!requestId || !['accepted', 'rejected'].includes(decision)) return res.json({ status: 'error' });
        if (decision === 'rejected') {
            storeCache.friendRequests = storeCache.friendRequests.filter((r) => r.id !== requestId);
        } else {
            const reqDoc = storeCache.friendRequests.find((r) => r.id === requestId);
            if (reqDoc) reqDoc.status = 'accepted';
        }
        await saveStore();
        res.json({ status: 'ok' });
    } catch (err) {
        console.error('Freundesanfrage Antwort Fehler:', err?.message || err);
        res.json({ status: 'error' });
    }
});

app.post('/api/friends/cancel', async (req, res) => {
    try {
        const requestId = String(req.body?.requestId || '').trim();
        const username = String(req.body?.username || '').trim();
        const targetUsername = String(req.body?.targetUsername || '').trim();
        if (requestId) {
            storeCache.friendRequests = storeCache.friendRequests.filter(
                (r) => !(r.id === requestId && r.status === 'pending')
            );
        } else if (username && targetUsername) {
            storeCache.friendRequests = storeCache.friendRequests.filter(
                (r) =>
                    !matchesQuery(r, {
                        from_user: exactCiRegex(username),
                        to_user: exactCiRegex(targetUsername),
                        status: 'pending'
                    })
            );
        }
        await saveStore();
        return res.json({ status: 'ok' });
    } catch (err) {
        console.error('Anfrage zurückziehen Fehler:', err?.message || err);
        return res.json({ status: 'error' });
    }
});

app.post('/api/friends/nickname', async (req, res) => {
    try {
        const ownerUser = String(req.body?.ownerUser || '').trim();
        const friendUser = String(req.body?.friendUser || '').trim();
        const nickname = String(req.body?.nickname || '').trim();
        if (!ownerUser || !friendUser) return res.json({ status: 'error' });
        if (!nickname) {
            storeCache.friendNicknames = storeCache.friendNicknames.filter(
                (n) =>
                    !matchesQuery(n, {
                        owner_user: exactCiRegex(ownerUser),
                        friend_user: exactCiRegex(friendUser)
                    })
            );
        } else {
            const idx = storeCache.friendNicknames.findIndex(
                (n) =>
                    String(n.owner_user).toLowerCase() === ownerUser.toLowerCase() &&
                    String(n.friend_user).toLowerCase() === friendUser.toLowerCase()
            );
            if (idx >= 0) {
                storeCache.friendNicknames[idx] = {
                    ...storeCache.friendNicknames[idx],
                    nickname,
                    updated_at: new Date().toISOString()
                };
            } else {
                storeCache.friendNicknames.push({
                    owner_user: ownerUser,
                    friend_user: friendUser,
                    nickname,
                    updated_at: new Date().toISOString()
                });
            }
        }
        await saveStore();
        res.json({ status: 'ok', nickname });
    } catch (err) {
        console.error('Spitzname Fehler:', err?.message || err);
        res.json({ status: 'error' });
    }
});

app.get('/api/dm/:userA/:userB', (req, res) => {
    try {
        const userA = decodeURIComponent(req.params.userA).trim();
        const userB = decodeURIComponent(req.params.userB).trim();
        const isSupportThread = userA.toLowerCase() === 'support' || userB.toLowerCase() === 'support';
        if (isSupportThread) {
            const customer = userA.toLowerCase() === 'support' ? userB : userA;
            const rows = storeCache.directMessages
                .filter((m) =>
                    matchesQuery(m, {
                        $or: [
                            { sender_user: exactCiRegex(customer), recipient_user: /^support$/i },
                            { sender_user: /^support$/i, recipient_user: exactCiRegex(customer) },
                            { sender_user: exactCiRegex(customer), recipient_user: exactCiRegex(ADMIN_NAME) }
                        ]
                    })
                )
                .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
            return res.json({ messages: rows });
        }
        const rows = storeCache.directMessages
            .filter((m) =>
                matchesQuery(m, {
                    $or: [
                        { sender_user: exactCiRegex(userA), recipient_user: exactCiRegex(userB) },
                        { sender_user: exactCiRegex(userB), recipient_user: exactCiRegex(userA) }
                    ]
                })
            )
            .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
        res.json({ messages: rows });
    } catch (err) {
        console.error('DM laden Fehler:', err?.message || err);
        res.status(500).json({ error: 'Fehler beim Laden der Nachrichten' });
    }
});

app.post('/api/dm/send', async (req, res) => {
    try {
        const senderUser = String(req.body?.senderUser || '').trim();
        let recipientUser = String(req.body?.recipientUser || '').trim();
        const content = String(req.body?.content || '').trim();
        const imageData = req.body?.imageData || null;
        const imageMime = req.body?.imageMime || 'image/jpeg';
        if (!senderUser || !recipientUser || (!content && !imageData)) {
            return res.json({ status: 'error', message: 'Nachricht oder Bild fehlt.' });
        }
        if (recipientUser.toLowerCase() === 'support') {
            recipientUser = 'Support';
        }
        const now = new Date().toISOString();
        const created = {
            id: 'dm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            sender_user: senderUser,
            recipient_user: recipientUser,
            content: content || 'Bild gesendet',
            image_data: imageData,
            image_mime: imageData ? imageMime : null,
            edited: false,
            created_at: now,
            updated_at: now
        };
        storeCache.directMessages.push(created);
        await saveStore();
        res.json({
            status: 'ok',
            message: created
        });
    } catch (err) {
        console.error('DM senden Fehler:', err?.message || err);
        res.json({ status: 'error', message: 'Fehler beim Senden.' });
    }
});

app.patch('/api/dm/:id', async (req, res) => {
    try {
        const id = req.params.id;
        const senderUser = String(req.body?.senderUser || '').trim();
        const content = String(req.body?.content || '').trim();
        if (!content) return res.json({ status: 'error', message: 'Text darf nicht leer sein.' });
        const msg = storeCache.directMessages.find(
            (m) => m.id === id && exactCiRegex(senderUser).test(String(m.sender_user || ''))
        );
        if (!msg) return res.json({ status: 'error', message: 'Nachricht kann nicht geändert werden.' });
        msg.content = content;
        msg.edited = true;
        msg.updated_at = new Date().toISOString();
        await saveStore();
        res.json({
            status: 'ok',
            message: { id: msg.id, content: msg.content, edited: msg.edited }
        });
    } catch (err) {
        console.error('DM ändern Fehler:', err?.message || err);
        res.json({ status: 'error' });
    }
});

app.delete('/api/dm/:id', async (req, res) => {
    try {
        const id = req.params.id;
        const senderUser = String(req.query?.senderUser || req.body?.senderUser || '').trim();
        storeCache.directMessages = storeCache.directMessages.filter(
            (m) => !(m.id === id && exactCiRegex(senderUser).test(String(m.sender_user || '')))
        );
        await saveStore();
        res.json({ status: 'ok' });
    } catch (err) {
        console.error('DM löschen Fehler:', err?.message || err);
        res.json({ status: 'error' });
    }
});

app.delete('/api/dm/thread/:userA/:userB', async (req, res) => {
    try {
        const userA = decodeURIComponent(req.params.userA).trim();
        const userB = decodeURIComponent(req.params.userB).trim();
        if (!userA || !userB) return res.json({ status: 'error' });
        if (userB.toLowerCase() === 'support') {
            storeCache.directMessages = storeCache.directMessages.filter(
                (m) =>
                    !matchesQuery(m, {
                        $or: [
                            { sender_user: exactCiRegex(userA), recipient_user: /^support$/i },
                            { sender_user: /^support$/i, recipient_user: exactCiRegex(userA) },
                            { sender_user: exactCiRegex(userA), recipient_user: exactCiRegex(ADMIN_NAME) }
                        ]
                    })
            );
            await saveStore();
            return res.json({ status: 'ok' });
        }
        storeCache.directMessages = storeCache.directMessages.filter(
            (m) =>
                !matchesQuery(m, {
                    $or: [
                        { sender_user: exactCiRegex(userA), recipient_user: exactCiRegex(userB) },
                        { sender_user: exactCiRegex(userB), recipient_user: exactCiRegex(userA) }
                    ]
                })
        );
        await saveStore();
        res.json({ status: 'ok' });
    } catch (err) {
        console.error('Chat löschen Fehler:', err?.message || err);
        res.json({ status: 'error' });
    }
});

// --- GRUPPEN-CHATS ---
app.get('/api/groups/:username', (req, res) => {
    try {
        const username = decodeURIComponent(req.params.username).trim();
        if (!username) return res.json({ groups: [] });
        const userRx = exactCiRegex(username);
        const docs = storeCache.groupChats
            .filter((g) => Array.isArray(g.members) && g.members.some((m) => userRx.test(String(m || ''))))
            .sort((a, b) => new Date(b.updated_at || 0) - new Date(a.updated_at || 0));
        const groups = docs.map((d) => buildGroupPayload(d, username));
        res.json({ groups });
    } catch (err) {
        console.error('Gruppen laden Fehler:', err?.message || err);
        res.status(500).json({ error: 'Fehler beim Laden der Gruppen' });
    }
});

app.post('/api/groups/create', async (req, res) => {
    try {
        const creator = String(req.body?.username || '').trim();
        const name = String(req.body?.name || '').trim();
        const invited = Array.isArray(req.body?.members) ? req.body.members : [];
        if (!creator || !name) {
            return res.json({ status: 'error', message: 'Bitte einen Gruppennamen eingeben.' });
        }
        const myFriends = getAcceptedFriendsForUser(creator);
        const friendSet = new Set(myFriends.map((f) => f.toLowerCase()));
        const validMembers = [creator];
        const seen = new Set([creator.toLowerCase()]);
        for (const rawM of invited) {
            const cleanM = String(rawM || '').trim();
            const key = cleanM.toLowerCase();
            if (cleanM && !seen.has(key) && friendSet.has(key)) {
                const exactFriendName = myFriends.find((f) => f.toLowerCase() === key) || cleanM;
                seen.add(key);
                validMembers.push(exactFriendName);
            }
        }
        const now = new Date().toISOString();
        const created = {
            id: 'grp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            name,
            owner_user: creator,
            avatar_data: null,
            avatar_mime: null,
            members: validMembers,
            created_at: now,
            updated_at: now
        };
        storeCache.groupChats.push(created);
        await saveStore();
        res.json({ status: 'ok', group: buildGroupPayload(created, creator) });
    } catch (err) {
        console.error('Gruppe erstellen Fehler:', err?.message || err);
        res.json({ status: 'error', message: 'Fehler beim Erstellen der Gruppe.' });
    }
});

app.post('/api/groups/:groupId/add-members', async (req, res) => {
    try {
        const { groupId } = req.params;
        const actor = String(req.body?.username || '').trim();
        const toAdd = Array.isArray(req.body?.members) ? req.body.members : [];
        const group = storeCache.groupChats.find((g) => g.id === groupId);
        if (!group) return res.json({ status: 'error', message: 'Gruppe nicht gefunden.' });
        const isMember = (group.members || []).some((m) => String(m).toLowerCase() === actor.toLowerCase());
        if (!isMember) {
            return res.json({ status: 'error', message: 'Du bist kein Mitglied dieser Gruppe.' });
        }
        const actorFriends = getAcceptedFriendsForUser(actor);
        const friendSet = new Set(actorFriends.map((f) => f.toLowerCase()));
        const existingSet = new Set((group.members || []).map((m) => String(m).toLowerCase()));
        let addedCount = 0;
        for (const rawM of toAdd) {
            const cleanM = String(rawM || '').trim();
            const key = cleanM.toLowerCase();
            if (cleanM && !existingSet.has(key) && friendSet.has(key)) {
                const exactFriendName = actorFriends.find((f) => f.toLowerCase() === key) || cleanM;
                existingSet.add(key);
                group.members.push(exactFriendName);
                addedCount++;
            }
        }
        if (addedCount > 0) {
            group.updated_at = new Date().toISOString();
            await saveStore();
        }
        res.json({ status: 'ok', group: buildGroupPayload(group, actor) });
    } catch (err) {
        console.error('Mitglieder hinzufügen Fehler:', err?.message || err);
        res.json({ status: 'error', message: 'Fehler beim Hinzufügen.' });
    }
});

app.post('/api/groups/:groupId/settings', async (req, res) => {
    try {
        const { groupId } = req.params;
        const actor = String(req.body?.username || '').trim();
        const nextName = req.body?.name !== undefined ? String(req.body.name || '').trim() : undefined;
        const avatarData = req.body?.avatarData !== undefined ? req.body.avatarData : undefined;
        const avatarMime = req.body?.avatarMime !== undefined ? req.body.avatarMime : undefined;
        const group = storeCache.groupChats.find((g) => g.id === groupId);
        if (!group) return res.json({ status: 'error', message: 'Gruppe nicht gefunden.' });
        if (String(group.owner_user).toLowerCase() !== actor.toLowerCase()) {
            return res.json({ status: 'error', message: 'Nur der Gruppenersteller darf Name und Bild ändern.' });
        }
        if (nextName !== undefined) {
            if (!nextName) return res.json({ status: 'error', message: 'Gruppenname darf nicht leer sein.' });
            group.name = nextName;
        }
        if (avatarData !== undefined) {
            group.avatar_data = avatarData || null;
            group.avatar_mime = avatarData ? (avatarMime || 'image/jpeg') : null;
        }
        group.updated_at = new Date().toISOString();
        await saveStore();
        res.json({ status: 'ok', group: buildGroupPayload(group, actor) });
    } catch (err) {
        console.error('Gruppen-Einstellungen Fehler:', err?.message || err);
        res.json({ status: 'error', message: 'Fehler beim Speichern.' });
    }
});

app.post('/api/groups/:groupId/kick', async (req, res) => {
    try {
        const { groupId } = req.params;
        const actor = String(req.body?.username || '').trim();
        const targetMember = String(req.body?.targetUsername || '').trim();
        const group = storeCache.groupChats.find((g) => g.id === groupId);
        if (!group) return res.json({ status: 'error', message: 'Gruppe nicht gefunden.' });
        if (String(group.owner_user).toLowerCase() !== actor.toLowerCase()) {
            return res.json({ status: 'error', message: 'Nur der Gruppenersteller kann Mitglieder entfernen.' });
        }
        if (String(group.owner_user).toLowerCase() === targetMember.toLowerCase()) {
            return res.json({ status: 'error', message: 'Der Ersteller kann sich nicht selbst entfernen.' });
        }
        group.members = (group.members || []).filter(
            (m) => String(m).toLowerCase() !== targetMember.toLowerCase()
        );
        group.updated_at = new Date().toISOString();
        await saveStore();
        res.json({ status: 'ok', group: buildGroupPayload(group, actor) });
    } catch (err) {
        console.error('Mitglied entfernen Fehler:', err?.message || err);
        res.json({ status: 'error', message: 'Fehler beim Entfernen.' });
    }
});

app.delete('/api/groups/:groupId', async (req, res) => {
    try {
        const { groupId } = req.params;
        const actor = String(req.query?.username || req.body?.username || '').trim();
        const group = storeCache.groupChats.find((g) => g.id === groupId);
        if (!group) {
            return res.json({ status: 'error', message: 'Gruppe nicht gefunden.' });
        }
        if (String(group.owner_user || '').toLowerCase() !== actor.toLowerCase()) {
            return res.json({ status: 'error', message: 'Nur der Ersteller kann die Gruppe löschen.' });
        }
        storeCache.groupMessages = storeCache.groupMessages.filter((m) => m.group_id !== groupId);
        storeCache.groupChats = storeCache.groupChats.filter((g) => g.id !== groupId);
        await saveStore();
        res.json({ status: 'ok' });
    } catch (err) {
        console.error('Gruppe löschen Fehler:', err?.message || err);
        res.json({ status: 'error', message: 'Fehler beim Löschen der Gruppe.' });
    }
});

app.get('/api/groups/:groupId/messages', (req, res) => {
    try {
        const { groupId } = req.params;
        const msgs = storeCache.groupMessages
            .filter((m) => m.group_id === groupId)
            .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
        res.json({ messages: msgs });
    } catch (err) {
        console.error('Gruppen-Nachrichten Fehler:', err?.message || err);
        res.status(500).json({ error: 'Fehler beim Laden' });
    }
});

app.post('/api/groups/:groupId/send', async (req, res) => {
    try {
        const { groupId } = req.params;
        const senderUser = String(req.body?.senderUser || '').trim();
        const content = String(req.body?.content || '').trim();
        const imageData = req.body?.imageData || null;
        const imageMime = req.body?.imageMime || 'image/jpeg';
        if (!senderUser || (!content && !imageData)) {
            return res.json({ status: 'error', message: 'Nachricht oder Bild fehlt.' });
        }
        const group = storeCache.groupChats.find((g) => g.id === groupId);
        if (!group) return res.json({ status: 'error', message: 'Gruppe nicht gefunden.' });
        const isMember = (group.members || []).some((m) => String(m).toLowerCase() === senderUser.toLowerCase());
        if (!isMember) {
            return res.json({ status: 'error', message: 'Du bist nicht mehr in dieser Gruppe.' });
        }
        const now = new Date().toISOString();
        const created = {
            id: 'gmsg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            group_id: groupId,
            sender_user: senderUser,
            content: content || 'Bild gesendet',
            image_data: imageData,
            image_mime: imageData ? imageMime : null,
            edited: false,
            created_at: now,
            updated_at: now
        };
        storeCache.groupMessages.push(created);
        group.updated_at = now;
        await saveStore();
        res.json({
            status: 'ok',
            message: created
        });
    } catch (err) {
        console.error('Gruppen-Nachricht senden Fehler:', err?.message || err);
        res.json({ status: 'error', message: 'Fehler beim Senden.' });
    }
});

app.patch('/api/groups/:groupId/messages/:msgId', async (req, res) => {
    try {
        const { groupId, msgId } = req.params;
        const senderUser = String(req.body?.senderUser || '').trim();
        const content = String(req.body?.content || '').trim();
        if (!content) return res.json({ status: 'error' });
        const msg = storeCache.groupMessages.find(
            (m) => m.id === msgId && m.group_id === groupId && exactCiRegex(senderUser).test(String(m.sender_user || ''))
        );
        if (!msg) return res.json({ status: 'error' });
        msg.content = content;
        msg.edited = true;
        msg.updated_at = new Date().toISOString();
        await saveStore();
        res.json({ status: 'ok', message: { id: msg.id, content: msg.content, edited: msg.edited } });
    } catch (err) {
        console.error('Gruppen-Nachricht ändern Fehler:', err?.message || err);
        res.json({ status: 'error' });
    }
});

app.delete('/api/groups/:groupId/messages/:msgId', async (req, res) => {
    try {
        const { groupId, msgId } = req.params;
        const senderUser = String(req.query?.senderUser || req.body?.senderUser || '').trim();
        storeCache.groupMessages = storeCache.groupMessages.filter(
            (m) => !(m.id === msgId && m.group_id === groupId && exactCiRegex(senderUser).test(String(m.sender_user || '')))
        );
        await saveStore();
        res.json({ status: 'ok' });
    } catch (err) {
        console.error('Gruppen-Nachricht löschen Fehler:', err?.message || err);
        res.json({ status: 'error' });
    }
});

// --- KI-CHATS ---
app.get('/api/chats/:username', (req, res) => {
    try {
        const username = req.params.username.trim();
        const userRx = exactCiRegex(username);
        const sessions = storeCache.chatSessions
            .filter((s) => userRx.test(String(s.username || '')))
            .sort((a, b) => new Date(b.updated_at || 0) - new Date(a.updated_at || 0));
        res.json({ sessions });
    } catch (err) {
        console.error('Fehler beim Laden der Chats:', err?.message || err);
        res.status(500).json({ error: 'Fehler beim Laden der Chats' });
    }
});

app.post('/api/chats', async (req, res) => {
    try {
        const username = (req.body?.username || '').trim();
        const title = (req.body?.title || 'Neuer Chat').trim();
        if (!username) return res.status(400).json({ error: 'Nutzername fehlt' });
        const now = new Date().toISOString();
        const created = {
            id: 'chat_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
            username,
            title,
            created_at: now,
            updated_at: now
        };
        storeCache.chatSessions.push(created);
        await saveStore();
        res.json({
            session: {
                id: created.id,
                title: created.title,
                created_at: created.created_at,
                updated_at: created.updated_at
            }
        });
    } catch (err) {
        console.error('Fehler beim Erstellen des Chats:', err?.message || err);
        res.status(500).json({ error: 'Fehler beim Erstellen' });
    }
});

app.post('/api/chats/:id/auto-title', async (req, res) => {
    try {
        const sessionId = req.params.id;
        const promptText = String(req.body?.promptText || '').trim();
        if (!sessionId || !promptText) return res.json({ ok: false });
        if (!API_KEY || API_KEY === 'DEIN_AIza_API_KEY' || API_KEY === 'GEMINI_API_KEY') {
            return res.json({ ok: false });
        }
        const titlePrompt = `Erstelle einen sehr kurzen, passenden Kanalnamen (maximal 3 bis 4 Wörter, auf Deutsch, ohne Anführungszeichen, ohne Satzzeichen am Ende) für ein Chat-Thema, das mit dieser Nachricht beginnt:\n"${promptText.slice(0, 300)}"`;
        const { data } = await generateGeminiWithResilience({
            contents: [{ role: 'user', parts: [{ text: titlePrompt }] }]
        });
        let rawTitle = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        rawTitle = rawTitle
            .replace(/^["'„“»]+|["'“”«.!?:]+$/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 36);
        if (!rawTitle) return res.json({ ok: false });
        const sess = storeCache.chatSessions.find((s) => s.id === sessionId);
        if (sess) {
            sess.title = rawTitle;
            sess.updated_at = new Date().toISOString();
            await saveStore();
        }
        res.json({ ok: true, session: sess ? { id: sess.id, title: sess.title, updated_at: sess.updated_at } : { id: sessionId, title: rawTitle } });
    } catch (err) {
        console.error('Auto-Title Fehler:', err?.message || err);
        res.json({ ok: false });
    }
});

app.patch('/api/chats/:id', async (req, res) => {
    try {
        const id = req.params.id;
        const title = (req.body?.title || '').trim();
        if (!title) return res.status(400).json({ error: 'Titel fehlt' });
        const sess = storeCache.chatSessions.find((s) => s.id === id);
        if (sess) {
            sess.title = title;
            sess.updated_at = new Date().toISOString();
            await saveStore();
        }
        res.json({ session: sess || null });
    } catch (err) {
        console.error('Fehler beim Umbenennen:', err?.message || err);
        res.status(500).json({ error: 'Fehler beim Umbenennen' });
    }
});

app.delete('/api/chats/:id', async (req, res) => {
    try {
        storeCache.chatMessages = storeCache.chatMessages.filter((m) => m.session_id !== req.params.id);
        storeCache.chatSessions = storeCache.chatSessions.filter((s) => s.id !== req.params.id);
        await saveStore();
        res.json({ success: true });
    } catch (err) {
        console.error('Fehler beim Löschen:', err?.message || err);
        res.status(500).json({ error: 'Fehler beim Löschen' });
    }
});

app.get('/api/chats/:id/messages', (req, res) => {
    try {
        const messages = storeCache.chatMessages
            .filter((m) => m.session_id === req.params.id)
            .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
        res.json({ messages });
    } catch (err) {
        console.error('Fehler beim Laden der Nachrichten:', err?.message || err);
        res.status(500).json({ error: 'Fehler beim Laden der Nachrichten' });
    }
});

app.patch('/api/chats/:sessionId/messages/:msgId', async (req, res) => {
    try {
        const { sessionId, msgId } = req.params;
        const nextContent = String(req.body?.content || '').trim();
        const regenerate = Boolean(req.body?.regenerate);
        if (!nextContent) return res.json({ ok: false });
        const msg = storeCache.chatMessages.find((m) => m.id === msgId && m.session_id === sessionId);
        if (!msg) return res.json({ ok: false });
        msg.content = nextContent;
        if (regenerate && msg.role === 'user' && API_KEY) {
            storeCache.chatMessages = storeCache.chatMessages.filter(
                (m) => !(m.session_id === sessionId && new Date(m.created_at) > new Date(msg.created_at))
            );
            const historyRows = storeCache.chatMessages
                .filter((m) => m.session_id === sessionId)
                .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0))
                .slice(-20);
            const contents = historyRows.map((row) => {
                const parts = [];
                if (row.content) parts.push({ text: row.content });
                if (row.image_data) {
                    parts.push({
                        inline_data: {
                            mime_type: row.image_mime || 'image/jpeg',
                            data: row.image_data
                        }
                    });
                }
                return { role: row.role === 'ai' ? 'model' : 'user', parts };
            });
            const wantsSources = /\b(quelle|quellen|source|sources|link|links|beleg|nachweis)\b/i.test(nextContent);
            const bodyPayload = {
                systemInstruction: {
                    parts: [{ text: GEMINI_SYSTEM_INSTRUCTION }]
                },
                contents
            };
            if (wantsSources) {
                bodyPayload.tools = [{ google_search: {} }];
            }
            const { data: aiData } = await generateGeminiWithResilience(bodyPayload);
            const antwort =
                aiData?.candidates?.[0]?.content?.parts?.[0]?.text ||
                'Keine Antwort von der KI erhalten.';
            storeCache.chatMessages.push({
                id: 'msg_' + Date.now() + '_a',
                session_id: sessionId,
                role: 'ai',
                content: antwort,
                created_at: new Date().toISOString()
            });
            const sess = storeCache.chatSessions.find((s) => s.id === sessionId);
            if (sess) sess.updated_at = new Date().toISOString();
        }
        await saveStore();
        return res.json({ ok: true });
    } catch (err) {
        console.error('Nachricht bearbeiten Fehler:', err?.message || err);
        return res.status(500).json({ ok: false });
    }
});

app.post('/api/ki', async (req, res) => {
    try {
        const nachricht = req.body?.nachricht || '';
        const imageBase64 = req.body?.imageBase64 || null;
        const imageMimeType = req.body?.imageMimeType || 'image/jpeg';
        const sessionId = req.body?.sessionId || null;
        const username = (req.body?.username || '').trim();
        if (!nachricht.trim() && !imageBase64) {
            return res.json({ antwort: 'Bitte gib eine Nachricht oder ein Bild ein.' });
        }
        if (!API_KEY || API_KEY === 'DEIN_AIza_API_KEY' || API_KEY === 'GEMINI_API_KEY') {
            return res.json({ antwort: 'Bitte trage zuerst deinen echten API-Key in server.js ein.' });
        }
        const userPromptText = nachricht.trim() || 'Schau dir dieses Bild an:';
        if (sessionId) {
            const now = new Date().toISOString();
            storeCache.chatMessages.push({
                id: 'msg_' + Date.now() + '_u',
                session_id: sessionId,
                role: 'user',
                content: userPromptText,
                image_data: imageBase64,
                image_mime: imageBase64 ? imageMimeType : null,
                created_at: now
            });
            const sess = storeCache.chatSessions.find((s) => s.id === sessionId);
            if (sess) sess.updated_at = now;
            await saveStore();
        }
        if (username) {
            await logActivity(
                username,
                'ki_prompt',
                'KI',
                imageBase64 ? `[Bild] ${userPromptText}` : userPromptText
            );
        }
        let contents = [];
        if (sessionId) {
            const historyRows = storeCache.chatMessages
                .filter((m) => m.session_id === sessionId)
                .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0))
                .slice(-20);
            contents = historyRows.map((row) => {
                const geminiRole = row.role === 'ai' ? 'model' : 'user';
                const parts = [];
                if (row.content) {
                    parts.push({ text: row.content });
                }
                if (row.image_data) {
                    parts.push({
                        inline_data: {
                            mime_type: row.image_mime || 'image/jpeg',
                            data: row.image_data
                        }
                    });
                }
                return { role: geminiRole, parts };
            });
        }
        if (contents.length === 0) {
            const parts = [];
            if (nachricht.trim()) parts.push({ text: nachricht.trim() });
            if (imageBase64) {
                parts.push({
                    inline_data: {
                        mime_type: imageMimeType,
                        data: imageBase64
                    }
                });
            }
            contents = [{ role: 'user', parts }];
        }
        const wantsSources = /\b(quelle|quellen|source|sources|link|links|beleg|nachweis)\b/i.test(userPromptText);
        const geminiBody = {
            systemInstruction: {
                parts: [{ text: GEMINI_SYSTEM_INSTRUCTION }]
            },
            contents
        };
        if (wantsSources) {
            geminiBody.tools = [{ google_search: {} }];
        }
        const { data } = await generateGeminiWithResilience(geminiBody);
        if (data?.error) {
            console.error('Gemini API Fehler:', data.error);
            return res.json({ antwort: `API-Fehler: ${data.error.message}`, sources: [] });
        }
        const antwort =
            data?.candidates?.[0]?.content?.parts?.[0]?.text ||
            'Keine Antwort von der KI erhalten.';
        const chunks = data?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
        const sources = [];
        const seenUrls = new Set();
        for (const ch of chunks) {
            const uri = ch?.web?.uri;
            const title = ch?.web?.title || uri;
            if (uri && !seenUrls.has(uri)) {
                seenUrls.add(uri);
                sources.push({ title, url: uri });
            }
        }
        if (sessionId) {
            const now = new Date().toISOString();
            storeCache.chatMessages.push({
                id: 'msg_' + Date.now() + '_a',
                session_id: sessionId,
                role: 'ai',
                content: antwort,
                created_at: now
            });
            const sess = storeCache.chatSessions.find((s) => s.id === sessionId);
            if (sess) sess.updated_at = now;
            await saveStore();
        }
        res.json({ antwort, sources });
    } catch (err) {
        console.error('KI-Route Fehler:', err?.message || err);
        res.json({ antwort: 'Fehler bei der Verbindung zur KI.', sources: [] });
    }
});

ensureStore()
    .catch((err) => console.error('Data-Store Init-Fehler:', err))
    .finally(() => {
        app.listen(PORT, () => {
            const mode = hasSupabase ? `Supabase (${SUPABASE_TABLE})` : 'data/db.json';
            console.log(`Portal läuft auf http://localhost:${PORT} (Speicher: ${mode})`);
        });
    });
