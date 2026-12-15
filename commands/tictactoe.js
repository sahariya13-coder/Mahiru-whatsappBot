const TicTacToe = require('../lib/tictactoe');
const { formatUserLabel } = require('../lib/displayName');

// Store games globally
const games = {};

async function tictactoeCommand(sock, chatId, senderId, text) {
    const banglish = /\bbanglish\b/i.test(text || '');
    text = String(text || '').replace(/\bbanglish\b/gi, '').trim();
    try {
        // Check if player is already in a game
        if (Object.values(games).find(room => 
            room.id.startsWith('tictactoe') && 
            [room.game.playerX, room.game.playerO].includes(senderId)
        )) {
            await sock.sendMessage(chatId, { 
                text: banglish ? '❌ Tumi ekhono ekta game-e acho. Ber hote *surrender* lekho.' : '❌ তুমি এখনো একটি গেমে আছো। বের হতে *surrender* লেখো।' 
            });
            return;
        }

        // Look for existing room
        let room = Object.values(games).find(room => 
            room.state === 'WAITING' && 
            (text ? room.name === text : true)
        );

        if (room) {
            // Join existing room
            room.o = chatId;
            room.game.playerO = senderId;
            room.state = 'PLAYING';

            const arr = room.game.render().map(v => ({
                'X': '❎',
                'O': '⭕',
                '1': '1️⃣',
                '2': '2️⃣',
                '3': '3️⃣',
                '4': '4️⃣',
                '5': '5️⃣',
                '6': '6️⃣',
                '7': '7️⃣',
                '8': '8️⃣',
                '9': '9️⃣',
            }[v]));

            const turnLabel = await formatUserLabel(sock, room.game.currentTurn, { chatId });

            room.mode = banglish ? 'banglish' : (room.mode || 'bangla');
            const str = room.mode === 'banglish'
                ? `\n🎮 *TicTacToe Game Shuru!*\n\n${turnLabel.label}-er chaler opekkha...\n\n${arr.slice(0, 3).join('')}\n${arr.slice(3, 6).join('')}\n${arr.slice(6).join('')}\n\n• 1-9 number likhe chal dao\n• Chhere dite *surrender* lekho\n`
                : `\n🎮 *TicTacToe গেম শুরু!*\n\n${turnLabel.label}-এর চালের অপেক্ষা...\n\n${arr.slice(0, 3).join('')}\n${arr.slice(3, 6).join('')}\n${arr.slice(6).join('')}\n\n• 1-9 নম্বর লিখে চাল দাও\n• ছেড়ে দিতে *surrender* লেখো\n`;

            // Send message only once to the group
            await sock.sendMessage(chatId, { 
                text: str,
                mentions: [...new Set([...turnLabel.mentions, room.game.playerX, room.game.playerO])]
            });

        } else {
            // Create new room
            room = {
                id: 'tictactoe-' + (+new Date),
                x: chatId,
                o: '',
                game: new TicTacToe(senderId, 'o'),
                state: 'WAITING'
            };

            if (text) room.name = text;
            room.mode = banglish ? 'banglish' : 'bangla';

            await sock.sendMessage(chatId, { 
                text: banglish ? `⏳ *Protippokkher opekkhay*\nJog dite *.ttt* lekho!` : `⏳ *প্রতিপক্ষের অপেক্ষায়*\nযোগ দিতে *.ttt* লেখো!`
            });

            games[room.id] = room;
        }

    } catch (error) {
        console.error('Error in tictactoe command:', error);
        await sock.sendMessage(chatId, { 
            text: '❌ গেম শুরু করা যায়নি। আবার চেষ্টা করুন।' 
        });
    }
}

