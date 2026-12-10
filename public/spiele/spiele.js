(() => {
    const GAMES = [
        {
            id: 'subwaysurfers',
            name: 'Subway Surfers',
            image: 'fotos/subway%20surfers.png',
            embedUrl: 'https://codepen.io/N-melessswww/embed/jEqqGmo/?theme-id=modal&default-tab=result'
        }
    ];

    const STORAGE_KEY = 'portal_game_states_v1';

    function loadStates() {
        try {
            return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
        } catch {
            return {};
        }
    }

    function saveStates(states) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(states));
        } catch {}
    }

    function fallbackThumbDataUrl(title) {
        const safe = String(title || 'Game').replace(/[<>&"]/g, '');
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
            <defs>
                <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="#1e1b24"/>
                    <stop offset="100%" stop-color="#0b090e"/>
                </linearGradient>
            </defs>
            <rect width="640" height="360" fill="url(#g)"/>
            <rect x="24" y="24" width="592" height="312" rx="18" fill="none" stroke="#ff1e38" stroke-opacity="0.45" stroke-width="2"/>
            <text x="320" y="188" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="38" font-weight="700">${safe}</text>
        </svg>`;
        return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
    }

    function mount(containerId = 'sec-spiele') {
        const container = document.getElementById(containerId);
        if (!container) return;

        let states = loadStates();
        let selectedGame = null;
        let isPlaying = false;

        function getGameState(id) {
            if (!states[id]) {
                states[id] = { liked: false, disliked: false, favorite: false };
            }
            return states[id];
        }

        container.innerHTML = `
            <style>
                .gm-wrap { display: flex; flex-direction: column; gap: 20px; }
                .gm-grid {
                    display: grid;
                    grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
                    gap: 18px;
                }
                .gm-card {
                    background: rgba(20, 20, 27, 0.88);
                    border: 1px solid rgba(255, 255, 255, 0.09);
                    border-radius: 16px;
                    overflow: hidden;
                    cursor: pointer;
                    transition: transform 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease;
                }
                .gm-card:hover {
                    transform: translateY(-3px);
                    border-color: #ff1e38;
                    box-shadow: 0 12px 28px rgba(255, 30, 56, 0.18);
                }
                .gm-card-img {
                    width: 100%;
                    aspect-ratio: 16 / 10;
                    object-fit: cover;
                    display: block;
                    background: #101016;
                }
                .gm-card-title {
                    padding: 12px 14px;
                    font-size: 16px;
                    font-weight: 700;
                    color: #f4f4f6;
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 8px;
                }
                .gm-fav-star {
                    color: #fbbf24;
                    font-size: 16px;
                }

                .gm-stage-box {
                    background: rgba(16, 16, 22, 0.95);
                    border: 1px solid rgba(255, 255, 255, 0.1);
                    border-radius: 18px;
                    overflow: hidden;
                    display: none;
                    flex-direction: column;
                }
                .gm-stage-box.open {
                    display: flex;
                }
                .gm-stage-box:fullscreen {
                    border-radius: 0;
                    border: none;
                    width: 100vw;
                    height: 100vh;
                }
                .gm-stage-box:fullscreen .gm-viewport {
                    flex: 1;
                    min-height: 0;
                    aspect-ratio: auto;
                }
                .gm-stage-topbar {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    padding: 10px 14px;
                    background: rgba(255, 255, 255, 0.03);
                    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
                }
                .gm-stage-name {
                    font-weight: 700;
                    font-size: 16px;
                }
                .gm-close-btn {
                    background: rgba(255, 255, 255, 0.08);
                    color: #fff;
                    border: 1px solid rgba(255, 255, 255, 0.14);
                    border-radius: 10px;
                    width: 36px;
                    height: 36px;
                    font-size: 18px;
                    cursor: pointer;
                    display: grid;
                    place-items: center;
                }
                .gm-close-btn:hover {
                    border-color: #ff1e38;
                }

                .gm-viewport {
                    position: relative;
                    width: 100%;
                    aspect-ratio: 16 / 9;
                    min-height: 420px;
                    background: #07070a;
                }
                .gm-preview {
                    position: relative;
                    width: 100%;
                    height: 100%;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                }
                .gm-preview img {
                    width: 100%;
                    height: 100%;
                    object-fit: cover;
                    filter: brightness(0.65);
                    display: block;
                }
                .gm-play-btn {
                    position: absolute;
                    width: 82px;
                    height: 82px;
                    border-radius: 50%;
                    border: none;
                    background: linear-gradient(135deg, #ff1e38, #c8001d);
                    color: #fff;
                    font-size: 32px;
                    cursor: pointer;
                    box-shadow: 0 12px 32px rgba(255, 30, 56, 0.55);
                    display: grid;
                    place-items: center;
                    transition: transform 0.16s ease;
                }
                .gm-play-btn:hover {
                    transform: scale(1.08);
                }
                .gm-loading {
                    position: absolute;
                    top: 12px;
                    left: 12px;
                    padding: 6px 12px;
                    border-radius: 8px;
                    background: rgba(0, 0, 0, 0.72);
                    color: #fff;
                    font-size: 12px;
                    display: none;
                    pointer-events: none;
                }
                .gm-loading.show {
                    display: block;
                }
                .gm-frame {
                    width: 100%;
                    height: 100%;
                    border: none;
                    display: none;
                    background: #000;
                }
                .gm-frame.active {
                    display: block;
                }

                .gm-controls-bar {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    padding: 10px 14px;
                    background: rgba(12, 12, 17, 0.96);
                    border-top: 1px solid rgba(255, 255, 255, 0.08);
                    gap: 10px;
                }
                .gm-left-icons, .gm-right-icons {
                    display: flex;
                    align-items: center;
                    gap: 8px;
                }
                .gm-icon-btn {
                    width: 42px;
                    height: 42px;
                    border-radius: 12px;
                    border: 1px solid rgba(255, 255, 255, 0.12);
                    background: rgba(255, 255, 255, 0.05);
                    color: #f4f4f6;
                    font-size: 18px;
                    cursor: pointer;
                    display: grid;
                    place-items: center;
                    transition: all 0.15s ease;
                }
                .gm-icon-btn:hover {
                    border-color: rgba(255, 255, 255, 0.35);
                    background: rgba(255, 255, 255, 0.1);
                }
                .gm-icon-btn.active-like {
                    background: rgba(16, 185, 129, 0.22);
                    border-color: #10b981;
                    color: #34d399;
                }
                .gm-icon-btn.active-dislike {
                    background: rgba(239, 68, 68, 0.22);
                    border-color: #ef4444;
                    color: #f87171;
                }
                .gm-icon-btn.active-fav {
                    background: rgba(245, 158, 11, 0.22);
                    border-color: #fbbf24;
                    color: #fbbf24;
                }
            </style>

            <div class="gm-wrap">
                <div id="gm-stage" class="gm-stage-box">
                    <div class="gm-stage-topbar">
                        <span id="gm-stage-title" class="gm-stage-name"></span>
                        <button type="button" id="gm-close-btn" class="gm-close-btn" title="Schließen">✕</button>
                    </div>
                    <div id="gm-player-area" class="gm-viewport">
                        <div id="gm-preview" class="gm-preview">
                            <img id="gm-preview-img" alt="">
                            <button type="button" id="gm-play-btn" class="gm-play-btn" title="Starten" aria-label="Starten">▶</button>
                        </div>
                        <div id="gm-loading" class="gm-loading">Lädt...</div>
                        <iframe
                            id="gm-frame"
                            class="gm-frame"
                            frameborder="0"
                            allow="fullscreen; autoplay; gamepad; keyboard-map"
                            allowfullscreen
                        ></iframe>
                    </div>
                    <div class="gm-controls-bar">
                        <div class="gm-left-icons">
                            <button type="button" id="gm-like-btn" class="gm-icon-btn" title="Like" aria-label="Like">👍🏻</button>
                            <button type="button" id="gm-dislike-btn" class="gm-icon-btn" title="Dislike" aria-label="Dislike">👎🏻</button>
                            <button type="button" id="gm-fav-btn" class="gm-icon-btn" title="Favorit" aria-label="Favorit">★</button>
                        </div>
                        <div class="gm-right-icons">
                            <button type="button" id="gm-fs-btn" class="gm-icon-btn" title="Vollbild" aria-label="Vollbild">⛶</button>
                        </div>
                    </div>
                </div>

                <div id="gm-grid" class="gm-grid"></div>
            </div>
        `;

        const gridEl = container.querySelector('#gm-grid');
        const stageEl = container.querySelector('#gm-stage');
        const stageTitleEl = container.querySelector('#gm-stage-title');
        const closeBtnEl = container.querySelector('#gm-close-btn');
        const playerAreaEl = container.querySelector('#gm-player-area');
        const previewEl = container.querySelector('#gm-preview');
        const previewImgEl = container.querySelector('#gm-preview-img');
        const playBtnEl = container.querySelector('#gm-play-btn');
        const loadingEl = container.querySelector('#gm-loading');
        const frameEl = container.querySelector('#gm-frame');
        const likeBtnEl = container.querySelector('#gm-like-btn');
        const dislikeBtnEl = container.querySelector('#gm-dislike-btn');
        const favBtnEl = container.querySelector('#gm-fav-btn');
        const fsBtnEl = container.querySelector('#gm-fs-btn');

        frameEl.addEventListener('load', () => {
            loadingEl.classList.remove('show');
        });

        function syncControlIcons() {
            if (!selectedGame) return;
            const st = getGameState(selectedGame.id);
            likeBtnEl.classList.toggle('active-like', Boolean(st.liked));
            dislikeBtnEl.classList.toggle('active-dislike', Boolean(st.disliked));
            favBtnEl.classList.toggle('active-fav', Boolean(st.favorite));
        }

        function renderGrid() {
            const sorted = [...GAMES].sort((a, b) => {
                const favA = getGameState(a.id).favorite ? 1 : 0;
                const favB = getGameState(b.id).favorite ? 1 : 0;
                return favB - favA;
            });

            gridEl.innerHTML = '';
            for (const game of sorted) {
                const st = getGameState(game.id);
                const card = document.createElement('div');
                card.className = 'gm-card';

                const img = document.createElement('img');
                img.className = 'gm-card-img';
                img.src = game.image || fallbackThumbDataUrl(game.name);
                img.alt = game.name;
                img.onerror = () => {
                    img.onerror = null;
                    img.src = fallbackThumbDataUrl(game.name);
                };

                const titleBar = document.createElement('div');
                titleBar.className = 'gm-card-title';

                const nameSpan = document.createElement('span');
                nameSpan.textContent = game.name;
                titleBar.appendChild(nameSpan);

                if (st.favorite) {
                    const star = document.createElement('span');
                    star.className = 'gm-fav-star';
                    star.textContent = '★';
                    titleBar.appendChild(star);
                }

                card.appendChild(img);
                card.appendChild(titleBar);
                card.addEventListener('click', () => openGamePreview(game));
                gridEl.appendChild(card);
            }
        }

        function openGamePreview(game) {
            selectedGame = game;
            isPlaying = false;
            loadingEl.classList.remove('show');
            frameEl.removeAttribute('src');
            frameEl.classList.remove('active');
            previewEl.style.display = 'flex';
            previewImgEl.src = game.image || fallbackThumbDataUrl(game.name);
            previewImgEl.onerror = () => {
                previewImgEl.onerror = null;
                previewImgEl.src = fallbackThumbDataUrl(game.name);
            };
            stageTitleEl.textContent = game.name;
            stageEl.classList.add('open');
            syncControlIcons();
            stageEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }

        function startSelectedGame() {
            if (!selectedGame || isPlaying) return;
            isPlaying = true;
            previewEl.style.display = 'none';
            loadingEl.classList.add('show');
            frameEl.src = selectedGame.embedUrl;
            frameEl.classList.add('active');
            frameEl.focus?.();
            window.recordUserActivity?.({
                type: 'game_start',
                tab: 'Spiele',
                detail: selectedGame.name
            });
        }

        function closeGameStage() {
            if (document.fullscreenElement) {
                document.exitFullscreen?.().catch(() => {});
            }
            selectedGame = null;
            isPlaying = false;
            loadingEl.classList.remove('show');
            frameEl.removeAttribute('src');
            frameEl.classList.remove('active');
            previewEl.style.display = 'flex';
            stageEl.classList.remove('open');
        }

        playBtnEl.addEventListener('click', startSelectedGame);
        closeBtnEl.addEventListener('click', closeGameStage);

        likeBtnEl.addEventListener('click', () => {
            if (!selectedGame) return;
            const st = getGameState(selectedGame.id);
            st.liked = !st.liked;
            if (st.liked) st.disliked = false;
            saveStates(states);
            syncControlIcons();
        });

        dislikeBtnEl.addEventListener('click', () => {
            if (!selectedGame) return;
            const st = getGameState(selectedGame.id);
            st.disliked = !st.disliked;
            if (st.disliked) st.liked = false;
            saveStates(states);
            syncControlIcons();
        });

        favBtnEl.addEventListener('click', () => {
            if (!selectedGame) return;
            const st = getGameState(selectedGame.id);
            st.favorite = !st.favorite;
            saveStates(states);
            syncControlIcons();
            renderGrid();
        });

        fsBtnEl.addEventListener('click', async () => {
            const target = stageEl || playerAreaEl;
            try {
                if (!document.fullscreenElement) {
                    await target.requestFullscreen?.();
                } else {
                    await document.exitFullscreen?.();
                }
            } catch {}
        });

        renderGrid();
    }

    window.PortalSpiele = { mount };
})();