import sodium from "libsodium-wrappers-sumo";
import {
  base64ToBytes,
  bytesToBase64,
  CRYPTO_PARAMS,
  decryptJSON,
  encryptJSON,
  exportKeyRaw,
  importKeyRaw,
  randomBytes,
} from "@/lib/crypto";
import type { EncryptedVault, Vault } from "@/types";

const PIN_STORAGE_KEY = "vault_pin";
const MAX_PIN_FAILURES = 5;
// These Argon2id parameters are part of the version 1 PIN record format.
const PIN_OPS_LIMIT = 2;
const PIN_MEMORY_LIMIT = 64 * 1024 * 1024;

interface StoredPin {
  version: 1;
  vaultSalt: string;
  salt: string;
  iv: string;
  ciphertext: string;
  failures: number;
}

export async function readPin(vaultSalt: string): Promise<StoredPin | null> {
  const { [PIN_STORAGE_KEY]: pin } = await chrome.storage.local.get(PIN_STORAGE_KEY);
  if (!pin || pin.version !== 1 || pin.vaultSalt !== vaultSalt) return null;
  return pin;
}

async function storePin(pin: StoredPin): Promise<void> {
  await chrome.storage.local.set({ [PIN_STORAGE_KEY]: pin });
}

export async function removePin(): Promise<void> {
  await chrome.storage.local.remove(PIN_STORAGE_KEY);
}

async function derivePinKey(pin: string, salt: Uint8Array): Promise<CryptoKey> {
  await sodium.ready;
  const rawKey = sodium.crypto_pwhash(
    32,
    pin,
    salt,
    PIN_OPS_LIMIT,
    PIN_MEMORY_LIMIT,
    sodium.crypto_pwhash_ALG_ARGON2ID13,
  );
  try {
    return await importKeyRaw(rawKey);
  } finally {
    rawKey.fill(0);
  }
}

export async function setPin(pin: string, vaultSalt: string, vaultKey: CryptoKey): Promise<void> {
  const salt = randomBytes(CRYPTO_PARAMS.SALT_BYTES);
  const pinKey = await derivePinKey(pin, salt);
  const rawVaultKey = await exportKeyRaw(vaultKey);
  try {
    const wrapped = await encryptJSON(bytesToBase64(rawVaultKey), pinKey);
    await storePin({ version: 1, vaultSalt, salt: bytesToBase64(salt), ...wrapped, failures: 0 });
  } finally {
    rawVaultKey.fill(0);
  }
}

export async function unlockVaultWithPin(
  pin: string,
  encrypted: EncryptedVault,
  record: StoredPin,
): Promise<{ ok: true; key: CryptoKey; vault: Vault } | { ok: false; error: string }> {
  const pinKey = await derivePinKey(pin, base64ToBytes(record.salt));
  let wrappedKey: string;
  try {
    wrappedKey = await decryptJSON<string>(record.iv, record.ciphertext, pinKey);
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "OperationError")) throw error;
    const failures = record.failures + 1;
    if (failures >= MAX_PIN_FAILURES) {
      await removePin();
      return {
        ok: false,
        error: "PIN removed after five incorrect attempts. Use your master password.",
      };
    }
    await storePin({ ...record, failures });
    return { ok: false, error: "Incorrect PIN." };
  }

  const rawKey = base64ToBytes(wrappedKey);
  try {
    const key = await importKeyRaw(rawKey);
    const vault = await decryptJSON<Vault>(encrypted.iv, encrypted.ciphertext, key);
    if (record.failures > 0) await storePin({ ...record, failures: 0 });
    return { ok: true, key, vault };
  } finally {
    rawKey.fill(0);
  }
}