async function handleTicTacToeMove(sock, chatId, senderId, text) {
    try {
        // Find player's game
        const room = Object.values(games).find(room => 
            room.id.startsWith('tictactoe') && 
            [room.game.playerX, room.game.playerO].includes(senderId) && 
            room.state === 'PLAYING'
        );

        if (!room) return false;

        const isSurrender = /^(surrender|give up)$/i.test(text);
        
        if (!isSurrender && !/^[1-9]$/.test(text)) return false;

        // Allow surrender at any time, not just during player's turn
        if (senderId !== room.game.currentTurn && !isSurrender) {
            await sock.sendMessage(chatId, { 
                text: '❌ এখন আপনার চাল নয়!' 
            });
            return true;
        }

        let ok = isSurrender ? true : room.game.turn(
            senderId === room.game.playerO,
            parseInt(text) - 1
        );

        if (!ok) {
            await sock.sendMessage(chatId, { 
                text: '❌ ভুল চাল! এই ঘরটি আগে থেকেই নেওয়া হয়েছে।' 
            });
            return true;
        }

        let winner = room.game.winner;
        let isTie = room.game.turns === 9;

        const arr = room.game.render().map(v => ({
            'X': '❎',
            'O': '⭕',
            '1': '1️⃣',
            '2': '2️⃣',
            '3': '3️⃣',
            '4': '4️⃣',
            '5': '5️⃣',
            '6': '6️⃣',
            '7': '7️⃣',
            '8': '8️⃣',
            '9': '9️⃣',
        }[v]));

        if (isSurrender) {
            // Set the winner to the opponent of the surrendering player
            winner = senderId === room.game.playerX ? room.game.playerO : room.game.playerX;
            
            const [senderLabel, winnerLabel] = await Promise.all([
                formatUserLabel(sock, senderId, { chatId }),
                formatUserLabel(sock, winner, { chatId })
            ]);

            // Send a surrender message
            await sock.sendMessage(chatId, { 
                text: `🏳️ ${senderLabel.label} খেলা ছেড়ে দিয়েছে! ${winnerLabel.label} গেমে জয়ী হয়েছে!`,
                mentions: [...new Set([...senderLabel.mentions, ...winnerLabel.mentions])]
            });
            
            // Delete the game immediately after surrender
            delete games[room.id];
            return true;
        }

        const [xLabel, oLabel, statusLabel] = await Promise.all([
            formatUserLabel(sock, room.game.playerX, { chatId }),
            formatUserLabel(sock, room.game.playerO, { chatId }),
            formatUserLabel(sock, winner || room.game.currentTurn, { chatId })
        ]);

        let gameStatus;
        if (winner) {
            gameStatus = `🎉 ${statusLabel.label} গেমে জয়ী হয়েছে!`;
        } else if (isTie) {
            gameStatus = room.mode === 'banglish' ? '🤝 Game draw hoye geche!' : '🤝 গেম ড্র হয়ে গেছে!';
        } else {
            gameStatus = room.mode === 'banglish' ? `🎲 Chal: ${statusLabel.label}` : `🎲 চাল: ${statusLabel.label}`;
        }

        const str = `\n🎮 *TicTacToe*\n\n${gameStatus}\n\n${arr.slice(0, 3).join('')}\n${arr.slice(3, 6).join('')}\n${arr.slice(6).join('')}\n\n▢ ❎: ${xLabel.label}\n▢ ⭕: ${oLabel.label}\n\n${!winner && !isTie ? (room.mode === 'banglish' ? '• 1-9 number likhe chal dao\n• Chhere dite *surrender* lekho' : '• 1-9 নম্বর লিখে চাল দাও\n• ছেড়ে দিতে *surrender* লেখো') : ''}\n`;

        const mentions = [...new Set([
            ...xLabel.mentions,
            ...oLabel.mentions,
            ...statusLabel.mentions
        ])];

        await sock.sendMessage(room.x, { 
            text: str,
            mentions: mentions
        });

        if (room.x !== room.o) {
            await sock.sendMessage(room.o, { 
                text: str,
                mentions: mentions
            });
        }

        if (winner || isTie) {
            delete games[room.id];
        }
        return true;
    } catch (error) {
        console.error('Error in tictactoe move:', error);
    }
}

module.exports = {
    tictactoeCommand,
    handleTicTacToeMove
};
