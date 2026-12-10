(function () {
    let adminPass = null;
    let liveTimer = null;
    let inspectedUser = null;
    let lastInspectSignature = '';

    function escapeHtml(str) {
        return String(str || '').replace(/[&<>"']/g, (m) => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        }[m]));
    }

    function getAvatarUrl(name, avData, avMime) {
        if (avData) {
            return `data:${avMime || 'image/jpeg'};base64,${avData}`;
        }
        const letter = String(name || '?').trim().charAt(0).toUpperCase() || '?';
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">
            <rect width="96" height="96" rx="48" fill="#ff1e38"/>
            <text x="48" y="62" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="42" font-weight="700">${escapeHtml(letter)}</text>
        </svg>`;
        return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
    }

    function setAdminPass(pass) {
        adminPass = pass || null;
        if (!adminPass) {
            stopLiveSync();
            inspectedUser = null;
            lastInspectSignature = '';
            const badge = document.getElementById('admin-pending-badge');
            if (badge) {
                badge.textContent = '0';
                badge.classList.add('hidden');
            }
        }
    }

    function updatePendingBadge(users) {
        const badge = document.getElementById('admin-pending-badge');
        if (!badge) return;
        const pendingCount = (users || []).filter((u) => u.status === 'wartend').length;
        badge.textContent = String(pendingCount);
        badge.classList.toggle('hidden', pendingCount === 0);
    }

    function renderUsersList(users) {
        const listEl = document.getElementById('admin-user-list');
        if (!listEl) return;

        if (!users || !users.length) {
            listEl.innerHTML = '<div style="color:var(--text-muted);">Keine registrierten Nutzer vorhanden.</div>';
            return;
        }

        listEl.innerHTML = users
            .map((u) => {
                const status = u.status || 'wartend';
                const safeName = escapeHtml(u.vorname);
                const safeId = escapeHtml(u.id);
                const avatarSrc = getAvatarUrl(u.vorname, u.avatar_data, u.avatar_mime);

                return `
                    <div class="user-row">
                        <div style="display:flex; align-items:center; gap:12px;">
                            <img src="${avatarSrc}" alt="${safeName}" style="width:38px; height:38px; border-radius:50%; object-fit:cover; border:1px solid rgba(255,255,255,0.2); flex-shrink:0;">
                            <div>
                                <b>${safeName}</b>
                                <span style="color:var(--text-muted); font-size:12px;"> · ID: ${safeId}</span>
                                ${u.klasse ? `<span style="color:var(--text-muted); font-size:12px;"> · Klasse: ${escapeHtml(u.klasse)}</span>` : ''}
                            </div>
                        </div>
                        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                            <span class="badge ${escapeHtml(status)}">${escapeHtml(status)}</span>
                            <div class="admin-actions">
                                <button type="button" class="btn-see" onclick="window.PortalAdmin.inspectUser('${safeName.replace(/'/g, '&#39;')}', true)">Ansehen</button>
                                ${status !== 'aktiv' ? `<button type="button" class="btn-ok" onclick="window.PortalAdmin.runAction('${safeId}', 'aktiv')">Akzeptieren</button>` : ''}
                                ${status !== 'abgelehnt' ? `<button type="button" class="btn-no" onclick="window.PortalAdmin.runAction('${safeId}', 'abgelehnt')">Ablehnen</button>` : ''}
                                <button type="button" class="btn-no" onclick="window.PortalAdmin.runAction('${safeId}', 'delete')">Löschen</button>
                            </div>
                        </div>
                    </div>
                `;
            })
            .join('');
    }

    async function loadUsers(forceRender = true) {
        if (!adminPass) return;
        try {
            const res = await fetch('/api/admin/users', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ adminPass })
            });
            if (!res.ok) return;
            const users = await res.json();
            updatePendingBadge(users);

            const adminSec = document.getElementById('sec-admin');
            const isTabVisible = adminSec && adminSec.classList.contains('active');
            if (forceRender || isTabVisible) {
                renderUsersList(users);
            }

            if (inspectedUser && isTabVisible) {
                await inspectUser(inspectedUser, false);
            }
        } catch (_) {}
    }

    async function runAction(id, action) {
        if (!adminPass) return;
        await fetch('/api/admin/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ adminPass, id, action })
        });
        await loadUsers(true);
    }

    async function inspectUser(username, showLoading = true) {
        if (!adminPass) return;
        inspectedUser = username;
        const panel = document.getElementById('admin-inspect-panel');
        if (!panel) return;

        panel.classList.remove('hidden');
        if (showLoading && !lastInspectSignature) {
            panel.innerHTML = '<div style="color:var(--text-muted);">Lade Daten...</div>';
        }

        try {
            const res = await fetch(`/api/admin/inspect/${encodeURIComponent(username)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ adminPass })
            });
            const data = await res.json();
            const p = data.profile || {};
            const avatarSrc = getAvatarUrl(p.vorname || username, p.avatar_data, p.avatar_mime);

            const sig = JSON.stringify({
                p: [p.vorname, p.geburtsdatum, p.klasse, p.status, Boolean(p.avatar_data)],
                acts: (data.activities || []).map((a) => a.id),
                msgs: (data.messages || []).map((m) => m.id)
            });
            if (!showLoading && sig === lastInspectSignature) return;
            lastInspectSignature = sig;

            panel.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
                    <h3>Details: ${escapeHtml(data.username || username)}</h3>
                    <button type="button" class="logout-btn" onclick="window.PortalAdmin.closeInspect()">Schließen</button>
                </div>
                <div class="cv-card">
                    <div class="cv-header">
                        <img src="${avatarSrc}" alt="${escapeHtml(p.vorname || username)}" style="width:48px; height:48px; border-radius:12px; object-fit:cover; border:1px solid rgba(255,255,255,0.2); flex-shrink:0;">
                        <div>
                            <div class="cv-name">${escapeHtml(p.vorname || username)}</div>
                            <div class="cv-sub">ID: ${escapeHtml(p.id || '–')} · Status: ${escapeHtml(p.status || 'aktiv')}</div>
                        </div>
                    </div>
                    <div class="cv-fields">
                        <div class="cv-field"><span>Geburtsdatum</span><b>${escapeHtml(p.geburtsdatum || '–')}</b></div>
                        <div class="cv-field"><span>Klasse</span><b>${escapeHtml(p.klasse || '–')}</b></div>
                    </div>
                </div>
                <div class="inspect-grid">
                    <div class="inspect-card">
                        <b style="display:block; margin-bottom:8px;">Aktivitäten</b>
                        ${
                            (data.activities || []).length
                                ? data.activities
                                      .map(
                                          (a) => `<div class="inspect-item"><div>${escapeHtml(a.detail)}</div><div class="inspect-time">${escapeHtml(a.action_type)} · ${escapeHtml(String(a.created_at || '').slice(0, 19))}</div></div>`
                                      )
                                      .join('')
                                : '<div style="font-size:12px; color:var(--text-muted);">Keine Aktivitäten</div>'
                        }
                    </div>
                    <div class="inspect-card">
                        <b style="display:block; margin-bottom:8px;">Letzte KI-Nachrichten</b>
                        ${
                            (data.messages || []).length
                                ? data.messages
                                      .map(
                                          (m) => `<div class="inspect-item"><div><b>${escapeHtml(m.role)}:</b> ${escapeHtml(m.content)}</div><div class="inspect-time">${escapeHtml(m.session_title || '')}</div></div>`
                                      )
                                      .join('')
                                : '<div style="font-size:12px; color:var(--text-muted);">Keine Nachrichten</div>'
                        }
                    </div>
                </div>
            `;
        } catch (_) {}
    }

    function closeInspect() {
        inspectedUser = null;
        lastInspectSignature = '';
        const panel = document.getElementById('admin-inspect-panel');
        if (panel) {
            panel.classList.add('hidden');
            panel.innerHTML = '';
        }
    }

    function startLiveSync() {
        stopLiveSync();
        loadUsers(false);
        liveTimer = setInterval(() => {
            if (!adminPass) return;
            loadUsers(false);
        }, 3000);
    }

    function stopLiveSync() {
        if (liveTimer) {
            clearInterval(liveTimer);
            liveTimer = null;
        }
    }

    window.PortalAdmin = {
        setAdminPass,
        loadUsers,
        runAction,
        inspectUser,
        closeInspect,
        startLiveSync,
        stopLiveSync
    };
})();