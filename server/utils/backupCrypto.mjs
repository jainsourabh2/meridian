import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);
const SCRYPT_OPTS_V1 = { N: 16384, r: 8, p: 1 };
const SCRYPT_OPTS_V2 = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const V2_AAD = Buffer.from('meridian-encrypted-backup:v2:scrypt:aes-256-gcm', 'utf8');
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const KEY_LEN = 32;

const MAX_CIPHERTEXT_B64 = 16 * 1024 * 1024;

async function encryptBackup(payloadObj, passphrase) {
  if (payloadObj === undefined) {
    throw new Error('Backup payload is required');
  }
  if (typeof passphrase !== 'string' || passphrase.length < 8 || passphrase.length > 256) {
    throw new Error('Passphrase must be 8 to 256 characters');
  }
  const pass = passphrase;
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = await scryptAsync(pass, salt, KEY_LEN, SCRYPT_OPTS_V2);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_LEN });
  cipher.setAAD(V2_AAD);
  const serialized = JSON.stringify(payloadObj);
  if (typeof serialized !== 'string') {
    throw new Error('Backup payload must be JSON-serializable');
  }
  const plaintext = Buffer.from(serialized, 'utf-8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    format: 'meridian-encrypted-backup',
    version: 2,
    kdf: 'scrypt',
    cipher: 'aes-256-gcm',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  };
}

async function decryptBackup(envelope, passphrase) {
  if (typeof passphrase !== 'string' || !passphrase || passphrase.length > 256) {
    throw new Error('Invalid passphrase');
  }
  const pass = passphrase;
  if (
    !envelope ||
    typeof envelope !== 'object' ||
    Array.isArray(envelope) ||
    envelope.format !== 'meridian-encrypted-backup' ||
    (envelope.version !== 1 && envelope.version !== 2)
  ) {
    throw new Error('Invalid backup file format');
  }
  if (envelope.kdf !== 'scrypt' || envelope.cipher !== 'aes-256-gcm') {
    throw new Error('Unsupported backup cipher');
  }
  if (
    typeof envelope.salt !== 'string' ||
    typeof envelope.iv !== 'string' ||
    typeof envelope.tag !== 'string' ||
    typeof envelope.data !== 'string' ||
    envelope.salt.length > 64 ||
    envelope.iv.length > 64 ||
    envelope.tag.length > 64 ||
    envelope.data.length > MAX_CIPHERTEXT_B64
  ) {
    throw new Error('Malformed backup parameters');
  }
  const salt = Buffer.from(envelope.salt, 'base64');
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const data = Buffer.from(envelope.data, 'base64');
  if (salt.length !== SALT_LEN || iv.length !== IV_LEN || tag.length !== TAG_LEN || data.length === 0) {
    throw new Error('Malformed backup parameters');
  }
  const scryptOpts = envelope.version === 2 ? SCRYPT_OPTS_V2 : SCRYPT_OPTS_V1;
  const key = await scryptAsync(pass, salt, KEY_LEN, scryptOpts);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_LEN });
  if (envelope.version === 2) decipher.setAAD(V2_AAD);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf-8');
  try {
    const parsed = JSON.parse(plain, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Corrupted backup payload');
    }
    return parsed;
  } catch {
    throw new Error('Corrupted backup payload');
  }
}

export { encryptBackup, decryptBackup };
