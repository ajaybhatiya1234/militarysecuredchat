/* ============================================
   crypto.js — Web Crypto API utilities
   ============================================
   Provides AES-256-GCM encryption, PBKDF2 key
   derivation, SHA-256 fingerprints, and image
   compression helpers. No external dependencies.
   ============================================ */

/** Convert an ArrayBuffer to a base64 string. */
export function arrayBufferToBase64(buf) {
    const bytes = new Uint8Array(buf);
    let binary = '';
    // Chunk to avoid call stack limits on large buffers
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        const chunk = bytes.subarray(i, i + chunkSize);
        binary += String.fromCharCode.apply(null, chunk);
    }
    return btoa(binary);
}

/** Convert a base64 string to an ArrayBuffer. */
export function base64ToArrayBuffer(b64) {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
}

/** Convert a base64 string to a Uint8Array. */
export function base64ToBytes(b64) {
    return new Uint8Array(base64ToArrayBuffer(b64));
}

/** Convert a Uint8Array to a base64 string. */
export function bytesToBase64(bytes) {
    return arrayBufferToBase64(bytes.buffer);
}

/**
 * Derive an AES-256-GCM CryptoKey from a password and a "room id"
 * using PBKDF2 with SHA-256 (100 000 iterations).
 * The salt is deterministic from the room id so that two users with
 * the same (room, password) derive the same key.
 */
export async function deriveRoomKey(password, roomId) {
    if (!password || !roomId) {
        throw new Error('Password and room id are required');
    }
    const enc = new TextEncoder();
    const salt = enc.encode('CIPHER-E2EE::' + roomId + '::v2');

    const keyMaterial = await crypto.subtle.importKey(
        'raw',
        enc.encode(password),
        'PBKDF2',
        false,
        ['deriveKey']
    );

    return crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
        keyMaterial,
        { name: 'AES-GCM', length: 256 },
        true, // extractable so we can compute a fingerprint
        ['encrypt', 'decrypt']
    );
}

/**
 * Encrypt a plaintext string with AES-256-GCM.
 * Returns { ciphertext, iv } both as base64 strings.
 * Each call generates a fresh random 12-byte IV.
 */
export async function encryptString(plaintext, key) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(plaintext);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
    return {
        ciphertext: arrayBufferToBase64(ct),
        iv: bytesToBase64(iv),
    };
}

/**
 * Decrypt an AES-256-GCM ciphertext back to a plaintext string.
 * Throws if the key is wrong (authentication tag mismatch).
 */
export async function decryptString(ciphertextB64, ivB64, key) {
    const ct = base64ToArrayBuffer(ciphertextB64);
    const iv = base64ToBytes(ivB64);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return new TextDecoder().decode(pt);
}

/**
 * Encrypt raw bytes (Uint8Array / ArrayBuffer) — used for media files.
 * Returns { ciphertext, iv } both as base64.
 */
export async function encryptBytes(data, key) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
    return {
        ciphertext: arrayBufferToBase64(ct),
        iv: bytesToBase64(iv),
    };
}

/**
 * Decrypt raw bytes — returns an ArrayBuffer.
 */
export async function decryptBytes(ciphertextB64, ivB64, key) {
    const ct = base64ToArrayBuffer(ciphertextB64);
    const iv = base64ToBytes(ivB64);
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
}

/** SHA-256 hash of a string, returned as a hex digest. */
export async function sha256Hex(text) {
    const bytes = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
}

/**
 * Compute a human-friendly fingerprint of a key.
 * Returns 8 bytes formatted as `xx:xx:xx:xx:xx:xx:xx:xx`.
 */
export async function getKeyFingerprint(key) {
    const raw = await crypto.subtle.exportKey('raw', key);
    const digest = await crypto.subtle.digest('SHA-256', raw);
    return Array.from(new Uint8Array(digest).slice(0, 8))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join(':');
}

/**
 * Compute a deterministic 6-char verification code from (password, roomId).
 * Used so two users with the same secret can compare codes out-of-band.
 */
export async function getVerificationCode(password, roomId) {
    const enc = new TextEncoder();
    const salt = enc.encode('CIPHER-VERIFY::' + roomId + '::v2');

    const keyMaterial = await crypto.subtle.importKey(
        'raw',
        enc.encode(password),
        'PBKDF2',
        false,
        ['deriveBits']
    );

    const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
        keyMaterial,
        24
    );

    return Array.from(new Uint8Array(bits))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase()
        .slice(0, 6);
}

/**
 * Derive a PeerJS-compatible peer-id from the room + password.
 * The id is deterministic — two users with the same (room, password)
 * compute the same id, so they can find each other.
 */
export async function getPeerId(roomId, password) {
    const hex = await sha256Hex('CIPHER-PEER::' + roomId + '::' + password);
    // PeerJS peer ids allow letters, digits, hyphens, underscores.
    return 'cipher-' + hex.substring(0, 24);
}

/* ============================================
   Image / Media helpers
   ============================================ */

/**
 * Read a File / Blob and produce a downscaled JPEG via canvas.
 * Returns { blob, dataUrl, width, height, size }.
 * Max dimension is clamped to `maxSide` px (default 1280).
 */
export async function compressImage(file, maxSide = 1280, quality = 0.82) {
    if (!file.type.startsWith('image/')) {
        throw new Error('compressImage: not an image file');
    }

    const bitmap = await createImageBitmap(file);
    let { width, height } = bitmap;

    // Compute target dimensions preserving aspect ratio
    if (width > maxSide || height > maxSide) {
        if (width > height) {
            height = Math.round((height * maxSide) / width);
            width = maxSide;
        } else {
            width = Math.round((width * maxSide) / height);
            height = maxSide;
        }
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();

    const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', quality)
    );
    if (!blob) throw new Error('Image compression failed');

    const dataUrl = await blobToDataUrl(blob);
    return {
        blob,
        dataUrl,
        width,
        height,
        size: blob.size,
        mimeType: 'image/jpeg',
    };
}

/** Convert a Blob to a base64 data URL (without the `data:...;base64,` prefix returns just b64). */
export function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

/** Convert a base64 data URL back to a Blob. */
export function dataUrlToBlob(dataUrl) {
    const [meta, b64] = dataUrl.split(',');
    const mimeMatch = meta.match(/data:(.*?);base64/);
    const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
    const bytes = base64ToBytes(b64);
    return new Blob([bytes], { type: mime });
}

/** Convert a Blob to an ArrayBuffer. */
export function blobToArrayBuffer(blob) {
    return blob.arrayBuffer();
}

/** Create an Object URL for a Blob and track it for later cleanup. */
const _objectUrls = new Set();
export function createObjectUrl(blob) {
    const url = URL.createObjectURL(blob);
    _objectUrls.add(url);
    return url;
}
export function revokeObjectUrl(url) {
    if (_objectUrls.has(url)) {
        URL.revokeObjectURL(url);
        _objectUrls.delete(url);
    }
}

/* ============================================
   Crypto-secure random ID
   ============================================ */
export function randomId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    // Fallback (very old browsers)
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
