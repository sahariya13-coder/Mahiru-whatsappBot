const TicTacToe = require('../lib/tictactoe');
const { formatUserLabel } = require('../lib/displayName');

// Store games globally
const games = {};

async function tictactoeCommand(sock, chatId, senderId, text) {
    try {
        // Check if player is already in a game
        if (Object.values(games).find(room => 
            room.id.startsWith('tictactoe') && 
            [room.game.playerX, room.game.playerO].includes(senderId)
        )) {
            await sock.sendMessage(chatId, { 
                text: '❌ আপনি এখনো একটি গেমে আছেন। বের হতে *surrender* লিখুন।' 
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

            const str = `
🎮 *TicTacToe Game Started!*

Waiting for ${turnLabel.label} to play...

${arr.slice(0, 3).join('')}
${arr.slice(3, 6).join('')}
${arr.slice(6).join('')}

▢ *Room ID:* ${room.id}
▢ *Rules:*
• Make 3 rows of symbols vertically, horizontally or diagonally to win
• Type a number (1-9) to place your symbol
• Type *surrender* to give up
`;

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

            await sock.sendMessage(chatId, { 
                text: `⏳ *প্রতিপক্ষের অপেক্ষায়*\nযোগ দিতে *.ttt ${text || ''}* লিখুন!`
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

        if (!room) return;

        const isSurrender = /^(surrender|give up)$/i.test(text);
        
        if (!isSurrender && !/^[1-9]$/.test(text)) return;

        // Allow surrender at any time, not just during player's turn
        if (senderId !== room.game.currentTurn && !isSurrender) {
            await sock.sendMessage(chatId, { 
                text: '❌ এখন আপনার চাল নয়!' 
            });
            return;
        }

        let ok = isSurrender ? true : room.game.turn(
            senderId === room.game.playerO,
            parseInt(text) - 1
        );

        if (!ok) {
            await sock.sendMessage(chatId, { 
                text: '❌ ভুল চাল! এই ঘরটি আগে থেকেই নেওয়া হয়েছে।' 
            });
            return;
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
            return;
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
            gameStatus = `🤝 Game ended in a draw!`;
        } else {
            gameStatus = `🎲 Turn: ${statusLabel.label} (${senderId === room.game.playerX ? '❎' : '⭕'})`;
        }

        const str = `
🎮 *TicTacToe Game*

${gameStatus}

${arr.slice(0, 3).join('')}
${arr.slice(3, 6).join('')}
${arr.slice(6).join('')}

▢ Player ❎: ${xLabel.label}
▢ Player ⭕: ${oLabel.label}

${!winner && !isTie ? '• Type a number (1-9) to make your move\n• Type *surrender* to give up' : ''}
`;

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

    } catch (error) {
        console.error('Error in tictactoe move:', error);
    }
}

module.exports = {
    tictactoeCommand,
    handleTicTacToeMove
};
