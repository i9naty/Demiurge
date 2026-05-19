let socket;
let currentRoomId = null;
let currentUsername = null;
let isMaster = false;
let fogEditMode = false;
let fogRects = [];
let aiMasterEnabled = false;  // состояние ИИ-ведущего

// DOM элементы
const authPanel = document.getElementById('authPanel');
const gamePanel = document.getElementById('gamePanel');
const loginForm = document.getElementById('loginForm');
const registerForm = document.getElementById('registerForm');
const guestForm = document.getElementById('guestForm');
const errorDiv = document.getElementById('errorMsg');

const loginEmail = document.getElementById('loginEmail');
const loginPassword = document.getElementById('loginPassword');
const doLoginBtn = document.getElementById('doLoginBtn');
const showRegisterBtn = document.getElementById('showRegisterBtn');
const regUsername = document.getElementById('regUsername');
const regEmail = document.getElementById('regEmail');
const regPassword = document.getElementById('regPassword');
const doRegisterBtn = document.getElementById('doRegisterBtn');
const showLoginBtn = document.getElementById('showLoginBtn');
const guestUsername = document.getElementById('guestUsername');
const guestLoginBtn = document.getElementById('guestLoginBtn');
const logoutBtn = document.getElementById('logoutBtn');

const messagesDiv = document.getElementById('messages');
const chatInput = document.getElementById('chatInput');
const sendBtn = document.getElementById('sendBtn');
const participantsList = document.getElementById('participantsList');
const roomIdDisplay = document.getElementById('roomIdDisplay');

const roomCodeInput = document.getElementById('roomCodeInput');
const joinRoomBtn = document.getElementById('joinRoomBtn');
const createRoomBtn = document.getElementById('createRoomBtn');

const genNPCBtn = document.getElementById('genNPCBtn');
const genQuestBtn = document.getElementById('genQuestBtn');

// Карта и маркеры
const mapCanvas = document.getElementById('mapCanvas');
const ctx = mapCanvas.getContext('2d');
let markers = [];
let backgroundImage = null;

function drawMarkers() {
    if (!ctx) return;
    ctx.clearRect(0, 0, mapCanvas.width, mapCanvas.height);
    if (backgroundImage) {
        ctx.drawImage(backgroundImage, 0, 0, mapCanvas.width, mapCanvas.height);
    } else {
        ctx.fillStyle = '#2a2418';
        ctx.fillRect(0, 0, mapCanvas.width, mapCanvas.height);
        ctx.strokeStyle = '#5a4a2a';
        for (let i = 0; i < mapCanvas.width; i += 50) {
            ctx.beginPath();
            ctx.moveTo(i, 0);
            ctx.lineTo(i, mapCanvas.height);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(0, i);
            ctx.lineTo(mapCanvas.width, i);
            ctx.stroke();
        }
    }
    markers.forEach(m => {
        ctx.fillStyle = '#ffcc88';
        ctx.beginPath();
        ctx.arc(m.x, m.y, 12, 0, 2 * Math.PI);
        ctx.fill();
        ctx.fillStyle = '#000';
        ctx.font = 'bold 14px monospace';
        ctx.fillText(m.label, m.x - 10, m.y + 4);
    });
    drawFog();
}

function drawFog() {
    if (!ctx) return;
    fogRects.forEach(rect => {
        ctx.fillStyle = '#000000';
        if (isMaster) {
            ctx.globalAlpha = 0.5;
        } else {
            ctx.globalAlpha = 1;
        }
        ctx.fillRect(rect.x1, rect.y1, rect.x2 - rect.x1, rect.y2 - rect.y1);
    });
    ctx.globalAlpha = 1;
}

function loadMarkers() {
    if (socket) socket.emit('loadMarkers', (loaded) => {
        markers = loaded;
        drawMarkers();
    });
}

function loadFog() {
    if (socket) socket.emit('loadFog', (rects) => {
        fogRects = rects;
        drawMarkers();
    });
}

