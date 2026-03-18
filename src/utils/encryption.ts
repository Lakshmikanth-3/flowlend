import * as crypto from "crypto";

/**
 * encryption.ts
 * -------------
 * AES-256-GCM encrypt / decrypt utility for borrower mnemonic storage.
 *
 * The 32-byte encryption key MUST be set in .env as a 64-char hex string:
 *   MNEMONIC_ENCRYPTION_KEY=<hex>
 *
 * Generate a new key:
 *   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
 *
 * Mnemonics are NEVER stored in plain-text anywhere after this wrapper is used.
 */

function getKey(): Buffer {
  const keyHex = process.env.MNEMONIC_ENCRYPTION_KEY;
  if (!keyHex || keyHex.length !== 64) {
    throw new Error(
      "[Encryption] MNEMONIC_ENCRYPTION_KEY must be a 64-character hex string in .env.\n" +
      "Generate one: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\""
    );
  }
  return Buffer.from(keyHex, "hex");
}

/**
 * Encrypt a plaintext mnemonic with AES-256-GCM.
 * Returns a colon-separated string: iv:authTag:ciphertext (all hex-encoded).
 */
export function encryptMnemonic(mnemonic: string): string {
  const iv = crypto.randomBytes(16);
  const key = getKey();
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(mnemonic, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [iv.toString("hex"), tag.toString("hex"), encrypted.toString("hex")].join(":");
}

/**
 * Decrypt a stored mnemonic that was encrypted by encryptMnemonic().
 * Throws if the key is wrong or the ciphertext is tampered.
 */
export function decryptMnemonic(stored: string): string {
  const parts = stored.split(":");
  if (parts.length !== 3) {
    throw new Error("[Encryption] Invalid stored format. Expected iv:tag:ciphertext");
  }
  const [ivHex, tagHex, encHex] = parts;
  const key = getKey();
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivHex, "hex")
  );
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encHex, "hex")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

/**
 * Returns true if the stored string looks like an encrypted mnemonic.
 * Used to detect plain-text mnemonics in old data so they can be re-encrypted.
 */
export function isEncrypted(stored: string): boolean {
  const parts = stored.split(":");
  return (
    parts.length === 3 &&
    parts[0].length === 32 &&   // 16-byte iv = 32 hex chars
    parts[1].length === 32      // 16-byte auth tag = 32 hex chars
  );
}
