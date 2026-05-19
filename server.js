require('dotenv').config();
const db = require('./db');
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const session = require('express-session');
const bcrypt = require('bcrypt');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
    cors: {
        origin: "http://localhost:3000",
        credentials: true
    }
});

app.use(express.static('public'));
app.use(express.json());

const sessionMiddleware = session({
    secret: 'your-secret-key-demiurge-2026',
    resave: false,
    saveUninitialized: false,
    cookie: { secure: false, httpOnly: true, maxAge: 1000 * 60 * 60 * 24 * 7 }
});
app.use(sessionMiddleware);
io.engine.use(sessionMiddleware);

io.use((socket, next) => {
    sessionMiddleware(socket.request, {}, next);
});

const rooms = {};

function generateRoomId() {
    return Math.random().toString(36).substring(2, 6).toUpperCase();
}

// Загружаем комнаты из БД с owner_id
db.all(`SELECT id, owner_id FROM rooms`, [], (err, rows) => {
    if (err) {
        console.error('Ошибка загрузки комнат из БД:', err);
        return;
    }
    rows.forEach(row => {
        rooms[row.id] = {
            name: `Комната ${row.id}`,
            participants: [],
            owner_id: row.owner_id,
            aiMasterEnabled: false,   // ИИ-ведущий выключен (позже можно сохранять в БД)
            lastMessages: []          // история для контекста ИИ
        };
        console.log(`Комната ${row.id} восстановлена из БД (владелец: ${row.owner_id})`);
    });
});

// ---------- API ----------
app.post('/api/register', async (req, res) => {
    const { email, username, password } = req.body;
    if (!email || !username || !password) {
        return res.status(400).json({ error: 'Все поля обязательны' });
    }
    try {
        const hashed = await bcrypt.hash(password, 10);
        db.run(`INSERT INTO users (email, username, password_hash, is_guest) VALUES (?, ?, ?, ?)`,
            [email, username, hashed, 0], function(err) {
                if (err) {
                    if (err.message.includes('UNIQUE')) {
                        return res.status(400).json({ error: 'Email уже используется' });
                    }
                    return res.status(500).json({ error: 'Ошибка БД' });
                }
                req.session.userId = this.lastID;
                req.session.username = username;
                req.session.isGuest = false;
                res.json({ success: true, username });
            });
    } catch (err) {
        res.status(500).json({ error: 'Ошибка сервера' });
    }
});

app.post('/api/login', (req, res) => {
    const { email, password } = req.body;
    if (!email || !password) {
        return res.status(400).json({ error: 'Email и пароль обязательны' });
    }
    db.get(`SELECT * FROM users WHERE email = ?`, [email], async (err, user) => {
        if (err || !user) {
            return res.status(400).json({ error: 'Неверный email или пароль' });
        }
        if (user.is_guest) {
            return res.status(400).json({ error: 'Гостевой аккаунт не может войти с паролем' });
        }
        const match = await bcrypt.compare(password, user.password_hash);
        if (!match) {
            return res.status(400).json({ error: 'Неверный email или пароль' });
        }
        req.session.userId = user.id;
        req.session.username = user.username;
        req.session.isGuest = false;
        res.json({ success: true, username: user.username });
    });
});

app.post('/api/guest-login', (req, res) => {
    const { username } = req.body;
    if (!username || username.trim() === '') {
        return res.status(400).json({ error: 'Имя не может быть пустым' });
    }
    db.run(`INSERT INTO users (email, username, password_hash, is_guest) VALUES (?, ?, ?, ?)`,
        [`guest_${Date.now()}@temp.com`, username, null, 1], function(err) {
            if (err) {
                return res.status(500).json({ error: 'Ошибка создания гостя' });
            }
            req.session.userId = this.lastID;
            req.session.username = username;
            req.session.isGuest = true;
            res.json({ success: true, username });
        });
});

app.get('/api/me', (req, res) => {
    if (req.session.userId) {
        res.json({ loggedIn: true, username: req.session.username, isGuest: req.session.isGuest });
    } else {
        res.json({ loggedIn: false });
    }
});

app.post('/api/logout', (req, res) => {
    req.session.destroy();
    res.json({ success: true });
});