function setupSocketHandlers() {
    if (!socket) return;

    socket.on('newMessage', (message) => {
        const msgDiv = document.createElement('div');
        msgDiv.className = 'message';
        msgDiv.innerHTML = `<span class="username">${message.username}</span> [${message.timestamp}]: ${message.text}`;
        messagesDiv.appendChild(msgDiv);
        messagesDiv.scrollTop = messagesDiv.scrollHeight;
    });

    socket.on('serverMessage', (msg) => {
        const msgDiv = document.createElement('div');
        msgDiv.className = 'message system-message';
        msgDiv.innerHTML = `⚠️ ${msg}`;
        messagesDiv.appendChild(msgDiv);
        messagesDiv.scrollTop = messagesDiv.scrollHeight;
    });

    socket.on('updateParticipants', (participants) => {
        participantsList.innerHTML = '';
        participants.forEach(p => {
            const li = document.createElement('li');
            li.textContent = p.username;
            participantsList.appendChild(li);
        });
    });

    socket.on('loadHistory', (messages) => {
        console.log('Загружено сообщений:', messages.length);
        messages.forEach(msg => {
            const msgDiv = document.createElement('div');
            msgDiv.className = 'message';
            msgDiv.innerHTML = `<span class="username">${msg.username}</span> [${msg.timestamp}]: ${msg.text}`;
            messagesDiv.appendChild(msgDiv);
        });
        messagesDiv.scrollTop = messagesDiv.scrollHeight;
    });

    socket.on('loadNPCs', (npcs) => {
        const list = document.getElementById('npcsList');
        list.innerHTML = '';
        npcs.forEach(npc => {
            const li = document.createElement('li');
            li.innerHTML = `<strong>${npc.name}</strong>: ${npc.description}<br><em>Тайна: ${npc.secret}</em>`;
            list.appendChild(li);
        });
    });

    socket.on('loadQuests', (quests) => {
        const list = document.getElementById('questsList');
        list.innerHTML = '';
        quests.forEach(quest => {
            const li = document.createElement('li');
            li.innerHTML = `<strong>${quest.title}</strong>: ${quest.description}<br><em>Награда: ${quest.reward}</em>`;
            list.appendChild(li);
        });
    });

    socket.on('newNPC', (npc) => {
        const list = document.getElementById('npcsList');
        const li = document.createElement('li');
        li.innerHTML = `<strong>${npc.name}</strong>: ${npc.description}<br><em>Тайна: ${npc.secret}</em>`;
        list.appendChild(li);
        if (genNPCBtn) {
            genNPCBtn.disabled = false;
            genNPCBtn.textContent = '✨ Сгенерировать NPC';
        }
    });

    socket.on('newQuest', (quest) => {
        const list = document.getElementById('questsList');
        const li = document.createElement('li');
        li.innerHTML = `<strong>${quest.title}</strong>: ${quest.description}<br><em>Награда: ${quest.reward}</em>`;
        list.appendChild(li);
        if (genQuestBtn) {
            genQuestBtn.disabled = false;
            genQuestBtn.textContent = '📜 Сгенерировать квест';
        }
    });

    socket.on('loadMarkers', (loaded) => {
        markers = loaded;
        drawMarkers();
    });
    socket.on('newMarker', (marker) => {
        markers.push(marker);
        drawMarkers();
    });
    socket.on('removeMarker', (id) => {
        markers = markers.filter(m => m.id !== id);
        drawMarkers();
    });

    socket.on('loadFog', (rects) => {
        fogRects = rects;
        drawMarkers();
    });
    socket.on('newFogRect', (rect) => {
        fogRects.push(rect);
        drawMarkers();
    });
    socket.on('clearFog', () => {
        fogRects = [];
        drawMarkers();
    });

    // Событие изменения состояния ИИ-ведущего
    socket.on('aiMasterStateChanged', (enabled) => {
        aiMasterEnabled = enabled;
        const toggleAIMasterBtn = document.getElementById('toggleAIMasterBtn');
        if (toggleAIMasterBtn) {
            toggleAIMasterBtn.textContent = enabled ? '🧠 ИИ-ведущий (Вкл)' : '🧠 ИИ-ведущий (Выкл)';
            toggleAIMasterBtn.style.border = enabled ? '2px solid green' : '';
        }
    });
}

