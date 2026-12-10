const currentUser = localStorage.getItem('portalUsername') || 'Gast';
let activeSessionId = null;
let pendingImage = null;

const sessionListEl = document.getElementById('sessionList');
const messagesBoxEl = document.getElementById('messagesBox');
const promptInputEl = document.getElementById('promptInput');
const aiFormEl = document.getElementById('aiForm');
const newChatBtnEl = document.getElementById('newChatBtn');
const attachBtnEl = document.getElementById('attachBtn');
const imageInputEl = document.getElementById('imageInput');
const imagePreviewEl = document.getElementById('imagePreview');

function renderRichContent(targetEl, text) {
  const safeText = String(text || '');
  targetEl.innerHTML = typeof marked !== 'undefined'
    ? marked.parse(safeText)
    : safeText.replace(/\n/g, '<br>');

  if (typeof renderMathInElement === 'function') {
    renderMathInElement(targetEl, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false },
        { left: '\\[', right: '\\]', display: true },
        { left: '\\(', right: '\\)', display: false }
      ],
      throwOnError: false
    });
  }
}

function appendMessage(role, content, sources = [], imageData = null, imageMime = 'image/jpeg') {
  const card = document.createElement('div');
  card.className = `ai-msg ${role === 'ai' ? 'ai' : 'user'}`;

  const body = document.createElement('div');
  renderRichContent(body, content);
  card.appendChild(body);

  if (imageData) {
    const img = document.createElement('img');
    img.src = `data:${imageMime};base64,${imageData}`;
    img.style.maxWidth = '260px';
    img.style.borderRadius = '8px';
    img.style.marginTop = '8px';
    card.appendChild(img);
  }

  if (Array.isArray(sources) && sources.length > 0) {
    const srcBox = document.createElement('div');
    srcBox.className = 'ai-sources';
    srcBox.innerHTML = '<strong>Quellen:</strong> ' + sources
      .map((s) => `<a href="${s.url}" target="_blank" rel="noopener noreferrer">${s.title || s.url}</a>`)
      .join(' · ');
    card.appendChild(srcBox);
  }

  messagesBoxEl.appendChild(card);
  messagesBoxEl.scrollTop = messagesBoxEl.scrollHeight;
  return card;
}

async function loadMessages(sessionId) {
  messagesBoxEl.innerHTML = '';
  if (!sessionId) return;
  const res = await fetch(`/api/chats/${encodeURIComponent(sessionId)}/messages`);
  const data = await res.json();
  for (const m of data.messages || []) {
    appendMessage(m.role, m.content, [], m.image_data || null, m.image_mime || 'image/jpeg');
  }
}

async function loadSessions() {
  const res = await fetch(`/api/chats/${encodeURIComponent(currentUser)}`);
  const data = await res.json();
  const sessions = data.sessions || [];
  sessionListEl.innerHTML = '';

  if (!activeSessionId && sessions.length > 0) {
    activeSessionId = sessions[0].id;
  }

  for (const s of sessions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `session-item ${s.id === activeSessionId ? 'active' : ''}`;
    btn.textContent = s.title || 'Neuer Chat';
    btn.addEventListener('click', async () => {
      activeSessionId = s.id;
      await loadSessions();
      await loadMessages(activeSessionId);
    });
    sessionListEl.appendChild(btn);
  }

  if (activeSessionId) {
    await loadMessages(activeSessionId);
  }
}

newChatBtnEl.addEventListener('click', async () => {
  const res = await fetch('/api/chats', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: currentUser, title: 'Neuer Chat' })
  });
  const data = await res.json();
  if (data.session?.id) {
    activeSessionId = data.session.id;
    await loadSessions();
  }
});

attachBtnEl.addEventListener('click', () => imageInputEl.click());

imageInputEl.addEventListener('change', () => {
  const file = imageInputEl.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const result = String(reader.result || '');
    const base64 = result.split(',')[1] || null;
    pendingImage = { base64, mime: file.type || 'image/jpeg', name: file.name };
    imagePreviewEl.textContent = `Bild ausgewählt: ${file.name}`;
  };
  reader.readAsDataURL(file);
});

promptInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    aiFormEl.requestSubmit();
  }
});

aiFormEl.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = promptInputEl.value.trim();
  if (!text && !pendingImage) return;

  if (!activeSessionId) {
    const created = await fetch('/api/chats', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: currentUser, title: 'Neuer Chat' })
    }).then((r) => r.json());
    activeSessionId = created.session?.id || null;
  }

  const imgToSend = pendingImage;
  appendMessage('user', text || 'Schau dir dieses Bild an:', [], imgToSend?.base64 || null, imgToSend?.mime || 'image/jpeg');
  promptInputEl.value = '';
  pendingImage = null;
  imageInputEl.value = '';
  imagePreviewEl.textContent = '';

  const thinkingCard = appendMessage('ai', 'Gemini denkt nach...');

  try {
    const res = await fetch('/api/ki', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nachricht: text,
        imageBase64: imgToSend?.base64 || null,
        imageMimeType: imgToSend?.mime || 'image/jpeg',
        sessionId: activeSessionId,
        username: currentUser
      })
    });
    const data = await res.json();
    thinkingCard.remove();
    appendMessage('ai', data.antwort || 'Keine Antwort erhalten.', data.sources || []);

    if (activeSessionId && text) {
      fetch(`/api/chats/${encodeURIComponent(activeSessionId)}/auto-title`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ promptText: text })
      }).then(() => loadSessions()).catch(() => {});
    }
  } catch {
    thinkingCard.remove();
    appendMessage('ai', 'Fehler beim Verbinden mit dem Server.');
  }
});

loadSessions();