// ---------- Socket.io ----------
io.on('connection', (socket) => {
    console.log('Новый клиент подключился:', socket.id);
    const session = socket.request.session;
    if (!session || !session.userId) {
        socket.disconnect();
        console.log('Клиент отключён: нет сессии');
        return;
    }
    const userId = session.userId;
    const username = session.username;

    socket.on('createRoom', (callback) => {
        const roomId = generateRoomId();
        rooms[roomId] = {
            name: `Комната ${roomId}`,
            participants: [],
            owner_id: userId,
            aiMasterEnabled: false,
            lastMessages: []
        };
        db.run(`INSERT INTO rooms (id, name, owner_id) VALUES (?, ?, ?)`, [roomId, `Комната ${roomId}`, userId], (err) => {
            if (err) console.error('Ошибка сохранения комнаты:', err);
            else console.log(`Комната ${roomId} сохранена в БД`);
        });
        rooms[roomId].participants.push({ id: socket.id, username, userId });
        socket.join(roomId);
        socket.currentRoom = roomId;
        callback({ success: true, roomId, isMaster: true, aiMasterEnabled: false });
        io.to(roomId).emit('updateParticipants', rooms[roomId].participants);
        console.log(`Комната ${roomId} создана пользователем ${username}`);
    });

    socket.on('joinRoom', (roomId, callback) => {
        if (!rooms[roomId]) {
            db.get(`SELECT id, owner_id FROM rooms WHERE id = ?`, [roomId], (err, row) => {
                if (err || !row) {
                    callback({ success: false, error: 'Комната не найдена' });
                    return;
                }
                rooms[roomId] = {
                    name: `Комната ${roomId}`,
                    participants: [],
                    owner_id: row.owner_id,
                    aiMasterEnabled: false,
                    lastMessages: []
                };
                console.log(`Комната ${roomId} восстановлена из БД при входе`);
                proceedJoin();
            });
        } else {
            proceedJoin();
        }
        function proceedJoin() {
            const room = rooms[roomId];
            if (!room) {
                callback({ success: false, error: 'Ошибка' });
                return;
            }
            const isMaster = (userId === room.owner_id);
            room.participants.push({ id: socket.id, username, userId });
            db.run(`INSERT INTO participants (socket_id, room_id, username, user_id) VALUES (?, ?, ?, ?)`,
                [socket.id, roomId, username, userId], (err) => {
                    if (err) console.error('Ошибка сохранения участника:', err);
                });
            socket.join(roomId);
            socket.currentRoom = roomId;
            // Загрузка истории сообщений
            db.all(`SELECT username, text, timestamp FROM messages WHERE room_id = ? ORDER BY id DESC LIMIT 50`, [roomId], (err, rows) => {
                if (err) {
                    console.error('Ошибка загрузки истории:', err);
                    return;
                }
                console.log(`Загружено ${rows.length} сообщений для комнаты ${roomId}`);
                socket.emit('loadHistory', rows.reverse());
                // Инициализируем lastMessages историей из БД
                if (!room.lastMessages) room.lastMessages = [];
                rows.slice().reverse().forEach(row => {
                    room.lastMessages.push({ role: 'user', content: row.text });
                });
            });
            // Загрузка NPC
            db.all(`SELECT * FROM npcs WHERE room_id = ? ORDER BY id DESC`, [roomId], (err, npcs) => {
                if (!err && npcs) socket.emit('loadNPCs', npcs.reverse());
            });
            // Загрузка квестов
            db.all(`SELECT * FROM quests WHERE room_id = ? ORDER BY id DESC`, [roomId], (err, quests) => {
                if (!err && quests) socket.emit('loadQuests', quests.reverse());
            });
            callback({ success: true, isMaster, aiMasterEnabled: room.aiMasterEnabled });
            io.to(roomId).emit('updateParticipants', room.participants);
            console.log(`${username} присоединился к комнате ${roomId}`);
        }
    });

    // Включение/выключение ИИ-ведущего (только мастер)
    socket.on('toggleAIMaster', () => {
        const roomId = socket.currentRoom;
        if (!roomId) return;
        const room = rooms[roomId];
        if (!room || room.owner_id !== userId) {
            socket.emit('serverMessage', 'Только мастер может управлять ИИ-ведущим');
            return;
        }
        room.aiMasterEnabled = !room.aiMasterEnabled;
        io.to(roomId).emit('aiMasterStateChanged', room.aiMasterEnabled);
        console.log(`ИИ-ведущий в комнате ${roomId} ${room.aiMasterEnabled ? 'включён' : 'выключен'}`);
    });

    socket.on('sendMessage', async (data) => {
        const roomId = socket.currentRoom;
        if (!roomId) return;

        let text = data.text.trim();
        let isRoll = false;
        let rollResult = null;

        if (text.startsWith('/roll')) {
            isRoll = true;
            let rollCommand = text.slice(5).trim();
            if (rollCommand === '') rollCommand = 'd20';
            const match = rollCommand.match(/^(\d*)d(\d+)([+-]\d+)?$/i);
            if (match) {
                const count = match[1] === '' ? 1 : parseInt(match[1]);
                const sides = parseInt(match[2]);
                const modifier = match[3] ? parseInt(match[3]) : 0;
                let total = 0;
                let rolls = [];
                for (let i = 0; i < count; i++) {
                    const roll = Math.floor(Math.random() * sides) + 1;
                    rolls.push(roll);
                    total += roll;
                }
                total += modifier;
                rollResult = `${count}d${sides}${modifier>=0 ? `+${modifier}` : `${modifier}`} → [${rolls.join(', ')}]${modifier ? ` + ${modifier}` : ''} = ${total}`;
            } else {
                rollResult = `Неверный формат броска. Примеры: /roll d20, /roll 2d6+3, /roll d100`;
            }
        }

        if (isRoll && rollResult) {
            const systemMessage = {
                username: '🎲 Система',
                text: `${username} бросает ${text.slice(5).trim() || 'd20'}: ${rollResult}`,
                timestamp: new Date().toLocaleTimeString()
            };
            io.to(roomId).emit('newMessage', systemMessage);
            db.run(`INSERT INTO messages (room_id, username, text) VALUES (?, ?, ?)`,
                [roomId, systemMessage.username, systemMessage.text], (err) => {
                    if (err) console.error('Ошибка сохранения броска:', err);
                });
        } else if (isRoll && !rollResult) {
            const errorMessage = {
                username: '⚠️ Система',
                text: `Неизвестная команда: ${text}. Используйте /roll d20, /roll 2d6+3 и т.д.`,
                timestamp: new Date().toLocaleTimeString()
            };
            io.to(roomId).emit('newMessage', errorMessage);
        } else {
            // Обычное сообщение
            const message = {
                username: username,
                text: data.text,
                timestamp: new Date().toLocaleTimeString()
            };
            // Сохраняем сообщение в БД
            db.run(`INSERT INTO messages (room_id, username, text) VALUES (?, ?, ?)`,
                [roomId, username, data.text], (err) => {
                    if (err) console.error('Ошибка сохранения сообщения:', err);
                });
            // Отправляем сообщение всем в комнату
            io.to(roomId).emit('newMessage', message);
            
            // Если включён ИИ-ведущий, генерируем ответ
            const room = rooms[roomId];
            if (room && room.aiMasterEnabled) {
                // Поддерживаем историю диалога (последние 20 сообщений)
                if (!room.lastMessages) room.lastMessages = [];
                room.lastMessages.push({ role: 'user', content: data.text });
                if (room.lastMessages.length > 20) room.lastMessages = room.lastMessages.slice(-20);
                
                try {
                    const response = await fetch('https://routerai.ru/api/v1/chat/completions', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${process.env.ROUTERAI_API_KEY}`
                        },
                        body: JSON.stringify({
                            model: 'deepseek/deepseek-v4-flash', // экономичная модель
                            messages: [
                                { role: 'system', content: 'Ты — ведущий (Dungeon Master) в игре D&D. Отвечай на действия игроков кратко, атмосферно, в стиле фэнтези. Используй местоимение «ты». Если нужно, можешь предложить бросить кубик, но не указывай механику явно. Не пиши лишних пояснений.' },
                                ...room.lastMessages
                            ],
                            temperature: 0.8,
                            max_tokens: 300
                        })
                    });
                    const dataAI = await response.json();
                    if (dataAI.choices && dataAI.choices[0]) {
                        const aiReply = dataAI.choices[0].message.content;
                        const aiMessage = {
                            username: '🤖 ИИ-ведущий',
                            text: aiReply,
                            timestamp: new Date().toLocaleTimeString()
                        };
                        // Сохраняем ответ в БД
                        db.run(`INSERT INTO messages (room_id, username, text) VALUES (?, ?, ?)`,
                            [roomId, aiMessage.username, aiReply], (err) => {
                                if (err) console.error('Ошибка сохранения ответа ИИ:', err);
                            });
                        io.to(roomId).emit('newMessage', aiMessage);
                        // Добавляем ответ в историю
                        room.lastMessages.push({ role: 'assistant', content: aiReply });
                        if (room.lastMessages.length > 20) room.lastMessages = room.lastMessages.slice(-20);
                    }
                } catch (err) {
                    console.error('Ошибка вызова ИИ-ведущего:', err);
                    io.to(roomId).emit('serverMessage', 'ИИ-ведущий временно недоступен');
                }
            }
        }
    });

    // Генерация NPC
    socket.on('generateNPC', async () => {
        const roomId = socket.currentRoom;
        if (!roomId) return;
        try {
            const response = await fetch('https://routerai.ru/api/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${process.env.ROUTERAI_API_KEY}`
                },
                body: JSON.stringify({
                    model: 'deepseek/deepseek-v4-pro',
                    messages: [
                        { role: 'system', content: 'Ты — генератор NPC для D&D. Отвечай только JSON, без рассуждений, без пояснений. Формат: {"name":"...", "description":"...", "secret":"..."}' },
                        { role: 'user', content: 'Создай уникального NPC для фэнтезийного мира.' }
                    ],
                    temperature: 0.8,
                    max_tokens: 1500,
                    reasoning: false
                })
            });
            const data = await response.json();
            console.log('Полный ответ API RouterAI (NPC):', JSON.stringify(data, null, 2));
            if (data.error) {
                console.error('Ошибка API RouterAI:', data.error);
                io.to(roomId).emit('serverMessage', `Ошибка API: ${data.error.message || 'Неизвестная ошибка'}`);
                return;
            }
            if (!data.choices || !data.choices[0] || !data.choices[0].message) {
                console.error('Неожиданный формат ответа:', data);
                io.to(roomId).emit('serverMessage', 'Неожиданный ответ от API. Проверьте баланс.');
                return;
            }
            let content = data.choices[0].message.content;
            console.log('Сырой ответ от ИИ (NPC):', content);
            if (!content || content.trim() === '') {
                io.to(roomId).emit('serverMessage', 'API вернул пустой ответ. Возможно, недостаточно средств.');
                return;
            }
            let jsonMatch = content.match(/\{[\s\S]*\}/);
            if (!jsonMatch) {
                const maybeJson = content.substring(content.indexOf('{'), content.lastIndexOf('}') + 1);
                if (maybeJson && maybeJson.length > 2) jsonMatch = [maybeJson];
                else throw new Error('Не удалось извлечь JSON');
            }
            const npc = JSON.parse(jsonMatch[0]);
            npc.name = npc.name || 'Безымянный';
            npc.description = npc.description || 'Таинственный странник';
            npc.secret = npc.secret || 'Неизвестно';
            db.run(`INSERT INTO npcs (room_id, name, description, secret) VALUES (?, ?, ?, ?)`,
                [roomId, npc.name, npc.description, npc.secret], function(err) {
                    if (err) console.error('Ошибка сохранения NPC:', err);
                    else {
                        io.to(roomId).emit('newNPC', { id: this.lastID, ...npc });
                        io.to(roomId).emit('serverMessage', `✅ Сгенерирован NPC: ${npc.name}`);
                    }
                });
        } catch (err) {
            console.error('Ошибка генерации NPC:', err);
            io.to(roomId).emit('serverMessage', 'Не удалось сгенерировать NPC. Проверьте баланс RouterAI и ключ.');
        }
    });

    // Генерация квеста
    socket.on('generateQuest', async () => {
        const roomId = socket.currentRoom;
        if (!roomId) return;
        try {
            const response = await fetch('https://routerai.ru/api/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${process.env.ROUTERAI_API_KEY}`
                },
                body: JSON.stringify({
                    model: 'deepseek/deepseek-v4-pro',
                    messages: [
                        { role: 'system', content: 'Ты — генератор квестов для D&D. Отвечай только JSON, без рассуждений, без пояснений. Формат: {"title":"...", "description":"...", "reward":"..."}' },
                        { role: 'user', content: 'Создай интересный квест для фэнтезийного мира.' }
                    ],
                    temperature: 0.8,
                    max_tokens: 1500,
                    reasoning: false
                })
            });
            const data = await response.json();
            console.log('Полный ответ API RouterAI (квест):', JSON.stringify(data, null, 2));
            if (data.error) {
                console.error('Ошибка API RouterAI:', data.error);
                io.to(roomId).emit('serverMessage', `Ошибка API: ${data.error.message || 'Неизвестная ошибка'}`);
                return;
            }
            if (!data.choices || !data.choices[0] || !data.choices[0].message) {
                console.error('Неожиданный формат ответа:', data);
                io.to(roomId).emit('serverMessage', 'Неожиданный ответ от API. Проверьте баланс.');
                return;
            }
            let content = data.choices[0].message.content;
            console.log('Сырой ответ от ИИ (квест):', content);
            if (!content || content.trim() === '') {
                io.to(roomId).emit('serverMessage', 'API вернул пустой ответ. Возможно, недостаточно средств.');
                return;
            }
            let jsonMatch = content.match(/\{[\s\S]*\}/);
            if (!jsonMatch) {
                const maybeJson = content.substring(content.indexOf('{'), content.lastIndexOf('}') + 1);
                if (maybeJson && maybeJson.length > 2) jsonMatch = [maybeJson];
                else throw new Error('Не удалось извлечь JSON');
            }
            const quest = JSON.parse(jsonMatch[0]);
            quest.title = quest.title || 'Неизвестное задание';
            quest.description = quest.description || 'Описание отсутствует';
            quest.reward = quest.reward || 'Неизвестная награда';
            db.run(`INSERT INTO quests (room_id, title, description, reward) VALUES (?, ?, ?, ?)`,
                [roomId, quest.title, quest.description, quest.reward], function(err) {
                    if (err) console.error('Ошибка сохранения квеста:', err);
                    else {
                        io.to(roomId).emit('newQuest', { id: this.lastID, ...quest });
                        io.to(roomId).emit('serverMessage', `✅ Сгенерирован квест: ${quest.title}`);
                    }
                });
        } catch (err) {
            console.error('Ошибка генерации квеста:', err);
            io.to(roomId).emit('serverMessage', 'Не удалось сгенерировать квест. Проверьте баланс RouterAI и ключ.');
        }
    });

    // Маркеры
    socket.on('loadMarkers', (callback) => {
        const roomId = socket.currentRoom;
        if (!roomId) return;
        db.all(`SELECT id, x, y, label FROM markers WHERE room_id = ?`, [roomId], (err, rows) => {
            if (err) {
                console.error(err);
                if (callback) callback([]);
                return;
            }
            if (callback) callback(rows);
        });
    });
    socket.on('addMarker', (x, y, label) => {
        const roomId = socket.currentRoom;
        if (!roomId) return;
        db.run(`INSERT INTO markers (room_id, x, y, label) VALUES (?, ?, ?, ?)`,
            [roomId, x, y, label], function(err) {
                if (err) console.error(err);
                else {
                    io.to(roomId).emit('newMarker', { id: this.lastID, x, y, label });
                }
            });
    });
    socket.on('removeMarker', (markerId) => {
        const roomId = socket.currentRoom;
        if (!roomId) return;
        db.run(`DELETE FROM markers WHERE id = ? AND room_id = ?`, [markerId, roomId], (err) => {
            if (err) console.error(err);
            else {
                io.to(roomId).emit('removeMarker', markerId);
            }
        });
    });

    // Туман войны
    socket.on('loadFog', (callback) => {
        const roomId = socket.currentRoom;
        if (!roomId) return;
        db.all(`SELECT x1, y1, x2, y2 FROM fog WHERE room_id = ?`, [roomId], (err, rows) => {
            if (err) {
                console.error(err);
                if (callback) callback([]);
                return;
            }
            if (callback) callback(rows);
        });
    });
    socket.on('addFogRect', (x1, y1, x2, y2) => {
        const roomId = socket.currentRoom;
        if (!roomId) return;
        const left = Math.min(x1, x2);
        const right = Math.max(x1, x2);
        const top = Math.min(y1, y2);
        const bottom = Math.max(y1, y2);
        db.run(`INSERT INTO fog (room_id, x1, y1, x2, y2) VALUES (?, ?, ?, ?, ?)`,
            [roomId, left, top, right, bottom], function(err) {
                if (err) console.error(err);
                else {
                    io.to(roomId).emit('newFogRect', { id: this.lastID, x1: left, y1: top, x2: right, y2: bottom });
                }
            });
    });
    socket.on('clearFog', () => {
        const roomId = socket.currentRoom;
        if (!roomId) return;
        db.run(`DELETE FROM fog WHERE room_id = ?`, [roomId], (err) => {
            if (err) console.error(err);
            else {
                io.to(roomId).emit('clearFog');
            }
        });
    });

    socket.on('disconnect', () => {
        const roomId = socket.currentRoom;
        if (roomId && rooms[roomId]) {
            rooms[roomId].participants = rooms[roomId].participants.filter(p => p.id !== socket.id);
            db.run(`DELETE FROM participants WHERE socket_id = ?`, [socket.id], (err) => {
                if (err) console.error('Ошибка удаления участника из БД:', err);
            });
            io.to(roomId).emit('updateParticipants', rooms[roomId].participants);
            console.log(`Клиент ${socket.id} отключился, удалён из комнаты ${roomId}`);
            if (rooms[roomId].participants.length === 0) {
                delete rooms[roomId];
                console.log(`Комната ${roomId} удалена за ненадобностью`);
            }
        }
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Сервер запущен на http://localhost:${PORT}`);
});