function initSocket() {
    if (socket) socket.disconnect();
    socket = io({ withCredentials: true });
    setupSocketHandlers();
    if (currentRoomId) {
        loadMarkers();
        loadFog();
    }
}

fetch('/api/me', { credentials: 'include' })
    .then(res => res.json())
    .then(data => {
        if (data.loggedIn) {
            currentUsername = data.username;
            initSocket();
            showGamePanel();
        } else {
            authPanel.style.display = 'block';
        }
    });

function showGamePanel() {
    authPanel.style.display = 'none';
    gamePanel.style.display = 'block';
    roomCodeInput.focus();
}

joinRoomBtn.addEventListener('click', () => {
    const roomCode = roomCodeInput.value.trim().toUpperCase();
    if (!roomCode) {
        alert('Введите код комнаты');
        return;
    }
    if (!socket) {
        alert('Соединение не установлено. Перезагрузите страницу.');
        return;
    }
    socket.emit('joinRoom', roomCode, (response) => {
        if (response.success) {
            currentRoomId = roomCode;
            roomIdDisplay.textContent = currentRoomId;
            roomCodeInput.value = '';
            isMaster = response.isMaster || false;
            aiMasterEnabled = response.aiMasterEnabled || false;
            const toggleAIMasterBtn = document.getElementById('toggleAIMasterBtn');
            if (toggleAIMasterBtn) {
                toggleAIMasterBtn.textContent = aiMasterEnabled ? '🧠 ИИ-ведущий (Вкл)' : '🧠 ИИ-ведущий (Выкл)';
                toggleAIMasterBtn.style.border = aiMasterEnabled ? '2px solid green' : '';
            }
            loadMarkers();
            loadFog();
        } else {
            alert(response.error);
        }
    });
});

createRoomBtn.addEventListener('click', () => {
    if (!socket) {
        alert('Соединение не установлено. Перезагрузите страницу.');
        return;
    }
    socket.emit('createRoom', (response) => {
        if (response.success) {
            currentRoomId = response.roomId;
            roomIdDisplay.textContent = currentRoomId;
            isMaster = true;
            aiMasterEnabled = false;
            const toggleAIMasterBtn = document.getElementById('toggleAIMasterBtn');
            if (toggleAIMasterBtn) {
                toggleAIMasterBtn.textContent = '🧠 ИИ-ведущий (Выкл)';
                toggleAIMasterBtn.style.border = '';
            }
            loadMarkers();
            loadFog();
        } else {
            alert('Ошибка создания комнаты');
        }
    });
});

function handleLoginSuccess(username) {
    currentUsername = username;
    initSocket();
    showGamePanel();
}

doLoginBtn.addEventListener('click', () => {
    const email = loginEmail.value.trim();
    const password = loginPassword.value.trim();
    if (!email || !password) {
        errorDiv.textContent = 'Заполните email и пароль';
        return;
    }
    fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, password })
    })
    .then(res => res.json())
    .then(data => {
        if (data.success) {
            handleLoginSuccess(data.username);
        } else {
            errorDiv.textContent = data.error;
        }
    });
});

doRegisterBtn.addEventListener('click', () => {
    const username = regUsername.value.trim();
    const email = regEmail.value.trim();
    const password = regPassword.value.trim();
    if (!username || !email || !password) {
        errorDiv.textContent = 'Заполните все поля';
        return;
    }
    fetch('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ username, email, password })
    })
    .then(res => res.json())
    .then(data => {
        if (data.success) {
            handleLoginSuccess(data.username);
        } else {
            errorDiv.textContent = data.error;
        }
    });
});

guestLoginBtn.addEventListener('click', () => {
    const username = guestUsername.value.trim();
    if (!username) {
        errorDiv.textContent = 'Введите имя';
        return;
    }
    fetch('/api/guest-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ username })
    })
    .then(res => res.json())
    .then(data => {
        if (data.success) {
            handleLoginSuccess(data.username);
        } else {
            errorDiv.textContent = data.error;
        }
    });
});

showRegisterBtn.addEventListener('click', () => {
    loginForm.style.display = 'none';
    registerForm.style.display = 'block';
    guestForm.style.display = 'none';
});

