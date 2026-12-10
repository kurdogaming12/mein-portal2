(function () {
    const state = {
        currentUser: null,
        sessions: [],
        activeSessionId: null,
        selectedImageBase64: null,
        selectedImageMime: null,
        mounted: false,
        abortController: null,
        isGenerating: false,
        editingMessageId: null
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

    function sanitizeUrl(url) {
        const clean = String(url || '').trim();
        if (!clean) return null;
        try {
            const parsed = new URL(clean, window.location.origin);
            if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                return parsed.href;
            }
        } catch (_) {}
        return null;
    }

    // Wandelt Markdown-Formatierungen in sauberes HTML um (Fett, Kursiv, Links, Inline-Code, Klammern)
    function formatInlineGeminiText(rawLine) {
        const tokens = [];
        const stash = (html) => {
            const key = `@@GEMTOK${tokens.length}@@`;
            tokens.push(html);
            return key;
        };

        let work = String(rawLine || '');

        // 1. Inline-Code `...` zuerst schützen
        work = work.replace(/`([^`\n]+)`/g, (_, code) =>
            stash(`<code class="gem-inline-code">${escapeHtml(code)}</code>`)
        );

        // 2. Markdown-Links [Text](https://...)
        work = work.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
            const safeUrl = sanitizeUrl(url);
            if (!safeUrl) return escapeHtml(label);
            return stash(
                `<a class="gem-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`
            );
        });

        // 3. Rest escapen, danach Sterne & freie URLs formatieren
        work = escapeHtml(work);

        // Freie http(s):// Links klickbar machen
        work = work.replace(/(https?:\/\/[^\s<]+)/g, (match) => {
            const safeUrl = sanitizeUrl(match);
            if (!safeUrl) return match;
            return `<a class="gem-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(match)}</a>`;
        });

        // Fett **...**
        work = work.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');

        // Kursiv *...*
        work = work.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');

        // Gespeicherte Tokens wieder einsetzen
        work = work.replace(/@@GEMTOK(\d+)@@/g, (_, idx) => tokens[Number(idx)] || '');

        return work;
    }

    function renderTableIfPresent(lines, startIndex) {
        if (startIndex + 1 >= lines.length) return null;
        const headerLine = lines[startIndex].trim();
        const sepLine = lines[startIndex + 1].trim();
        if (!headerLine.includes('|') || !/^\|?[\s:-]+\|[\s|:-]*$/.test(sepLine)) {
            return null;
        }

        const parseRow = (row) =>
            row
                .replace(/^\||\|$/g, '')
                .split('|')
                .map((c) => formatInlineGeminiText(c.trim()));

        const headers = parseRow(headerLine);
        const rows = [];
        let i = startIndex + 2;
        while (i < lines.length && lines[i].trim().includes('|')) {
            rows.push(parseRow(lines[i].trim()));
            i++;
        }

        const thead = `<thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>`;
        const tbody = `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody>`;
        return {
            html: `<div class="gem-table-wrap"><table class="gem-table">${thead}${tbody}</table></div>`,
            nextIndex: i
        };
    }

    function formatGeminiMessage(rawText) {
        const text = String(rawText || '').replace(/\r\n/g, '\n');
        const codeBlocks = [];

        const withPlaceholders = text.replace(/```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
            const idx = codeBlocks.length;
            codeBlocks.push({
                lang: String(lang || '').trim(),
                code: String(code || '').replace(/\n$/, '')
            });
            return `\n@@GEM_CODE_BLOCK_${idx}@@\n`;
        });

        const lines = withPlaceholders.split('\n');
        const htmlParts = [];
        let listType = null; // 'ul' | 'ol' | null
        let emptyStreak = 0;

        function closeList() {
            if (listType === 'ul') htmlParts.push('</ul>');
            if (listType === 'ol') htmlParts.push('</ol>');
            listType = null;
        }

        let i = 0;
        while (i < lines.length) {
            const line = lines[i];
            const trimmed = line.trim();

            if (!trimmed) {
                closeList();
                emptyStreak++;
                if (emptyStreak >= 2) {
                    htmlParts.push('<div class="gem-spacer"></div>');
                    emptyStreak = 0;
                }
                i++;
                continue;
            }
            emptyStreak = 0;

            // Codeblock
            const blockMatch = trimmed.match(/^@@GEM_CODE_BLOCK_(\d+)@@$/);
            if (blockMatch) {
                closeList();
                const block = codeBlocks[Number(blockMatch[1])];
                if (block) {
                    const bId = 'gemcode_' + Math.random().toString(36).slice(2, 8);
                    htmlParts.push(`
                        <div class="gem-code-wrap">
                            <div class="gem-code-header">
                                <span>${escapeHtml(block.lang || 'code')}</span>
                                <button type="button" class="gem-copy-btn" onclick="window.PortalKI.copyCode('${bId}')">Kopieren</button>
                            </div>
                            <pre id="${bId}" class="gem-code-block"><code>${escapeHtml(block.code)}</code></pre>
                        </div>
                    `);
                }
                i++;
                continue;
            }

            // Tabelle
            const tableRes = renderTableIfPresent(lines, i);
            if (tableRes) {
                closeList();
                htmlParts.push(tableRes.html);
                i = tableRes.nextIndex;
                continue;
            }

            // Überschriften (#, ##, ###)
            const headingMatch = line.match(/^\s*(#{1,3})\s+(.*)$/);
            if (headingMatch) {
                closeList();
                const level = headingMatch[1].length;
                const tag = level === 1 ? 'h4' : level === 2 ? 'h5' : 'h6';
                htmlParts.push(`<${tag} class="gem-h gem-h${level}">${formatInlineGeminiText(headingMatch[2].trim())}</${tag}>`);
                i++;
                continue;
            }

            // Zitat (>)
            const quoteMatch = line.match(/^\s*>\s?(.*)$/);
            if (quoteMatch) {
                closeList();
                htmlParts.push(`<blockquote class="gem-quote">${formatInlineGeminiText(quoteMatch[1])}</blockquote>`);
                i++;
                continue;
            }

            // Ungeordnete Liste (- oder *)
            const ulMatch = line.match(/^\s*[-*]\s+(.*)$/);
            if (ulMatch) {
                if (listType !== 'ul') {
                    closeList();
                    htmlParts.push('<ul class="gem-list">');
                    listType = 'ul';
                }
                htmlParts.push(`<li>${formatInlineGeminiText(ulMatch[1])}</li>`);
                i++;
                continue;
            }

            // Nummerierte Liste (1. 2. ...)
            const olMatch = line.match(/^\s*\d+[.)]\s+(.*)$/);
            if (olMatch) {
                if (listType !== 'ol') {
                    closeList();
                    htmlParts.push('<ol class="gem-olist">');
                    listType = 'ol';
                }
                htmlParts.push(`<li>${formatInlineGeminiText(olMatch[1])}</li>`);
                i++;
                continue;
            }

            closeList();
            htmlParts.push(`<p class="gem-p">${formatInlineGeminiText(line)}</p>`);
            i++;
        }

        closeList();
        return htmlParts.join('');
    }

    function renderSourcesHtml(sources) {
        if (!Array.isArray(sources) || !sources.length) return '';
        const chips = sources
            .map((s) => {
                const safeUrl = sanitizeUrl(s?.url);
                const title = escapeHtml(s?.title || s?.url || 'Quelle');
                if (!safeUrl) return '';
                return `<a class="gem-source-chip" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">🔗 ${title}</a>`;
            })
            .filter(Boolean)
            .join('');
        if (!chips) return '';
        return `
            <div class="gem-sources">
                <div class="gem-sources-title">Quellen</div>
                <div class="gem-sources-list">${chips}</div>
            </div>
        `;
    }

    function copyCode(elementId) {
        const el = document.getElementById(elementId);
        if (!el) return;
        navigator.clipboard?.writeText(el.innerText || '').catch(() => {});
    }

    function setGeneratingState(generating) {
        state.isGenerating = Boolean(generating);
        const sendBtn = document.getElementById('ki-send-btn');
        const stopBtn = document.getElementById('ki-stop-btn');
        if (sendBtn) sendBtn.classList.toggle('hidden', state.isGenerating);
        if (stopBtn) stopBtn.classList.toggle('hidden', !state.isGenerating);
    }

    function stopGeneration() {
        if (state.abortController) {
            state.abortController.abort();
            state.abortController = null;
        }
        setGeneratingState(false);
    }

    function autoResizeInput() {
        const ta = document.getElementById('ki-input');
        if (!ta) return;
        ta.style.height = 'auto';
        ta.style.height = Math.min(ta.scrollHeight, 180) + 'px';
    }

    function handleComposerKeydown(event) {
        // Normales Enter fügt neue Zeile ein; Strg+Enter oder Cmd+Enter sendet ab
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            sendPrompt();
        }
    }

    async function mount(targetId = 'sec-ki') {
        const container = document.getElementById(targetId);
        if (!container) return;
        if (!state.mounted) {
            try {
                const res = await fetch('/ki/ki.html');
                if (res.ok) {
                    container.innerHTML = await res.text();
                }
            } catch (_) {}
            state.mounted = true;
        }
    }

    function updateTopicHeader() {
        const active = state.sessions.find((s) => s.id === state.activeSessionId);
        const label = document.getElementById('ki-active-topic');
        if (label) {
            label.textContent = active ? active.title : 'Neuer Chat';
        }
    }

    function renderChannels() {
        const list = document.getElementById('ki-channel-list');
        if (!list) return;

        if (!state.sessions.length) {
            list.innerHTML = '<div style="font-size:12px; color:#9ca3af; padding:6px;">Noch keine Kanäle</div>';
            updateTopicHeader();
            return;
        }

        list.innerHTML = state.sessions
            .map((s) => {
                const isAct = s.id === state.activeSessionId;
                return `
                    <div class="gem-channel-item ${isAct ? 'active' : ''}" onclick="window.PortalKI.selectChannel('${escapeHtml(s.id)}')">
                        <span class="gem-channel-title">${escapeHtml(s.title)}</span>
                        <span class="gem-channel-actions" onclick="event.stopPropagation()">
                            <button type="button" class="gem-mini-icon" title="Umbenennen" onclick="window.PortalKI.renameChannel('${escapeHtml(s.id)}')">✎</button>
                            <button type="button" class="gem-mini-icon" title="Löschen" onclick="window.PortalKI.deleteChannel('${escapeHtml(s.id)}')">✕</button>
                        </span>
                    </div>
                `;
            })
            .join('');

        updateTopicHeader();
    }

    async function loadChannels() {
        if (!state.currentUser) return;
        const res = await fetch(`/api/chats/${encodeURIComponent(state.currentUser)}`);
        const data = await res.json();
        state.sessions = data.sessions || [];
        if (!state.activeSessionId && state.sessions.length) {
            state.activeSessionId = state.sessions[0].id;
        }
        renderChannels();
    }

    async function createChannel() {
        if (!state.currentUser) return;
        const res = await fetch('/api/chats', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: state.currentUser,
                title: 'Neuer Chat'
            })
        });
        const data = await res.json();
        if (data.session) {
            state.activeSessionId = data.session.id;
            await loadChannels();
            await loadMessages(data.session.id);
        }
    }

    async function selectChannel(id) {
        stopGeneration();
        state.editingMessageId = null;
        state.activeSessionId = id;
        renderChannels();
        await loadMessages(id);
    }

    async function renameChannel(id) {
        const current = state.sessions.find((s) => s.id === id);
        const nextTitle = prompt('Neuer Kanalname:', current?.title || '');
        if (!nextTitle || !nextTitle.trim()) return;

        await fetch(`/api/chats/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: nextTitle.trim() })
        });
        await loadChannels();
    }

    async function deleteChannel(id) {
        await fetch(`/api/chats/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (state.activeSessionId === id) {
            state.activeSessionId = null;
        }
        await loadChannels();
        if (state.activeSessionId) {
            await loadMessages(state.activeSessionId);
        } else {
            renderEmptyStream();
        }
    }

    function renderEmptyStream() {
        const inner = document.getElementById('ki-stream-inner');
        if (!inner) return;
        inner.innerHTML = `
            <div class="gem-welcome">
                <h2>Wie kann ich dir helfen?</h2>
                <p>Schreibe ein Thema – der Kanalname passt sich automatisch dem Inhalt an.</p>
            </div>
        `;
    }

    function startEditMessage(msgId) {
        state.editingMessageId = msgId;
        loadMessages(state.activeSessionId);
    }

    function cancelEditMessage() {
        state.editingMessageId = null;
        loadMessages(state.activeSessionId);
    }

    async function saveEditedMessage(msgId, regenerate = true) {
        const ta = document.getElementById(`gem-edit-ta-${msgId}`);
        if (!ta || !state.activeSessionId) return;
        const nextContent = ta.value;
        if (!nextContent.trim()) return;

        state.editingMessageId = null;

        await fetch(`/api/chats/${encodeURIComponent(state.activeSessionId)}/messages/${encodeURIComponent(msgId)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                content: nextContent,
                regenerate: Boolean(regenerate),
                username: state.currentUser
            })
        });

        await loadMessages(state.activeSessionId);
    }

    async function loadMessages(sessionId) {
        const inner = document.getElementById('ki-stream-inner');
        if (!inner) return;

        if (!sessionId) {
            renderEmptyStream();
            return;
        }

        const res = await fetch(`/api/chats/${encodeURIComponent(sessionId)}/messages`);
        const data = await res.json();
        const msgs = data.messages || [];

        if (!msgs.length) {
            renderEmptyStream();
            return;
        }

        inner.innerHTML = msgs
            .map((m) => {
                if (m.role === 'user') {
                    if (state.editingMessageId === m.id) {
                        return `
                            <div class="gem-turn-user-wrap">
                                <div class="gem-edit-box">
                                    <textarea id="gem-edit-ta-${escapeHtml(m.id)}" class="gem-edit-textarea">${escapeHtml(m.content)}</textarea>
                                    <div class="gem-edit-actions">
                                        <button type="button" class="gem-copy-btn" onclick="window.PortalKI.cancelEditMessage()">Abbrechen</button>
                                        <button type="button" class="gem-edit-btn" onclick="window.PortalKI.saveEditedMessage('${escapeHtml(m.id)}', true)">Speichern &amp; neu antworten</button>
                                    </div>
                                </div>
                            </div>
                        `;
                    }
                    return `
                        <div class="gem-turn-user-wrap">
                            <div class="gem-turn-user">
                                <div>${escapeHtml(m.content)}</div>
                                ${
                                    m.image_data
                                        ? `<img src="data:${m.image_mime || 'image/jpeg'};base64,${m.image_data}" class="chat-img-preview" alt="Bild">`
                                        : ''
                                }
                            </div>
                            <div class="gem-user-meta">
                                ${m.edited ? '<span>(bearbeitet)</span>' : ''}
                                <button type="button" class="gem-edit-btn" onclick="window.PortalKI.startEditMessage('${escapeHtml(m.id)}')">Bearbeiten</button>
                            </div>
                        </div>
                    `;
                }
                return `
                    <div class="gem-turn-ai">
                        <div class="gem-spark">✦</div>
                        <div class="gem-ai-body">
                            ${formatGeminiMessage(m.content)}
                            ${renderSourcesHtml(m.sources)}
                        </div>
                    </div>
                `;
            })
            .join('');

        const box = document.getElementById('ki-chat-box');
        if (box) box.scrollTop = box.scrollHeight;
    }

    function handleImageSelect(event) {
        const file = event.target.files?.[0];
        if (!file) return;
        state.selectedImageMime = file.type || 'image/jpeg';
        const reader = new FileReader();
        reader.onload = () => {
            const resStr = String(reader.result || '');
            state.selectedImageBase64 = resStr.split(',')[1] || null;
            const badge = document.getElementById('ki-img-preview-badge');
            if (badge) {
                badge.textContent = `Bild angehängt: ${file.name} (Klicken zum Entfernen)`;
                badge.classList.remove('hidden');
                badge.onclick = clearImage;
            }
        };
        reader.readAsDataURL(file);
    }

    function clearImage() {
        state.selectedImageBase64 = null;
        state.selectedImageMime = null;
        const input = document.getElementById('ki-img-input');
        if (input) input.value = '';
        const badge = document.getElementById('ki-img-preview-badge');
        if (badge) {
            badge.textContent = '';
            badge.classList.add('hidden');
        }
    }

    async function sendPrompt() {
        if (state.isGenerating) return;
        const input = document.getElementById('ki-input');
        if (!input || !state.currentUser) return;
        const text = input.value;
        if (!text.trim() && !state.selectedImageBase64) return;

        if (!state.activeSessionId) {
            await createChannel();
        }

        const sessionId = state.activeSessionId;
        const currentSession = state.sessions.find((s) => s.id === sessionId);
        const needsAutoTitle = !currentSession || currentSession.title === 'Neuer Chat';

        const imgData = state.selectedImageBase64;
        const imgMime = state.selectedImageMime;
        input.value = '';
        autoResizeInput();
        clearImage();

        const inner = document.getElementById('ki-stream-inner');
        if (inner) {
            if (inner.querySelector('.gem-welcome')) inner.innerHTML = '';
            inner.innerHTML += `
                <div class="gem-turn-user-wrap">
                    <div class="gem-turn-user">
                        <div>${escapeHtml(text || 'Schau dir dieses Bild an:')}</div>
                        ${imgData ? `<img src="data:${imgMime || 'image/jpeg'};base64,${imgData}" class="chat-img-preview" alt="Bild">` : ''}
                    </div>
                </div>
                <div id="ki-pending-ai" class="gem-turn-ai">
                    <div class="gem-spark">✦</div>
                    <div class="gem-ai-body" style="color:#9ca3af;">Denkt nach...</div>
                </div>
            `;
            const box = document.getElementById('ki-chat-box');
            if (box) box.scrollTop = box.scrollHeight;
        }

        const controller = new AbortController();
        state.abortController = controller;
        setGeneratingState(true);

        try {
            const res = await fetch('/api/ki', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal,
                body: JSON.stringify({
                    nachricht: text,
                    imageBase64: imgData,
                    imageMimeType: imgMime,
                    sessionId,
                    username: state.currentUser
                })
            });
            const data = await res.json();

            const pending = document.getElementById('ki-pending-ai');
            if (pending) {
                pending.outerHTML = `
                    <div class="gem-turn-ai">
                        <div class="gem-spark">✦</div>
                        <div class="gem-ai-body">
                            ${formatGeminiMessage(data.antwort || '')}
                            ${renderSourcesHtml(data.sources)}
                        </div>
                    </div>
                `;
            }

            if (needsAutoTitle && sessionId) {
                await fetch(`/api/chats/${encodeURIComponent(sessionId)}/auto-title`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ promptText: text.trim() || data.antwort || 'Thema' })
                });
                await loadChannels();
            }
        } catch (err) {
            const pending = document.getElementById('ki-pending-ai');
            if (pending) {
                const msg = err?.name === 'AbortError'
                    ? 'Antwort gestoppt.'
                    : 'Fehler beim Abrufen der Antwort.';
                pending.outerHTML = `
                    <div class="gem-turn-ai">
                        <div class="gem-spark">✦</div>
                        <div class="gem-ai-body" style="color:#9ca3af;">${escapeHtml(msg)}</div>
                    </div>
                `;
            }
        } finally {
            state.abortController = null;
            setGeneratingState(false);
            if (sessionId) {
                await loadMessages(sessionId);
            }
        }
    }

    async function init(username) {
        await mount('sec-ki');
        state.currentUser = username;
        state.activeSessionId = null;
        state.editingMessageId = null;
        await loadChannels();
        if (state.activeSessionId) {
            await loadMessages(state.activeSessionId);
        } else {
            renderEmptyStream();
        }
    }

    function reset() {
        stopGeneration();
        state.currentUser = null;
        state.sessions = [];
        state.activeSessionId = null;
        state.editingMessageId = null;
        clearImage();
        renderEmptyStream();
    }

    window.addEventListener('DOMContentLoaded', () => {
        mount('sec-ki');
    });

    window.PortalKI = {
        mount,
        init,
        createChannel,
        selectChannel,
        renameChannel,
        deleteChannel,
        handleImageSelect,
        sendPrompt,
        stopGeneration,
        autoResizeInput,
        handleComposerKeydown,
        startEditMessage,
        cancelEditMessage,
        saveEditedMessage,
        copyCode,
        reset
    };
})();