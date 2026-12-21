'use strict';
// Encrypted config backup: AES-256-GCM, key from scrypt(passphrase).
// The payload is config only (accounts + shared network + idle setting).
// Cookies, passwords and session data are never part of it.
const crypto = require('crypto');

const FORMAT = 'musemulti-backup';
const VERSION = 1;
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

function deriveKey(passphrase, salt) {
  return crypto.scryptSync(String(passphrase), salt, 32, SCRYPT);
}

function encryptConfig(payload, passphrase) {
  if (!passphrase || String(passphrase).length < 8) {
    throw new Error('Passphrase backup minimal 8 karakter.');
  }
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return JSON.stringify({
    format: FORMAT,
    version: VERSION,
    kdf: 'scrypt',
    cipher: 'aes-256-gcm',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  }, null, 2);
}

function decryptConfig(blob, passphrase) {
  let parsed;
  try { parsed = JSON.parse(String(blob)); } catch (_) { throw new Error('File backup tidak valid (bukan JSON).'); }
  if (!parsed || parsed.format !== FORMAT) throw new Error('File ini bukan backup MuseMulti.');
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      deriveKey(passphrase, Buffer.from(parsed.salt, 'base64')),
      Buffer.from(parsed.iv, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(parsed.data, 'base64')),
      decipher.final(),
    ]);
    return JSON.parse(plain.toString('utf8'));
  } catch (_) {
    throw new Error('Backup tidak bisa dibuka: passphrase salah atau file rusak.');
  }
}

module.exports = { encryptConfig, decryptConfig, FORMAT };