showLoginBtn.addEventListener('click', () => {
    loginForm.style.display = 'block';
    registerForm.style.display = 'none';
    guestForm.style.display = 'block';
});

logoutBtn.addEventListener('click', () => {
    fetch('/api/logout', { method: 'POST', credentials: 'include' }).then(() => {
        location.reload();
    });
});

function sendMessage() {
    const text = chatInput.value.trim();
    if (!text) return;
    if (!socket) {
        alert('Нет соединения');
        return;
    }
    socket.emit('sendMessage', { text });
    chatInput.value = '';
    chatInput.focus();
}
sendBtn.addEventListener('click', sendMessage);
chatInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') sendMessage();
});

if (genNPCBtn) {
    genNPCBtn.addEventListener('click', () => {
        if (!socket) return;
        genNPCBtn.disabled = true;
        genNPCBtn.textContent = '⏳ Генерация NPC...';
        socket.emit('generateNPC');
        setTimeout(() => {
            if (genNPCBtn.disabled) {
                genNPCBtn.disabled = false;
                genNPCBtn.textContent = '✨ Сгенерировать NPC';
            }
        }, 10000);
    });
}
if (genQuestBtn) {
    genQuestBtn.addEventListener('click', () => {
        if (!socket) return;
        genQuestBtn.disabled = true;
        genQuestBtn.textContent = '⏳ Генерация квеста...';
        socket.emit('generateQuest');
        setTimeout(() => {
            if (genQuestBtn.disabled) {
                genQuestBtn.disabled = false;
                genQuestBtn.textContent = '📜 Сгенерировать квест';
            }
        }, 10000);
    });
}

// --- Обработчики карты и тумана ---
mapCanvas.addEventListener('click', (e) => {
    const rect = mapCanvas.getBoundingClientRect();
    const scaleX = mapCanvas.width / rect.width;
    const scaleY = mapCanvas.height / rect.height;
    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * scaleY;
    if (fogEditMode && isMaster) {
        const size = 50;
        const x1 = x - size/2;
        const y1 = y - size/2;
        const x2 = x + size/2;
        const y2 = y + size/2;
        socket.emit('addFogRect', x1, y1, x2, y2);
    } else {
        const label = prompt('Введите название маркера (игрок, монстр, сокровище...):', 'Метка');
        if (label && socket) {
            socket.emit('addMarker', Math.round(x), Math.round(y), label);
        }
    }
});

document.getElementById('uploadMapBtn').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) {
        const reader = new FileReader();
        reader.onload = (event) => {
            const img = new Image();
            img.onload = () => {
                backgroundImage = img;
                drawMarkers();
            };
            img.src = event.target.result;
        };
        reader.readAsDataURL(file);
    }
});

document.getElementById('clearMarkersBtn').addEventListener('click', () => {
    if (socket && markers.length) {
        markers.forEach(m => socket.emit('removeMarker', m.id));
    }
});

// Кнопки тумана (используем элементы из HTML)
const toggleFogBtn = document.getElementById('toggleFogBtn');
const clearFogBtn = document.getElementById('clearFogBtn');

if (toggleFogBtn) {
    toggleFogBtn.addEventListener('click', () => {
        if (!isMaster) {
            alert('Только мастер может управлять туманом');
            return;
        }
        fogEditMode = !fogEditMode;
        toggleFogBtn.textContent = fogEditMode ? '🌫️ Режим тумана (Вкл)' : '🌫️ Режим тумана (Выкл)';
        toggleFogBtn.style.border = fogEditMode ? '2px solid red' : '';
    });
}

if (clearFogBtn) {
    clearFogBtn.addEventListener('click', () => {
        if (!isMaster) {
            alert('Только мастер может очищать туман');
            return;
        }
        if (confirm('Очистить весь туман?')) {
            socket.emit('clearFog');
        }
    });
}

// Кнопка ИИ-ведущего
const toggleAIMasterBtn = document.getElementById('toggleAIMasterBtn');
if (toggleAIMasterBtn) {
    toggleAIMasterBtn.addEventListener('click', () => {
        if (!isMaster) {
            alert('Только мастер может включать ИИ-ведущего');
            return;
        }
        socket.emit('toggleAIMaster');
    });
}