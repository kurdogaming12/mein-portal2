(function () {
    const state = {
        currentUser: null,
        isAdmin: false,
        canHandleSupport: false,
        friends: [],
        groups: [],
        supportThreads: [],
        incoming: [],
        outgoing: [],
        blocked: [],
        activeTarget: 'Support',
        activeIsGroup: false,
        activeIsSupportCustomer: false,
        profileSheetOpen: false,
        selectedImageBase64: null,
        selectedImageMime: null,
        lastMessageSignature: '',
        seenCounts: {},
        unreadCounts: {},
        pollTimer: null,
        mounted: false
    };

    function escapeHtml(str) {
        return String(str || '').replace(/[&<>"']/g, (m) => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        }[m]));
    }

    function formatTime(isoOrDate) {
        if (!isoOrDate) return '';
        const d = new Date(isoOrDate);
        if (Number.isNaN(d.getTime())) return '';
        return d.toLocaleTimeString('de-DE', {
            hour: '2-digit',
            minute: '2-digit'
        });
    }

    function makeAvatarSrc(name, avData, avMime) {
        if (avData) {
            return `data:${avMime || 'image/jpeg'};base64,${avData}`;
        }
        const letter = String(name || '?').trim().charAt(0).toUpperCase() || '?';
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80">
            <defs>
                <linearGradient id="fcav" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="#ff1e38"/>
                    <stop offset="100%" stop-color="#7f0012"/>
                </linearGradient>
            </defs>
            <rect width="80" height="80" rx="40" fill="url(#fcav)"/>
            <text x="40" y="52" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="34" font-weight="700">${escapeHtml(letter)}</text>
        </svg>`;
        return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
    }

    function ensureTabBadge() {
        const tabBtn = document.getElementById('tab-freunde');
        if (!tabBtn) return null;
        let badge = document.getElementById('freunde-notif-badge');
        if (!badge) {
            badge = document.createElement('span');
            badge.id = 'freunde-notif-badge';
            badge.className = 'notif-badge hidden';
            badge.textContent = '0';
            tabBtn.appendChild(badge);
        }
        return badge;
    }

    function updateTabBadge() {
        const badge = ensureTabBadge();
        if (!badge) return;
        const unreadMsgs = Object.values(state.unreadCounts || {}).reduce((acc, n) => acc + (Number(n) || 0), 0);
        const incomingReqs = (state.incoming || []).length;
        const total = unreadMsgs + incomingReqs;
        if (total > 0) {
            badge.textContent = total > 99 ? '99+' : String(total);
            badge.classList.remove('hidden');
        } else {
            badge.textContent = '0';
            badge.classList.add('hidden');
        }
    }

    function isFreundeTabOpen() {
        return Boolean(document.getElementById('sec-freunde')?.classList.contains('active'));
    }

    function getFriendObj(username) {
        return state.friends.find((x) => x.username.toLowerCase() === String(username || '').toLowerCase()) || null;
    }

    function getGroupObj(groupId) {
        return state.groups.find((g) => String(g.id) === String(groupId)) || null;
    }

    function getSupportThreadObj(customerName) {
        return state.supportThreads.find((t) => t.username.toLowerCase() === String(customerName || '').toLowerCase()) || null;
    }

    function getPersonalNameForUser(username) {
        if (!username) return '';
        if (String(username).toLowerCase() === String(state.currentUser || '').toLowerCase()) {
            return username;
        }
        const f = getFriendObj(username);
        if (f && f.nickname) return f.nickname;
        const activeGrp = state.activeIsGroup ? getGroupObj(state.activeTarget) : null;
        if (activeGrp && Array.isArray(activeGrp.members)) {
            const m = activeGrp.members.find((x) => x.username.toLowerCase() === String(username).toLowerCase());
            if (m && m.nickname) return m.nickname;
        }
        return username;
    }

    function getFriendAvatar(username) {
        if (state.activeIsSupportCustomer) {
            const st = getSupportThreadObj(username);
            return makeAvatarSrc(st?.username || username, st?.avatar_data, st?.avatar_mime);
        }
        if (String(username).toLowerCase() === 'support') {
            return makeAvatarSrc('Support');
        }
        if (state.activeIsGroup) {
            const grp = getGroupObj(state.activeTarget);
            return makeAvatarSrc(grp?.name || 'Gruppe', grp?.avatar_data, grp?.avatar_mime);
        }
        const f = getFriendObj(username);
        if (f) {
            return makeAvatarSrc(f.nickname || f.username, f.avatar_data, f.avatar_mime);
        }
        return makeAvatarSrc(username);
    }

    function getBlockedList() {
        if (Array.isArray(state.blocked) && state.blocked.length) return state.blocked;
        if (!state.currentUser) return [];
        try {
            const raw = localStorage.getItem(`fc_blocked_${state.currentUser.toLowerCase()}`);
            return raw ? JSON.parse(raw) : [];
        } catch (_) {
            return [];
        }
    }

    function saveBlockedList(list) {
        const clean = [...new Set((list || []).map((x) => String(x || '').trim()).filter(Boolean))];
        state.blocked = clean;
        if (state.currentUser) {
            try {
                localStorage.setItem(`fc_blocked_${state.currentUser.toLowerCase()}`, JSON.stringify(clean));
            } catch (_) {}
        }
    }

    function isBlocked(username) {
        const target = String(username || '').toLowerCase();
        return getBlockedList().some((b) => String(b).toLowerCase() === target);
    }

    async function mount(targetId = 'sec-freunde') {
        const container = document.getElementById(targetId);
        if (!container) return;
        if (!state.mounted) {
            try {
                const res = await fetch('/freunde/freunde.html');
                if (res.ok) {
                    container.innerHTML = await res.text();
                }
            } catch (_) {}

            const styleTag = document.createElement('style');
            styleTag.textContent = `
                .fc-av-sm {
                    width: 30px;
                    height: 30px;
                    border-radius: 50%;
                    object-fit: cover;
                    flex-shrink: 0;
                    border: 1px solid rgba(255,255,255,0.2);
                }
                .fc-row-flex {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 8px;
                    width: 100%;
                }
                .fc-row-left {
                    display: flex;
                    align-items: center;
                    gap: 9px;
                    min-width: 0;
                }
                .fc-plus-badge {
                    font-size: 11px;
                    font-weight: 700;
                    color: var(--cyan, #00f0ff);
                    background: rgba(0, 240, 255, 0.14);
                    border: 1px solid rgba(0, 240, 255, 0.35);
                    padding: 1px 7px;
                    border-radius: 999px;
                    flex-shrink: 0;
                }
                .fc-btn-cancel-req {
                    background: rgba(239, 68, 68, 0.16);
                    color: #fca5a5;
                    border: 1px solid rgba(239, 68, 68, 0.45);
                    border-radius: 7px;
                    padding: 5px 8px;
                    font-size: 11px;
                    font-weight: 700;
                    cursor: pointer;
                    width: 100%;
                }
                .fc-btn-cancel-req:hover {
                    background: rgba(239, 68, 68, 0.28);
                    color: #ffffff;
                }
                .fc-kick-btn {
                    background: rgba(239, 68, 68, 0.18);
                    color: #fca5a5;
                    border: 1px solid rgba(239, 68, 68, 0.4);
                    border-radius: 7px;
                    padding: 3px 7px;
                    font-size: 10px;
                    font-weight: 700;
                    cursor: pointer;
                }
            `;
            document.head.appendChild(styleTag);
            ensureTabBadge();
            state.mounted = true;
        }
    }

    function getDisplayNameForFriend(username) {
        const f = getFriendObj(username);
        if (f && f.nickname) return `${f.nickname} (${f.username})`;
        return username;
    }

    function renderProfileSheet() {
        const sheet = document.getElementById('fc-profile-sheet');
        if (!sheet) return;
        sheet.classList.toggle('hidden', !state.profileSheetOpen);
        if (!state.profileSheetOpen) return;

        const avEl = document.getElementById('fc-sheet-avatar');
        const nameEl = document.getElementById('fc-sheet-name');
        const metaEl = document.getElementById('fc-sheet-meta');
        const extraEl = document.getElementById('fc-sheet-extra');
        const actionsEl = document.getElementById('fc-sheet-actions');

        if (state.activeIsGroup) {
            const grp = getGroupObj(state.activeTarget);
            if (!grp) return;
            const isOwner = String(grp.owner_user || '').toLowerCase() === String(state.currentUser || '').toLowerCase();

            if (avEl) {
                avEl.innerHTML = `<img class="fc-av-sm" style="width:40px;height:40px;" src="${escapeHtml(makeAvatarSrc(grp.name, grp.avatar_data, grp.avatar_mime))}" alt="${escapeHtml(grp.name)}">`;
            }
            if (nameEl) nameEl.textContent = grp.name;
            if (metaEl) metaEl.textContent = `${(grp.members || []).length} Mitglieder · Ersteller: ${grp.owner_user}`;

            if (extraEl) {
                const memberRows = (grp.members || []).map((m) => {
                    const shownName = getPersonalNameForUser(m.username);
                    const hasNick = shownName !== m.username;
                    const kickBtn = isOwner && !m.isOwner
                        ? `<button type="button" class="fc-kick-btn" onclick="window.PortalFreunde.kickGroupMember('${escapeHtml(grp.id)}', '${escapeHtml(m.username)}')">Raus</button>`
                        : '';
                    return `
                        <div class="fc-member-row">
                            <div class="fc-row-left">
                                <img class="fc-av-sm" style="width:24px;height:24px;" src="${escapeHtml(makeAvatarSrc(shownName, m.avatar_data, m.avatar_mime))}" alt="${escapeHtml(m.username)}">
                                <div>
                                    <b>${escapeHtml(shownName)}</b>
                                    ${hasNick ? `<span style="font-size:10px;color:var(--text-muted);"> (${escapeHtml(m.username)})</span>` : ''}
                                    ${m.isOwner ? `<span style="font-size:10px;color:var(--cyan);"> · Ersteller</span>` : ''}
                                </div>
                            </div>
                            ${kickBtn}
                        </div>
                    `;
                }).join('');

                extraEl.innerHTML = `
                    <div class="fc-section-title" style="margin-bottom:6px;">Mitglieder in der Gruppe</div>
                    <div class="fc-list" style="max-height:175px;overflow-y:auto;">${memberRows}</div>
                `;
            }

            if (actionsEl) {
                const buttons = [
                    `<button type="button" class="fc-sheet-btn" onclick="window.PortalFreunde.openAddMembersModal()">+ Freunde rein</button>`
                ];
                if (isOwner) {
                    buttons.push(`<button type="button" class="fc-sheet-btn" onclick="window.PortalFreunde.renameGroup()">Name ändern</button>`);
                    buttons.push(`<button type="button" class="fc-sheet-btn" onclick="document.getElementById('fc-group-avatar-input')?.click()">Bild ändern</button>`);
                    buttons.push(`<button type="button" class="fc-sheet-btn danger" onclick="window.PortalFreunde.deleteGroup()">Gruppe löschen</button>`);
                } else {
                    buttons.push(`<button type="button" class="fc-sheet-btn danger" onclick="window.PortalFreunde.leaveGroup()">Gruppe verlassen</button>`);
                }
                actionsEl.innerHTML = buttons.join('');
            }
            return;
        }

        if (extraEl) extraEl.innerHTML = '';

        if (state.activeIsSupportCustomer) {
            const st = getSupportThreadObj(state.activeTarget);
            if (avEl) {
                avEl.innerHTML = `<img class="fc-av-sm" style="width:40px;height:40px;" src="${escapeHtml(makeAvatarSrc(state.activeTarget, st?.avatar_data, st?.avatar_mime))}" alt="${escapeHtml(state.activeTarget)}">`;
            }
            if (nameEl) nameEl.textContent = state.activeTarget;
            if (metaEl) metaEl.textContent = 'Support-Anfrage';
            if (actionsEl) actionsEl.innerHTML = '';
            return;
        }

        const target = state.activeTarget;
        const f = getFriendObj(target);
        const isSupport = String(target).toLowerCase() === 'support';

        if (avEl) {
            avEl.innerHTML = `<img class="fc-av-sm" style="width:40px;height:40px;" src="${escapeHtml(getFriendAvatar(target))}" alt="${escapeHtml(target)}">`;
        }
        if (nameEl) {
            nameEl.textContent = isSupport ? 'Support' : (f?.nickname || target);
        }
        if (metaEl) {
            if (isSupport) {
                metaEl.textContent = 'Support · Angepinnt';
            } else {
                const parts = [];
                if (f?.nickname) parts.push(`Name: ${f.username}`);
                if (f?.id) parts.push(`ID: #${f.id}`);
                parts.push('Befreundet');
                metaEl.textContent = parts.join(' · ');
            }
        }

        if (actionsEl) {
            const buttons = [];
            if (!isSupport && f) {
                buttons.push(`<button type="button" class="fc-sheet-btn" onclick="window.PortalFreunde.setNickname()">Spitzname</button>`);
            }
            buttons.push(`<button type="button" class="fc-sheet-btn warn" onclick="window.PortalFreunde.deleteChat()">Chat löschen</button>`);
            if (!isSupport) {
                const blockedNow = isBlocked(target);
                buttons.push(
                    `<button type="button" class="fc-sheet-btn danger" onclick="window.PortalFreunde.toggleBlockUser('${escapeHtml(target)}')">${blockedNow ? 'Entblocken' : 'Blockieren'}</button>`
                );
            }
            if (!isSupport && f) {
                buttons.push(`<button type="button" class="fc-sheet-btn danger" onclick="window.PortalFreunde.removeFriend()">Freund löschen</button>`);
            }
            actionsEl.innerHTML = buttons.join('');
        }
    }

    function toggleProfileSheet(forceState) {
        if (typeof forceState === 'boolean') {
            state.profileSheetOpen = forceState;
        } else {
            state.profileSheetOpen = !state.profileSheetOpen;
        }
        renderProfileSheet();
    }

    function renderSidebar() {
        const friendsEl = document.getElementById('fc-friends-list');
        const groupsEl = document.getElementById('fc-groups-list');
        const reqEl = document.getElementById('fc-requests-list');
        const pinEl = document.getElementById('fc-pinned-support');
        const supInboxWrap = document.getElementById('fc-support-inbox-wrap');
        const supThreadsEl = document.getElementById('fc-support-threads');
        const blockedSec = document.getElementById('fc-blocked-section');
        const blockedListEl = document.getElementById('fc-blocked-list');
        const tabOpen = isFreundeTabOpen();

        if (pinEl) {
            const isSupAct = !state.activeIsGroup && !state.activeIsSupportCustomer && String(state.activeTarget).toLowerCase() === 'support';
            pinEl.classList.toggle('active', isSupAct);
            const supPlus = tabOpen && (state.unreadCounts['support'] || 0) > 0
                ? `<span class="fc-plus-badge">+${state.unreadCounts['support']}</span>`
                : '';
            pinEl.innerHTML = `
                <div class="fc-row-flex">
                    <div class="fc-row-left">
                        <img class="fc-av-sm" src="${escapeHtml(makeAvatarSrc('Support'))}" alt="Support">
                        <span>Support</span>
                    </div>
                    ${supPlus}
                </div>
            `;
        }

        if (supInboxWrap && supThreadsEl) {
            const showInbox = Boolean(state.canHandleSupport || state.supportThreads.length > 0);
            supInboxWrap.classList.toggle('hidden', !showInbox);
            if (showInbox) {
                if (!state.supportThreads.length) {
                    supThreadsEl.innerHTML = '<div style="font-size:11px; color:var(--text-muted);">Noch keine Support-Nachrichten</div>';
                } else {
                    supThreadsEl.innerHTML = state.supportThreads.map((t) => {
                        const key = `sup_${String(t.username).toLowerCase()}`;
                        const isAct = state.activeIsSupportCustomer && String(state.activeTarget).toLowerCase() === String(t.username).toLowerCase();
                        const plus = tabOpen && (state.unreadCounts[key] || 0) > 0
                            ? `<span class="fc-plus-badge">+${state.unreadCounts[key]}</span>`
                            : '';
                        return `
                            <div class="fc-friend-item ${isAct ? 'active' : ''}" onclick="window.PortalFreunde.selectTarget('${escapeHtml(t.username)}', false, true)">
                                <div class="fc-row-flex">
                                    <div class="fc-row-left">
                                        <img class="fc-av-sm" src="${escapeHtml(makeAvatarSrc(t.username, t.avatar_data, t.avatar_mime))}" alt="${escapeHtml(t.username)}">
                                        <div>
                                            <div><b>${escapeHtml(t.username)}</b></div>
                                            <span class="fc-nick-sub">${escapeHtml(t.lastMessage || 'Support-Chat')}</span>
                                        </div>
                                    </div>
                                    ${plus}
                                </div>
                            </div>
                        `;
                    }).join('');
                }
            }
        }

        if (groupsEl) {
            if (!state.groups.length) {
                groupsEl.innerHTML = '<div style="font-size:11px; color:var(--text-muted);">Noch keine Gruppen</div>';
            } else {
                groupsEl.innerHTML = state.groups.map((g) => {
                    const key = `grp_${String(g.id).toLowerCase()}`;
                    const isAct = state.activeIsGroup && String(state.activeTarget) === String(g.id);
                    const plus = tabOpen && (state.unreadCounts[key] || 0) > 0
                        ? `<span class="fc-plus-badge">+${state.unreadCounts[key]}</span>`
                        : '';
                    const count = (g.members || []).length;
                    return `
                        <div class="fc-friend-item ${isAct ? 'active' : ''}" onclick="window.PortalFreunde.selectTarget('${escapeHtml(g.id)}', true, false)">
                            <div class="fc-row-flex">
                                <div class="fc-row-left">
                                    <img class="fc-av-sm" src="${escapeHtml(makeAvatarSrc(g.name, g.avatar_data, g.avatar_mime))}" alt="${escapeHtml(g.name)}">
                                    <div>
                                        <div><b>${escapeHtml(g.name)}</b></div>
                                        <span class="fc-nick-sub">${count} ${count === 1 ? 'Mitglied' : 'Mitglieder'}</span>
                                    </div>
                                </div>
                                ${plus}
                            </div>
                        </div>
                    `;
                }).join('');
            }
        }

        if (friendsEl) {
            const blocks = [];

            for (const f of state.friends) {
                if (isBlocked(f.username)) continue;
                const key = f.username.toLowerCase();
                const isAct = !state.activeIsGroup && !state.activeIsSupportCustomer && state.activeTarget.toLowerCase() === key;
                const plus = tabOpen && (state.unreadCounts[key] || 0) > 0
                    ? `<span class="fc-plus-badge">+${state.unreadCounts[key]}</span>`
                    : '';
                blocks.push(`
                    <div class="fc-friend-item ${isAct ? 'active' : ''}" onclick="window.PortalFreunde.selectTarget('${escapeHtml(f.username)}', false, false)">
                        <div class="fc-row-flex">
                            <div class="fc-row-left">
                                <img class="fc-av-sm" src="${escapeHtml(makeAvatarSrc(f.nickname || f.username, f.avatar_data, f.avatar_mime))}" alt="${escapeHtml(f.username)}">
                                <div>
                                    <div><b>${escapeHtml(f.nickname || f.username)}</b> <span style="font-size:10px; color:var(--text-muted);">#${escapeHtml(f.id)}</span></div>
                                    ${f.nickname ? `<span class="fc-nick-sub">${escapeHtml(f.username)}</span>` : ''}
                                </div>
                            </div>
                            ${plus}
                        </div>
                    </div>
                `);
            }

            friendsEl.innerHTML = blocks.length
                ? blocks.join('')
                : '<div style="font-size:11px; color:var(--text-muted);">Noch keine Freunde</div>';
        }

        if (reqEl) {
            const cards = [];
            for (const inc of state.incoming) {
                if (isBlocked(inc.username)) continue;
                cards.push(`
                    <div class="fc-req-card">
                        <div class="fc-row-left">
                            <img class="fc-av-sm" src="${escapeHtml(makeAvatarSrc(inc.username, inc.avatar_data, inc.avatar_mime))}" alt="${escapeHtml(inc.username)}">
                            <div><b>${escapeHtml(inc.username)}</b> <span style="color:var(--text-muted)">(#${escapeHtml(inc.id)})</span></div>
                        </div>
                        <div style="font-size:10px; color:var(--cyan);">Eingehende Freundesanfrage</div>
                        <div class="fc-req-btns">
                            <button style="background:#10b981; color:#052e16;" onclick="window.PortalFreunde.respondRequest('${escapeHtml(inc.requestId)}', 'accepted')">Annehmen</button>
                            <button style="background:#ef4444; color:#fff;" onclick="window.PortalFreunde.respondRequest('${escapeHtml(inc.requestId)}', 'rejected')">Ablehnen</button>
                        </div>
                    </div>
                `);
            }
            for (const out of state.outgoing) {
                cards.push(`
                    <div class="fc-req-card">
                        <div class="fc-row-left">
                            <img class="fc-av-sm" src="${escapeHtml(makeAvatarSrc(out.username, out.avatar_data, out.avatar_mime))}" alt="${escapeHtml(out.username)}">
                            <div><b>${escapeHtml(out.username)}</b> <span style="color:var(--text-muted)">(#${escapeHtml(out.id)})</span></div>
                        </div>
                        <div style="font-size:10px; color:#fbbf24;">Anfrage gesendet · Wartet auf Annahme</div>
                        <button type="button" class="fc-btn-cancel-req" onclick="window.PortalFreunde.cancelOutgoingRequest('${escapeHtml(out.requestId)}', '${escapeHtml(out.username)}')">Anfrage zurückziehen</button>
                    </div>
                `);
            }
            reqEl.innerHTML = cards.length
                ? cards.join('')
                : '<div style="font-size:11px; color:var(--text-muted);">Keine Anfragen</div>';
        }

        const blockedArr = getBlockedList();
        if (blockedSec && blockedListEl) {
            blockedSec.classList.toggle('hidden', blockedArr.length === 0);
            blockedListEl.innerHTML = blockedArr
                .map(
                    (name) => `
                    <div class="fc-blocked-pill">
                        <span><b>${escapeHtml(name)}</b> (blockiert)</span>
                        <button type="button" class="fc-mini-icon" style="color:#fff;text-decoration:underline;" onclick="window.PortalFreunde.toggleBlockUser('${escapeHtml(name)}')">Entblocken</button>
                    </div>
                `
                )
                .join('');
        }

        const nickBtn = document.getElementById('fc-nick-btn');
        const groupAddBtn = document.getElementById('fc-group-add-btn');
        const groupDelBtn = document.getElementById('fc-group-delete-btn');
        const clearBtn = document.getElementById('fc-clear-chat-btn');
        const labelEl = document.getElementById('fc-active-target-label');
        const subEl = document.getElementById('fc-active-sub');
        const headerAv = document.getElementById('fc-active-avatar');

        if (headerAv) {
            headerAv.innerHTML = `<img class="fc-av-sm" src="${escapeHtml(getFriendAvatar(state.activeTarget))}" alt="${escapeHtml(state.activeTarget)}">`;
        }

        if (state.activeIsGroup) {
            const grp = getGroupObj(state.activeTarget);
            const isOwner = String(grp?.owner_user || '').toLowerCase() === String(state.currentUser || '').toLowerCase();
            nickBtn?.classList.add('hidden');
            groupAddBtn?.classList.remove('hidden');
            groupDelBtn?.classList.toggle('hidden', !isOwner);
            clearBtn?.classList.add('hidden');
            if (labelEl) labelEl.textContent = grp?.name || 'Gruppe';
            const namesText = (grp?.members || []).map((m) => getPersonalNameForUser(m.username)).join(', ');
            if (subEl) subEl.textContent = namesText ? `Mitglieder: ${namesText}` : 'Gruppen-Chat · Info öffnen';
        } else if (state.activeIsSupportCustomer) {
            nickBtn?.classList.add('hidden');
            groupAddBtn?.classList.add('hidden');
            groupDelBtn?.classList.add('hidden');
            clearBtn?.classList.add('hidden');
            if (labelEl) labelEl.textContent = state.activeTarget;
            if (subEl) subEl.textContent = 'Support-Chat · Info öffnen';
        } else if (String(state.activeTarget).toLowerCase() === 'support') {
            nickBtn?.classList.add('hidden');
            groupAddBtn?.classList.add('hidden');
            groupDelBtn?.classList.add('hidden');
            clearBtn?.classList.remove('hidden');
            if (labelEl) labelEl.textContent = 'Support';
            if (subEl) subEl.textContent = 'Angepinnt · Info öffnen';
        } else {
            const isFriend = Boolean(getFriendObj(state.activeTarget));
            nickBtn?.classList.toggle('hidden', !isFriend);
            groupAddBtn?.classList.add('hidden');
            groupDelBtn?.classList.add('hidden');
            clearBtn?.classList.remove('hidden');
            if (labelEl) labelEl.textContent = getDisplayNameForFriend(state.activeTarget);
            const blkText = isBlocked(state.activeTarget) ? ' · Blockiert' : '';
            if (subEl) subEl.textContent = 'Freundes-Chat' + blkText + ' · Info öffnen';
        }

        if (state.profileSheetOpen) {
            renderProfileSheet();
        }
    }

    async function pollUnreadForTarget(targetName, isGroup = false, isSupportCustomer = false) {
        if (!state.currentUser || !targetName) return;
        if (!isGroup && !isSupportCustomer && isBlocked(targetName)) return;

        const key = isGroup
            ? `grp_${String(targetName).toLowerCase()}`
            : isSupportCustomer
                ? `sup_${String(targetName).toLowerCase()}`
                : String(targetName).toLowerCase();

        const url = isGroup
            ? `/api/groups/${encodeURIComponent(targetName)}/messages`
            : isSupportCustomer
                ? `/api/dm/Support/${encodeURIComponent(targetName)}`
                : `/api/dm/${encodeURIComponent(state.currentUser)}/${encodeURIComponent(targetName)}`;

        try {
            const res = await fetch(url);
            const data = await res.json();
            const msgs = data.messages || [];
            const incomingCount = isSupportCustomer
                ? msgs.filter((m) => String(m.sender_user || '').toLowerCase() !== 'support').length
                : msgs.filter((m) => String(m.sender_user || '').toLowerCase() !== state.currentUser.toLowerCase()).length;

            const isCurrentOpen =
                isFreundeTabOpen() &&
                Boolean(state.activeIsGroup) === Boolean(isGroup) &&
                Boolean(state.activeIsSupportCustomer) === Boolean(isSupportCustomer) &&
                String(state.activeTarget).toLowerCase() === String(targetName).toLowerCase();

            if (isCurrentOpen) {
                state.seenCounts[key] = incomingCount;
                state.unreadCounts[key] = 0;
            } else {
                if (typeof state.seenCounts[key] !== 'number') {
                    state.seenCounts[key] = incomingCount;
                }
                const diff = Math.max(0, incomingCount - state.seenCounts[key]);
                state.unreadCounts[key] = diff;
            }
        } catch (_) {}
    }

    async function refreshUnreadCounts() {
        if (!state.currentUser) return;
        await pollUnreadForTarget('Support', false, false);
        for (const f of state.friends) {
            if (!isBlocked(f.username)) {
                await pollUnreadForTarget(f.username, false, false);
            }
        }
        for (const g of state.groups) {
            await pollUnreadForTarget(g.id, true, false);
        }
        for (const st of state.supportThreads) {
            await pollUnreadForTarget(st.username, false, true);
        }
        updateTabBadge();
        renderSidebar();
    }

    async function loadFriendsData() {
        if (!state.currentUser) return;
        try {
            const [resFriends, resGroups, resSupport] = await Promise.all([
                fetch(`/api/friends/${encodeURIComponent(state.currentUser)}`),
                fetch(`/api/groups/${encodeURIComponent(state.currentUser)}`),
                fetch(`/api/support/threads/${encodeURIComponent(state.currentUser)}`)
            ]);
            const data = await resFriends.json();
            const grpData = await resGroups.json();
            const supData = await resSupport.json();

            state.friends = data.friends || [];
            state.incoming = data.incoming || [];
            state.outgoing = data.outgoing || [];
            state.groups = grpData.groups || [];
            state.supportThreads = supData.threads || [];
            if (state.isAdmin || state.supportThreads.length > 0) {
                state.canHandleSupport = true;
            }

            if (state.activeIsGroup && !getGroupObj(state.activeTarget)) {
                state.activeIsGroup = false;
                state.activeIsSupportCustomer = false;
                state.activeTarget = 'Support';
                state.lastMessageSignature = '';
            }

            if (Array.isArray(data.blocked)) {
                saveBlockedList(data.blocked);
            }

            if (isFreundeTabOpen()) {
                const activeKey = state.activeIsGroup
                    ? `grp_${String(state.activeTarget).toLowerCase()}`
                    : state.activeIsSupportCustomer
                        ? `sup_${String(state.activeTarget).toLowerCase()}`
                        : String(state.activeTarget).toLowerCase();
                state.unreadCounts[activeKey] = 0;
            }

            renderSidebar();
            await refreshUnreadCounts();
        } catch (_) {}
    }

    async function selectTarget(target, isGroup = false, isSupportCustomer = false) {
        state.activeTarget = target || 'Support';
        state.activeIsGroup = Boolean(isGroup);
        state.activeIsSupportCustomer = Boolean(isSupportCustomer);
        state.profileSheetOpen = false;
        state.lastMessageSignature = '';
        const key = state.activeIsGroup
            ? `grp_${String(state.activeTarget).toLowerCase()}`
            : state.activeIsSupportCustomer
                ? `sup_${String(state.activeTarget).toLowerCase()}`
                : String(state.activeTarget).toLowerCase();
        state.unreadCounts[key] = 0;
        updateTabBadge();
        renderSidebar();
        await loadMessages(true);
    }

    function openCreateGroupModal() {
        const modal = document.getElementById('fc-create-group-modal');
        const listEl = document.getElementById('fc-create-group-friends');
        const nameInput = document.getElementById('fc-new-group-name');
        if (!modal || !listEl) return;

        if (nameInput) nameInput.value = '';
        if (!state.friends.length) {
            listEl.innerHTML = '<div style="font-size:12px; color:var(--text-muted);">Du musst zuerst Freunde hinzufügen, um sie in eine Gruppe einzufügen.</div>';
        } else {
            listEl.innerHTML = state.friends.map((f) => {
                const label = getDisplayNameForFriend(f.username);
                return `
                    <label class="fc-friend-check-item">
                        <span class="fc-row-left">
                            <img class="fc-av-sm" style="width:24px;height:24px;" src="${escapeHtml(makeAvatarSrc(f.nickname || f.username, f.avatar_data, f.avatar_mime))}" alt="${escapeHtml(f.username)}">
                            <span>${escapeHtml(label)}</span>
                        </span>
                        <input type="checkbox" class="fc-new-group-cb" value="${escapeHtml(f.username)}">
                    </label>
                `;
            }).join('');
        }
        modal.classList.remove('hidden');
    }

    function openAddMembersModal() {
        if (!state.activeIsGroup) return;
        const grp = getGroupObj(state.activeTarget);
        const modal = document.getElementById('fc-add-members-modal');
        const listEl = document.getElementById('fc-add-members-list');
        if (!grp || !modal || !listEl) return;

        const existingSet = new Set((grp.members || []).map((m) => String(m.username).toLowerCase()));
        const availableFriends = state.friends.filter((f) => !existingSet.has(String(f.username).toLowerCase()));

        if (!availableFriends.length) {
            listEl.innerHTML = '<div style="font-size:12px; color:var(--text-muted);">Alle deine Freunde sind bereits in dieser Gruppe.</div>';
        } else {
            listEl.innerHTML = availableFriends.map((f) => `
                <label class="fc-friend-check-item">
                    <span class="fc-row-left">
                        <img class="fc-av-sm" style="width:24px;height:24px;" src="${escapeHtml(makeAvatarSrc(f.nickname || f.username, f.avatar_data, f.avatar_mime))}" alt="${escapeHtml(f.username)}">
                        <span>${escapeHtml(getDisplayNameForFriend(f.username))}</span>
                    </span>
                    <input type="checkbox" class="fc-add-member-cb" value="${escapeHtml(f.username)}">
                </label>
            `).join('');
        }
        modal.classList.remove('hidden');
    }

    function closeModals() {
        document.getElementById('fc-create-group-modal')?.classList.add('hidden');
        document.getElementById('fc-add-members-modal')?.classList.add('hidden');
    }

    async function createGroup() {
        const nameInput = document.getElementById('fc-new-group-name');
        const fb = document.getElementById('fc-add-feedback');
        const groupName = nameInput?.value.trim() || '';
        if (!groupName) {
            if (fb) fb.textContent = 'Bitte einen Gruppennamen eingeben.';
            return;
        }
        const selected = [...document.querySelectorAll('.fc-new-group-cb:checked')].map((el) => el.value);

        const res = await fetch('/api/groups/create', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: state.currentUser,
                name: groupName,
                members: selected
            })
        });
        const data = await res.json();
        if (data.status === 'ok' && data.group) {
            closeModals();
            await loadFriendsData();
            await selectTarget(data.group.id, true, false);
        } else if (fb) {
            fb.textContent = data.message || 'Gruppe konnte nicht erstellt werden.';
        }
    }

    async function submitAddMembers() {
        if (!state.activeIsGroup) return;
        const selected = [...document.querySelectorAll('.fc-add-member-cb:checked')].map((el) => el.value);
        if (!selected.length) {
            closeModals();
            return;
        }

        const res = await fetch(`/api/groups/${encodeURIComponent(state.activeTarget)}/add-members`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: state.currentUser,
                members: selected
            })
        });
        const data = await res.json();
        if (data.status === 'ok') {
            closeModals();
            await loadFriendsData();
            renderProfileSheet();
        }
    }

    async function renameGroup() {
        if (!state.activeIsGroup) return;
        const grp = getGroupObj(state.activeTarget);
        if (!grp) return;
        const nextName = prompt('Neuer Gruppenname:', grp.name);
        if (!nextName || !nextName.trim()) return;

        await fetch(`/api/groups/${encodeURIComponent(grp.id)}/settings`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: state.currentUser,
                name: nextName.trim()
            })
        });
        await loadFriendsData();
        renderProfileSheet();
    }

    function handleGroupAvatarSelect(event) {
        const file = event.target.files?.[0];
        if (!file || !state.activeIsGroup) return;
        const mime = file.type || 'image/jpeg';
        const reader = new FileReader();
        reader.onload = async () => {
            const resStr = String(reader.result || '');
            const base64 = resStr.split(',')[1] || null;
            if (!base64) return;
            await fetch(`/api/groups/${encodeURIComponent(state.activeTarget)}/settings`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    username: state.currentUser,
                    avatarData: base64,
                    avatarMime: mime
                })
            });
            event.target.value = '';
            await loadFriendsData();
            renderProfileSheet();
        };
        reader.readAsDataURL(file);
    }

    async function kickGroupMember(groupId, targetUsername) {
        if (!groupId || !targetUsername) return;
        const ok = confirm(`${targetUsername} aus der Gruppe entfernen?`);
        if (!ok) return;

        await fetch(`/api/groups/${encodeURIComponent(groupId)}/kick`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: state.currentUser,
                targetUsername
            })
        });
        await loadFriendsData();
        renderProfileSheet();
    }

    async function deleteGroup() {
        if (!state.activeIsGroup) return;
        const grp = getGroupObj(state.activeTarget);
        if (!grp) return;
        const ok = confirm(`Möchtest du die Gruppe "${grp.name}" wirklich komplett löschen?`);
        if (!ok) return;

        const res = await fetch(
            `/api/groups/${encodeURIComponent(grp.id)}?username=${encodeURIComponent(state.currentUser)}`,
            { method: 'DELETE' }
        );
        const data = await res.json();
        if (data.status === 'ok') {
            delete state.unreadCounts[`grp_${String(grp.id).toLowerCase()}`];
            delete state.seenCounts[`grp_${String(grp.id).toLowerCase()}`];
            state.activeIsGroup = false;
            state.activeIsSupportCustomer = false;
            state.activeTarget = 'Support';
            state.profileSheetOpen = false;
            state.lastMessageSignature = '';
            updateTabBadge();
            await loadFriendsData();
            await loadMessages(true);
        }
    }

    async function leaveGroup() {
        if (!state.activeIsGroup) return;
        const grp = getGroupObj(state.activeTarget);
        const ok = confirm('Möchtest du diese Gruppe wirklich verlassen?');
        if (!ok) return;

        await fetch(`/api/groups/${encodeURIComponent(state.activeTarget)}/kick`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: grp?.owner_user || state.currentUser,
                targetUsername: state.currentUser
            })
        });
        state.activeIsGroup = false;
        state.activeIsSupportCustomer = false;
        state.activeTarget = 'Support';
        state.profileSheetOpen = false;
        await loadFriendsData();
        await loadMessages(true);
    }

    async function addFriend() {
        const input = document.getElementById('fc-add-id-input');
        const fb = document.getElementById('fc-add-feedback');
        if (!input || !state.currentUser) return;
        const targetId = input.value.trim();
        if (!targetId) return;

        const res = await fetch('/api/friends/request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fromUser: state.currentUser, targetId })
        });
        const data = await res.json();
        if (data.status === 'error') {
            if (fb) fb.textContent = data.message;
            return;
        }
        input.value = '';
        if (fb) fb.textContent = `Anfrage an ${data.targetName} gesendet...`;
        await loadFriendsData();
    }

    async function respondRequest(requestId, decision) {
        await fetch('/api/friends/respond', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ requestId, decision })
        });
        await loadFriendsData();
    }

    async function cancelOutgoingRequest(requestId, targetName = '') {
        try {
            await fetch('/api/friends/cancel', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    requestId,
                    username: state.currentUser,
                    targetUsername: targetName
                })
            });
        } catch (_) {}
        state.outgoing = state.outgoing.filter(
            (r) => String(r.requestId) !== String(requestId) &&
                (!targetName || String(r.username).toLowerCase() !== String(targetName).toLowerCase())
        );
        const fb = document.getElementById('fc-add-feedback');
        if (fb) fb.textContent = 'Anfrage zurückgezogen.';
        updateTabBadge();
        renderSidebar();
        await loadFriendsData();
    }

    async function toggleBlockUser(targetUsername) {
        if (!state.currentUser || !targetUsername) return;
        const cleanTarget = String(targetUsername).trim();
        const currentlyBlocked = isBlocked(cleanTarget);
        const nextAction = currentlyBlocked ? 'unblock' : 'block';

        const nextList = currentlyBlocked
            ? getBlockedList().filter((x) => String(x).toLowerCase() !== cleanTarget.toLowerCase())
            : [...getBlockedList(), cleanTarget];
        saveBlockedList(nextList);

        try {
            await fetch('/api/friends/block', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    username: state.currentUser,
                    targetUsername: cleanTarget,
                    action: nextAction
                })
            });
        } catch (_) {}

        if (!currentlyBlocked && !state.activeIsGroup && !state.activeIsSupportCustomer && state.activeTarget.toLowerCase() === cleanTarget.toLowerCase()) {
            state.activeTarget = 'Support';
            state.profileSheetOpen = false;
            state.lastMessageSignature = '';
            await loadMessages(true);
        }

        renderSidebar();
        await loadFriendsData();
    }

    async function setNickname() {
        if (!state.currentUser || state.activeIsGroup || state.activeIsSupportCustomer || state.activeTarget === 'Support') return;
        const f = getFriendObj(state.activeTarget);
        const currentNick = f ? f.nickname : '';
        const nextNick = prompt(`Spitzname für ${state.activeTarget} (nur für dich sichtbar, leer lassen zum Löschen):`, currentNick);
        if (nextNick === null) return;

        await fetch('/api/friends/nickname', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                ownerUser: state.currentUser,
                friendUser: state.activeTarget,
                nickname: nextNick.trim()
            })
        });
        await loadFriendsData();
        await loadMessages(true);
    }

    async function removeFriend() {
        if (!state.currentUser || state.activeIsGroup || state.activeIsSupportCustomer || state.activeTarget === 'Support') return;
        const f = getFriendObj(state.activeTarget);
        if (!f) return;

        const friendToRemove = f.username;
        const ok = confirm(`Möchtest du ${friendToRemove} wirklich aus deinen Freunden löschen?`);
        if (!ok) return;

        try {
            await fetch('/api/friends/remove', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    username: state.currentUser,
                    friendUsername: friendToRemove
                })
            });
        } catch (_) {}

        delete state.unreadCounts[friendToRemove.toLowerCase()];
        delete state.seenCounts[friendToRemove.toLowerCase()];
        state.friends = state.friends.filter(
            (item) => item.username.toLowerCase() !== friendToRemove.toLowerCase()
        );
        state.activeTarget = 'Support';
        state.profileSheetOpen = false;
        state.lastMessageSignature = '';
        updateTabBadge();
        renderSidebar();
        await loadMessages(true);
        await loadFriendsData();
    }

    async function deleteChat() {
        if (!state.currentUser || !state.activeTarget || state.activeIsGroup || state.activeIsSupportCustomer) return;
        const ok = confirm(`Möchtest du den gesamten Chat mit ${state.activeTarget} löschen?`);
        if (!ok) return;

        await fetch(
            `/api/dm/thread/${encodeURIComponent(state.currentUser)}/${encodeURIComponent(state.activeTarget)}`,
            { method: 'DELETE' }
        );

        const key = state.activeTarget.toLowerCase();
        state.seenCounts[key] = 0;
        state.unreadCounts[key] = 0;
        state.profileSheetOpen = false;
        state.lastMessageSignature = '';
        updateTabBadge();
        await loadMessages(true);
        await loadFriendsData();
    }

    async function loadMessages(forceScroll = false) {
        const box = document.getElementById('fc-chat-messages');
        if (!box || !state.currentUser) return;

        const url = state.activeIsGroup
            ? `/api/groups/${encodeURIComponent(state.activeTarget)}/messages`
            : state.activeIsSupportCustomer
                ? `/api/dm/Support/${encodeURIComponent(state.activeTarget)}`
                : `/api/dm/${encodeURIComponent(state.currentUser)}/${encodeURIComponent(state.activeTarget)}`;

        try {
            const res = await fetch(url);
            const data = await res.json();
            const msgs = data.messages || [];

            const incomingCount = state.activeIsSupportCustomer
                ? msgs.filter((m) => String(m.sender_user || '').toLowerCase() !== 'support').length
                : msgs.filter((m) => String(m.sender_user || '').toLowerCase() !== state.currentUser.toLowerCase()).length;

            const activeKey = state.activeIsGroup
                ? `grp_${String(state.activeTarget).toLowerCase()}`
                : state.activeIsSupportCustomer
                    ? `sup_${String(state.activeTarget).toLowerCase()}`
                    : String(state.activeTarget).toLowerCase();

            if (isFreundeTabOpen()) {
                state.seenCounts[activeKey] = incomingCount;
                state.unreadCounts[activeKey] = 0;
                updateTabBadge();
            }

            const sig = msgs.map((m) => `${m.id}:${m.content}:${m.edited ? 1 : 0}:${m.created_at || ''}`).join('|');
            if (!forceScroll && sig === state.lastMessageSignature) return;
            state.lastMessageSignature = sig;

            if (!msgs.length) {
                box.innerHTML = `<div style="color:var(--text-muted); font-size:13px;">Noch keine Nachrichten in diesem Chat.</div>`;
                return;
            }

            box.innerHTML = msgs
                .map((m) => {
                    const mine = state.activeIsSupportCustomer
                        ? String(m.sender_user).toLowerCase() === 'support'
                        : String(m.sender_user).toLowerCase() === state.currentUser.toLowerCase();
                    const timeStr = formatTime(m.created_at);
                    const senderLabel = !mine && !state.activeIsGroup && !state.activeIsSupportCustomer && String(state.activeTarget).toLowerCase() === 'support'
                        ? 'Support'
                        : getPersonalNameForUser(m.sender_user);
                    return `
                        <div class="fc-msg ${mine ? 'mine' : 'theirs'}">
                            <div class="fc-msg-sender">${escapeHtml(senderLabel)}</div>
                            <div>${escapeHtml(m.content)}</div>
                            ${
                                m.image_data
                                    ? `<img src="data:${m.image_mime || 'image/jpeg'};base64,${m.image_data}" class="chat-img-preview" alt="Bild">`
                                    : ''
                            }
                            <div class="fc-msg-meta">
                                ${timeStr ? `<span class="fc-msg-time">${escapeHtml(timeStr)}</span>` : ''}
                                ${m.edited ? '<span>(bearbeitet)</span>' : ''}
                                ${
                                    mine && !state.activeIsSupportCustomer
                                        ? `<span class="fc-msg-actions">
                                            <button type="button" onclick="window.PortalFreunde.editMessage('${m.id}', '${escapeHtml(m.content).replace(/'/g, '&#39;')}')">Ändern</button>
                                            <button type="button" onclick="window.PortalFreunde.deleteMessage('${m.id}')">Löschen</button>
                                          </span>`
                                        : ''
                                }
                            </div>
                        </div>
                    `;
                })
                .join('');
            box.scrollTop = box.scrollHeight;
        } catch (_) {}
    }

    function handleImageSelect(event) {
        const file = event.target.files?.[0];
        if (!file) return;
        state.selectedImageMime = file.type || 'image/jpeg';
        const reader = new FileReader();
        reader.onload = () => {
            const resStr = String(reader.result || '');
            state.selectedImageBase64 = resStr.split(',')[1] || null;
            const badge = document.getElementById('fc-img-badge');
            if (badge) {
                badge.textContent = `Bild angehängt: ${file.name} (Klicken zum Entfernen)`;
                badge.classList.remove('hidden');
                badge.onclick = clearSelectedImage;
            }
        };
        reader.readAsDataURL(file);
    }

    function clearSelectedImage() {
        state.selectedImageBase64 = null;
        state.selectedImageMime = null;
        const input = document.getElementById('fc-img-input');
        if (input) input.value = '';
        const badge = document.getElementById('fc-img-badge');
        if (badge) {
            badge.textContent = '';
            badge.classList.add('hidden');
        }
    }

    async function sendMessage() {
        const input = document.getElementById('fc-msg-input');
        const fb = document.getElementById('fc-add-feedback');
        if (!input || !state.currentUser) return;
        const text = input.value.trim();
        if (!text && !state.selectedImageBase64) return;

        if (!state.activeIsGroup && !state.activeIsSupportCustomer && isBlocked(state.activeTarget)) {
            if (fb) fb.textContent = `${state.activeTarget} ist blockiert. Entblocke ihn zuerst, um zu schreiben.`;
            return;
        }

        const imgData = state.selectedImageBase64;
        const imgMime = state.selectedImageMime;

        const url = state.activeIsGroup
            ? `/api/groups/${encodeURIComponent(state.activeTarget)}/send`
            : state.activeIsSupportCustomer
                ? '/api/support/reply'
                : '/api/dm/send';

        const payload = state.activeIsGroup
            ? {
                  senderUser: state.currentUser,
                  content: text,
                  imageData: imgData,
                  imageMime: imgMime
              }
            : state.activeIsSupportCustomer
                ? {
                      actorUser: state.currentUser,
                      customerUser: state.activeTarget,
                      content: text,
                      imageData: imgData,
                      imageMime: imgMime
                  }
                : {
                      senderUser: state.currentUser,
                      recipientUser: state.activeTarget,
                      content: text,
                      imageData: imgData,
                      imageMime: imgMime
                  };

        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (data.status === 'ok') {
            input.value = '';
            clearSelectedImage();
            await loadMessages(true);
            await loadFriendsData();
        } else if (data.message && fb) {
            fb.textContent = data.message;
        }
    }

    async function editMessage(id, currentText) {
        const nextText = prompt('Nachricht ändern:', currentText);
        if (!nextText || !nextText.trim()) return;

        const url = state.activeIsGroup
            ? `/api/groups/${encodeURIComponent(state.activeTarget)}/messages/${encodeURIComponent(id)}`
            : `/api/dm/${encodeURIComponent(id)}`;

        await fetch(url, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                senderUser: state.currentUser,
                content: nextText.trim()
            })
        });
        await loadMessages(true);
    }

    async function deleteMessage(id) {
        const url = state.activeIsGroup
            ? `/api/groups/${encodeURIComponent(state.activeTarget)}/messages/${encodeURIComponent(id)}?senderUser=${encodeURIComponent(state.currentUser)}`
            : `/api/dm/${encodeURIComponent(id)}?senderUser=${encodeURIComponent(state.currentUser)}`;

        await fetch(url, { method: 'DELETE' });
        await loadMessages(true);
    }

    function startLiveSync() {
        clearInterval(state.pollTimer);
        state.pollTimer = setInterval(async () => {
            if (!state.currentUser) return;
            await loadFriendsData();
            await loadMessages(false);
        }, 2500);
    }

    function stopLiveSync() {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
    }

    async function init(username, isAdmin = false) {
        await mount('sec-freunde');
        state.currentUser = username;
        state.isAdmin = Boolean(isAdmin);
        state.canHandleSupport = Boolean(isAdmin);
        state.blocked = getBlockedList();
        state.activeTarget = 'Support';
        state.activeIsGroup = false;
        state.activeIsSupportCustomer = false;
        state.profileSheetOpen = false;
        state.lastMessageSignature = '';
        state.seenCounts = {};
        state.unreadCounts = {};
        await loadFriendsData();
        await loadMessages(true);
        startLiveSync();
    }

    function reset() {
        stopLiveSync();
        state.currentUser = null;
        state.isAdmin = false;
        state.canHandleSupport = false;
        state.friends = [];
        state.groups = [];
        state.supportThreads = [];
        state.incoming = [];
        state.outgoing = [];
        state.blocked = [];
        state.activeTarget = 'Support';
        state.activeIsGroup = false;
        state.activeIsSupportCustomer = false;
        state.profileSheetOpen = false;
        state.lastMessageSignature = '';
        state.seenCounts = {};
        state.unreadCounts = {};
        updateTabBadge();
        clearSelectedImage();
    }

    window.addEventListener('DOMContentLoaded', () => {
        mount('sec-freunde');
    });

    window.PortalFreunde = {
        mount,
        init,
        addFriend,
        respondRequest,
        cancelOutgoingRequest,
        toggleBlockUser,
        toggleProfileSheet,
        setNickname,
        removeFriend,
        deleteChat,
        selectTarget,
        openCreateGroupModal,
        openAddMembersModal,
        closeModals,
        createGroup,
        submitAddMembers,
        renameGroup,
        handleGroupAvatarSelect,
        kickGroupMember,
        deleteGroup,
        leaveGroup,
        handleImageSelect,
        sendMessage,
        editMessage,
        deleteMessage,
        loadFriendsData,
        reset
    };
})();