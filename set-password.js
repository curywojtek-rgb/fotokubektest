'use strict';
/*
 * Zmiana hasła konta admina:
 *   node set-password.js <login> <nowe-hasło>
 * Przykład:
 *   node set-password.js wojtula NoweHaslo123!
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const file = path.join(__dirname, 'data', 'users.json');
const [, , username, password] = process.argv;

if (!username || !password) {
  console.log('Użycie: node set-password.js <login> <nowe-hasło>');
  process.exit(1);
}
if (!fs.existsSync(file)) {
  console.log('Brak pliku data/users.json – uruchom najpierw serwer (node server.js), a potem zmień hasło.');
  process.exit(1);
}

const users = JSON.parse(fs.readFileSync(file, 'utf8'));
const user = users.find((u) => u.username === username);
if (!user) {
  console.log(`Brak konta „${username}”. Dostępne konta: ${users.map((u) => u.username).join(', ')}`);
  process.exit(1);
}

const salt = crypto.randomBytes(16).toString('hex');
user.salt = salt;
user.hash = crypto.scryptSync(password, salt, 32).toString('hex');
fs.writeFileSync(file, JSON.stringify(users, null, 2));

console.log(`Hasło zmienione dla konta „${username}” (${user.role}).`);
