/* ============================================
   app.js — CIPHER chat application (main entry)
   ============================================
   Orchestrates crypto, network, storage and UI.
   No build step needed — drop on Netlify / GitHub
   Pages and you're done.
   ============================================ */

import {
    deriveRoomKey,
    encryptString,
    decryptString,
    encryptBytes,
    decryptBytes,
    getKeyFingerprint,
    getVerificationCode,
    compressImage,
    blobToDataUrl,
    dataUrlToBlob,
    arrayBufferToBase64,
    base64ToArrayBuffer,
    bytesToBase64,
    base64ToBytes,
    randomId,
    createObjectUrl,
    revokeObjectUrl,
} from './crypto.js';

import { messageStore } from './storage.js';
import { Network } from './network.js';

/* ============================================
   Constants
   ============================================ */
const CHUNK_SIZE = 16 * 1024; // 16 KB per chunk for media transfer
const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB hard cap
const MAX_IMAGE_DIM = 1280;            // resize images to at most 1280 px on the long side
const TYPING_THROTTLE_MS = 800;

/* ============================================
   App state
   ============================================ */
const state = {
    userId: randomId(),
    username: null,
    roomId: null,
    roomKey: null,
    fingerprint: null,
    verifyCode: null,
    network: null,
    sessionStart: null,
    autoDestruct: false,
    destructTimer: 30,
    encryptedCount: 0,
    typingTimers: new Map(),
    lastTypingSent: 0,
    // Track messages we've seen to dedupe (peerId + messageId)
    seenMessages: new Set(),
    // Pending media transfers (incoming)
    incomingMedia: new Map(), // messageId -> { meta, chunks: [], received: 0 }
    outgoingMedia: null,      // active outgoing transfer state
};

/* ============================================
   DOM helpers
   ============================================ */
const $ = (id) => document.getElementById(id);

/* ============================================
   Screen management
   ============================================ */
function showScreen(name) {
    if (name === 'chat') {
        $('loginScreen').style.display = 'none';
        $('chatScreen').classList.add('active');
        $('chatScreen').setAttribute('aria-hidden', 'false');
    } else {
        $('loginScreen').style.display = 'flex';
        $('chatScreen').classList.remove('active');
        $('chatScreen').setAttribute('aria-hidden', 'true');
    }
}

/* ============================================
   Toast notifications
   ============================================ */
function showToast(message, type = 'info', timeout = 3500) {
    const icons = {
        success: 'check-circle',
        error: 'circle-exclamation',
        warning: 'triangle-exclamation',
        info: 'circle-info',
    };
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.innerHTML = `<i class="fas fa-${icons[type] || icons.info}"></i><span>${escapeHtml(message)}</span>`;
    $('toastContainer').appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
        el.classList.remove('show');
        setTimeout(() => el.remove(), 300);
    }, timeout);
}

/* ============================================
   Audit log
   ============================================ */
function addAudit(text, type = 'info') {
    const icons = { success: 'check', warning: 'exclamation', error: 'times', info: 'info' };
    const now = new Date().toLocaleTimeString('en-US', { hour12: false });
    const entry = document.createElement('div');
    entry.className = `audit-entry ${type}`;
    entry.innerHTML = `
        <i class="fas fa-${icons[type]}"></i>
        <div class="audit-text">
            <div>${escapeHtml(text)}</div>
            <div class="audit-time">${now}</div>
        </div>`;
    const log = $('auditLog');
    if (log.firstChild) log.insertBefore(entry, log.firstChild);
    else log.appendChild(entry);
    // Cap log size
    while (log.children.length > 100) log.removeChild(log.lastChild);
}

/* ============================================
   Escape HTML to prevent XSS in messages
   ============================================ */
function escapeHtml(str) {
    if (str == null) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** Generate a deterministic-ish avatar color from a name. */
function avatarColor(name) {
    let h = 0;
    for (let i = 0; i < name.length; i++) h = name.charCodeAt(i) + ((h << 5) - h);
    return `hsl(${Math.abs(h) % 360}, 65%, 45%)`;
}

/* ============================================
   System messages (chat-area)
   ============================================ */
function addSystemMsg(text, icon = 'circle-info') {
    const d = document.createElement('div');
    d.className = 'system-msg';
    d.innerHTML = `<i class="fas fa-${icon}"></i> ${escapeHtml(text)}`;
    $('messagesArea').appendChild(d);
    scrollToBottom();
}

/* ============================================
   Render a chat message
   ============================================ */
function renderMessage({
    messageId,
    userId,
    username,
    text,
    timestamp,
    autoDestruct,
    destructTimer,
    sent,
    media, // { kind, filename, size, mimeType, dataUrl?, blobUrl? }
}) {
    const messagesArea = $('messagesArea');
    const empty = messagesArea.querySelector('.empty-state');
    if (empty) empty.remove();

    const isSent = sent;
    const d = document.createElement('div');
    d.className = `chat-msg ${isSent ? 'sent' : 'received'}`;
    d.id = `msg-${messageId}`;

    let mediaHtml = '';
    if (media) {
        if (media.kind === 'image' && (media.dataUrl || media.blobUrl)) {
            const url = media.dataUrl || media.blobUrl;
            mediaHtml = `<div class="msg-text"><img src="${url}" alt="${escapeHtml(media.filename || 'image')}" loading="lazy" data-view="image"></div>`;
        } else if (media.kind === 'video' && media.blobUrl) {
            mediaHtml = `<div class="msg-text"><video src="${media.blobUrl}" controls preload="metadata"></video></div>`;
        } else if (media.kind === 'audio' && media.blobUrl) {
            mediaHtml = `<div class="msg-text"><audio src="${media.blobUrl}" controls preload="metadata"></audio></div>`;
        } else {
            const sizeKb = media.size ? (media.size / 1024).toFixed(1) + ' KB' : '';
            mediaHtml = `
                <div class="msg-text">
                    <div class="msg-attachment" data-view="file" data-id="${messageId}">
                        <i class="fas fa-file"></i>
                        <div class="att-info">
                            <div class="att-name">${escapeHtml(media.filename || 'file')}</div>
                            <div class="att-size">${sizeKb}</div>
                        </div>
                        <i class="fas fa-download"></i>
                    </div>
                </div>`;
        }
    }

    const textHtml = text ? `<div class="msg-text">${escapeHtml(text)}</div>` : '';

    d.innerHTML = `
        ${!isSent ? `<div class="msg-sender">${escapeHtml(username || 'Unknown')}</div>` : ''}
        ${mediaHtml}
        ${textHtml}
        <div class="msg-time">
            <span>${new Date(timestamp).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}</span>
            <i class="fas fa-lock e2e-lock" title="End-to-end encrypted"></i>
        </div>`;

    if (autoDestruct && destructTimer > 0) {
        const bar = document.createElement('div');
        bar.className = 'destruct-bar';
        bar.style.animationDuration = destructTimer + 's';
        d.appendChild(bar);
        setTimeout(() => destroyMessage(messageId), destructTimer * 1000);
    }

    messagesArea.appendChild(d);
    scrollToBottom();
    updateMsgCount();
}

/* ============================================
   Scroll / counts
   ============================================ */
function scrollToBottom() {
    const m = $('messagesArea');
    m.scrollTop = m.scrollHeight;
}

function updateMsgCount() {
    const count = $('messagesArea').querySelectorAll('.chat-msg').length;
    $('msgCount').textContent = `${count} message${count !== 1 ? 's' : ''}`;
}

/* ============================================
   Destroy a message (auto-destruct)
   ============================================ */
function destroyMessage(messageId, broadcast = true) {
    const el = document.getElementById(`msg-${messageId}`);
    if (!el) return;
    el.style.transition = 'opacity .4s, transform .4s';
    el.style.opacity = '0';
    el.style.transform = 'scale(0.9)';

    // Revoke any object URL we created for this message
    const blobUrl = el.querySelector('img, video, audio')?.src;
    if (blobUrl && blobUrl.startsWith('blob:')) revokeObjectUrl(blobUrl);

    setTimeout(() => {
        const destroyed = document.createElement('div');
        destroyed.className = 'msg-destroyed';
        destroyed.innerHTML = '<i class="fas fa-fire"></i> Message auto-destroyed';
        el.replaceWith(destroyed);
        updateMsgCount();
    }, 400);

    if (broadcast && state.network) {
        state.network.broadcast({
            type: 'destroy',
            messageId,
            from: state.userId,
            senderId: state.userId,
        });
    }

    // Remove from local storage
    messageStore.delete(messageId).catch(() => {});

    addAudit('Message auto-destroyed', 'warning');
}

/* ============================================
   Participants list
   ============================================ */
function updateParticipants() {
    const list = $('participantList');
    list.innerHTML = '';

    // Self + number of verified peers
    const peerCount = state.network?.peers
        ? Array.from(state.network.peers.values()).filter(p => p.verified).length
        : 0;
    const totalCount = 1 + peerCount;
    $('participantCount').textContent = totalCount;

    // Self
    const selfDiv = document.createElement('div');
    selfDiv.className = 'participant-item';
    selfDiv.innerHTML = `
        <div class="participant-avatar" style="background:${avatarColor(state.username)}">${escapeHtml(state.username[0].toUpperCase())}</div>
        <span class="participant-name">${escapeHtml(state.username)} (you)</span>
        <span class="participant-verified"><i class="fas fa-check-circle" title="You"></i></span>`;
    list.appendChild(selfDiv);

    // Others (verified only)
    if (state.network) {
        for (const [, info] of state.network.peers) {
            if (!info.verified) continue;
            const d = document.createElement('div');
            d.className = 'participant-item';
            d.innerHTML = `
                <div class="participant-avatar" style="background:${avatarColor(info.username)}">${escapeHtml(info.username[0].toUpperCase())}</div>
                <span class="participant-name">${escapeHtml(info.username)}</span>
                <span class="participant-verified"><i class="fas fa-check-circle" title="Verified"></i></span>`;
            list.appendChild(d);
        }
    }
}

/* ============================================
   Connection status indicator
   ============================================ */
function setConnectionStatus(status, detail = '') {
    const el = $('connStatus');
    switch (status) {
        case 'connecting':
            el.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> Connecting…';
            break;
        case 'host':
            el.innerHTML = '<i class="fas fa-crown"></i> Host (you)';
            break;
        case 'connected-as-guest':
            el.innerHTML = '<i class="fas fa-link"></i> Connected';
            break;
        case 'disconnected':
            el.innerHTML = '<i class="fas fa-triangle-exclamation" style="color:var(--warning)"></i> Reconnecting…';
            break;
        case 'broker-offline':
            el.innerHTML = '<i class="fas fa-circle-xmark" style="color:var(--danger)"></i> Local-only mode';
            break;
        case 'closed':
            el.innerHTML = '<i class="fas fa-circle-xmark" style="color:var(--danger)"></i> Closed';
            break;
        default:
            el.innerHTML = `<i class="fas fa-circle-info"></i> ${escapeHtml(status)}`;
    }
    $('myPeerId').textContent = detail || state.network?.peer?.id || '—';
    $('myRole').textContent =
        state.network?.role === 'host' ? 'Host'
        : state.network?.role === 'guest' ? 'Guest'
        : state.network?.role || '—';
}

/* ============================================
   Room entry / leave
   ============================================ */
async function enterRoom(password) {
    const username = $('usernameInput').value.trim();
    const roomId = $('roomInput').value.trim().toLowerCase();

    if (!username) { showToast('Enter a username', 'warning'); return; }
    if (username.length < 2) { showToast('Username must be at least 2 characters', 'warning'); return; }
    if (!roomId) { showToast('Enter a room name', 'warning'); return; }
    if (!/^[a-z0-9_-]{2,32}$/.test(roomId)) {
        showToast('Room name must be 2–32 chars: letters, numbers, _ or -', 'warning');
        return;
    }
    if (password.length < 4) { showToast('Password must be at least 4 characters', 'warning'); return; }

    const enterBtn = $('enterBtn');
    enterBtn.disabled = true;
    enterBtn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i>&ensp;Connecting…';

    showToast('Deriving encryption key…', 'info');
    addAudit('Deriving AES-256 key from password…', 'info');

    try {
        // Derive key + metadata
        state.username = username;
        state.roomId = roomId;
        state.roomKey = await deriveRoomKey(password, roomId);
        state.fingerprint = await getKeyFingerprint(state.roomKey);
        state.verifyCode = await getVerificationCode(password, roomId);
        state.sessionStart = new Date();

        // Update UI immediately
        $('sidebarRoomName').textContent = roomId;
        $('chatRoomName').textContent = roomId;
        $('verifyCode').textContent = state.verifyCode;
        $('keyFingerprint').textContent = state.fingerprint;
        $('sessionStart').textContent = state.sessionStart.toLocaleString();
        $('encryptedCount').textContent = '0';
        $('messagesArea').innerHTML = '';

        addSystemMsg('Secure session initialized — all messages are end-to-end encrypted', 'shield-halved');
        addAudit('AES-256-GCM key derived successfully', 'success');
        addAudit('Room fingerprint: ' + state.fingerprint, 'info');

        // Load local history
        await loadLocalHistory(roomId);

        // Create + start network
        const network = new Network({
            roomId,
            password,
            roomKey: state.roomKey,
            userId: state.userId,
            username,
        });
        state.network = network;
        wireNetworkEvents(network);

        setConnectionStatus('connecting');

        // Start network but don't block UI
        network.start().catch((err) => {
            showToast('Network error: ' + err.message, 'error');
            addAudit('Network failed: ' + err.message, 'error');
            // If start failed before host was established, we still allow
            // same-browser tab communication via BroadcastChannel. The user
            // can choose to leave or stay.
        });

        showScreen('chat');
        stopParticles();
        msgInput.focus();
    } catch (e) {
        console.error(e);
        showToast('Failed to enter room: ' + e.message, 'error');
        addAudit('Entry failed: ' + e.message, 'error');
    } finally {
        enterBtn.disabled = false;
        enterBtn.innerHTML = '<i class="fas fa-shield-halved"></i>&ensp;Enter Room';
    }
}

/* ============================================
   Load local message history from IndexedDB
   ============================================ */
async function loadLocalHistory(roomId) {
    try {
        const messages = await messageStore.loadForRoom(roomId);
        if (messages.length === 0) {
            $('messagesArea').innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-comments"></i>
                    <h3>No messages yet</h3>
                    <p>Send the first encrypted message to start the conversation.</p>
                </div>`;
            return;
        }
        for (const rec of messages) {
            try {
                const text = rec.text
                    ? await decryptString(rec.text.ciphertext, rec.text.iv, state.roomKey)
                    : '';
                let media = null;
                if (rec.media) {
                    // Decrypt media bytes
                    const buf = await decryptBytes(rec.media.ciphertext, rec.media.iv, state.roomKey);
                    const blob = new Blob([buf], { type: rec.media.mimeType });
                    const blobUrl = createObjectUrl(blob);
                    media = {
                        kind: rec.media.kind,
                        filename: rec.media.filename,
                        size: rec.media.size,
                        mimeType: rec.media.mimeType,
                        blobUrl,
                    };
                }
                renderMessage({
                    messageId: rec.id,
                    userId: rec.userId,
                    username: rec.username,
                    text,
                    timestamp: rec.timestamp,
                    autoDestruct: false, // never auto-destruct historical messages
                    destructTimer: 0,
                    sent: rec.userId === state.userId,
                    media,
                });
            } catch (e) {
                // Probably wrong key for an old room — skip.
                console.warn('Skipping historical message', e);
            }
        }
        addAudit(`Loaded ${messages.length} historical message${messages.length !== 1 ? 's' : ''} from local storage`, 'info');
        updateMsgCount();
    } catch (e) {
        console.warn('Could not load history', e);
    }
}

/* ============================================
   Network event wiring
   ============================================ */
function wireNetworkEvents(network) {
    network.on('status', (d) => {
        if (d.status === 'host') {
            setConnectionStatus('host', d.detail);
            addSystemMsg('You are the room host — others can now join', 'crown');
            showToast('Room established — you are the host', 'success');
        } else if (d.status === 'connecting') {
            setConnectionStatus('connecting');
        } else if (d.status === 'connected-as-guest') {
            setConnectionStatus('connected-as-guest', d.detail);
            addSystemMsg('Connected to room host — verifying…', 'plug');
        } else if (d.status === 'disconnected') {
            setConnectionStatus('disconnected');
            showToast('Connection lost — reconnecting…', 'warning');
        } else if (d.status === 'broker-offline') {
            setConnectionStatus('broker-offline');
            showToast('P2P broker unreachable — same-browser tabs only', 'warning');
            addAudit('PeerJS broker unreachable, BroadcastChannel-only mode', 'warning');
        } else if (d.status === 'closed') {
            setConnectionStatus('closed');
        }
    });

    network.on('peer-joined', (d) => {
        addSystemMsg(`${d.username} is joining…`, 'user-plus');
    });

    network.on('peer-verified', (d) => {
        addSystemMsg(`${d.username} joined the room (verified)`, 'shield-halved');
        addAudit(`${d.username} verified & joined`, 'success');
        showToast(`${d.username} joined — verified`, 'success');
        updateParticipants();
    });

    network.on('peer-rejected', (d) => {
        addAudit(`Unverified join attempt (${d.reason || 'unknown'})`, 'error');
    });

    network.on('peer-left', (d) => {
        if (d.username) {
            addSystemMsg(`${d.username} left the room`, 'right-from-bracket');
            addAudit(`${d.username} disconnected`, 'warning');
            updateParticipants();
        }
    });

    network.on('message', (d) => handleIncomingMessage(d));

    network.on('media-chunk', (d) => handleIncomingChunk(d));

    network.on('typing', (d) => {
        const el = $('typingIndicator');
        el.innerHTML = `<span class="typing-dots"><span></span><span></span><span></span></span> ${escapeHtml(d.username || 'Someone')} is typing…`;
        if (state.typingTimers.has(d.from)) clearTimeout(state.typingTimers.get(d.from));
        state.typingTimers.set(d.from, setTimeout(() => {
            el.innerHTML = '';
            state.typingTimers.delete(d.from);
        }, 2500));
    });

    network.on('destroy', (d) => {
        destroyMessage(d.messageId, /* broadcast */ false);
    });
}

/* ============================================
   Incoming message handling (decrypt + render)
   ============================================ */
async function handleIncomingMessage(d) {
    if (!d.messageId || state.seenMessages.has(d.messageId)) return;
    state.seenMessages.add(d.messageId);

    try {
        const text = d.text
            ? await decryptString(d.text.ciphertext, d.text.iv, state.roomKey)
            : '';

        let media = null;
        if (d.mediaMeta) {
            // Media will be assembled from chunks in handleMediaChunk
            media = await waitForMedia(d.messageId, d.mediaMeta);
        }

        const peerInfo = state.network?.peers.get(d.conn?.peer) || { username: d.fromUsername || 'Unknown' };

        renderMessage({
            messageId: d.messageId,
            userId: d.from,
            username: peerInfo.username,
            text,
            timestamp: d.timestamp,
            autoDestruct: !!d.autoDestruct,
            destructTimer: d.destructTimer || 0,
            sent: false,
            media,
        });

        // Persist (fire-and-forget with error handling)
        try {
            const record = {
                id: d.messageId,
                roomId: state.roomId,
                userId: d.from,
                username: peerInfo.username,
                timestamp: d.timestamp,
                autoDestruct: !!d.autoDestruct,
                destructTimer: d.destructTimer || 0,
            };
            if (d.text) record.text = { ciphertext: d.text.ciphertext, iv: d.text.iv };
            if (d.mediaMeta && media?.blob) {
                const buf = await media.blob.arrayBuffer();
                const enc = await encryptBytes(buf, state.roomKey);
                record.media = {
                    ...d.mediaMeta,
                    ciphertext: enc.ciphertext,
                    iv: enc.iv,
                };
                // revoke preview URL once stored
                if (media.blobUrl) revokeObjectUrl(media.blobUrl);
            }
            messageStore.save(record).catch((e) => console.warn('Persist incoming failed', e));
        } catch (e) {
            console.warn('Persist incoming prep failed', e);
        }

        state.encryptedCount++;
        $('encryptedCount').textContent = state.encryptedCount;
        addAudit(`Received encrypted message from ${peerInfo.username}`, 'info');
    } catch (e) {
        console.error('Decrypt failed', e);
        addAudit('Failed to decrypt an incoming message (key mismatch?)', 'error');
    }
}

/* ============================================
   Media chunk reassembly (incoming)
   ============================================
   Chunks can arrive before the 'message' header
   (no guaranteed order over WebRTC). We pre-register
   an entry as soon as a chunk arrives, then update
   the meta when the header arrives.
   ============================================ */
function _ensureMediaEntry(messageId, totalChunks) {
    let entry = state.incomingMedia.get(messageId);
    if (!entry) {
        entry = {
            meta: null,
            chunks: [],
            received: 0,
            total: totalChunks,
            complete: false,
            resolver: null,
            rejecter: null,
            timeout: null,
        };
        state.incomingMedia.set(messageId, entry);
    }
    return entry;
}

function waitForMedia(messageId, meta) {
    return new Promise((resolve, reject) => {
        const entry = _ensureMediaEntry(messageId, meta.totalChunks);
        // Backfill meta if it was missing
        if (!entry.meta) entry.meta = meta;

        if (entry.complete) {
            resolve(buildMediaFromState(entry));
            return;
        }

        if (entry.timeout) clearTimeout(entry.timeout);
        entry.timeout = setTimeout(() => {
            if (!entry.complete) {
                state.incomingMedia.delete(messageId);
                reject(new Error('Media transfer timed out'));
            }
        }, 120_000);

        entry.resolver = (val) => {
            clearTimeout(entry.timeout);
            state.incomingMedia.delete(messageId);
            resolve(val);
        };
        entry.rejecter = (err) => {
            clearTimeout(entry.timeout);
            state.incomingMedia.delete(messageId);
            reject(err);
        };
    });
}

function buildMediaFromState(s) {
    // Concat chunks → ArrayBuffer
    const total = s.chunks.reduce((sum, c) => sum + (c?.byteLength || 0), 0);
    const buf = new Uint8Array(total);
    let offset = 0;
    for (const chunk of s.chunks) {
        if (!chunk) continue;
        buf.set(new Uint8Array(chunk), offset);
        offset += chunk.byteLength;
    }
    const blob = new Blob([buf], { type: s.meta.mimeType });
    const blobUrl = createObjectUrl(blob);
    return {
        kind: s.meta.kind,
        filename: s.meta.filename,
        size: s.meta.size,
        mimeType: s.meta.mimeType,
        blob,
        blobUrl,
    };
}

function handleMediaChunk(msg) {
    // msg: { type: 'media-chunk', messageId, chunkIndex, totalChunks, encrypted, isLast }
    const entry = _ensureMediaEntry(msg.messageId, msg.totalChunks);

    // Dedupe: if we already received this chunk index, ignore.
    if (entry.chunks[msg.chunkIndex]) return;

    decryptBytes(msg.encrypted.ciphertext, msg.encrypted.iv, state.roomKey)
        .then((plaintext) => {
            // Each chunk payload is JSON: { i, total, data: base64 }
            let parsed;
            try {
                parsed = JSON.parse(new TextDecoder().decode(plaintext));
            } catch {
                throw new Error('Malformed chunk');
            }
            const buf = base64ToArrayBuffer(parsed.data);
            entry.chunks[msg.chunkIndex] = buf;
            entry.received++;
            if (msg.isLast || entry.received >= entry.total) {
                entry.complete = true;
                if (entry.resolver) entry.resolver(buildMediaFromState(entry));
            }
        })
        .catch((err) => {
            console.warn('Chunk decrypt failed', err);
            if (entry.rejecter) entry.rejecter(err);
        });
}

/* ============================================
   Send a text message
   ============================================ */
async function sendMessage() {
    const text = $('msgInput').value.trim();
    const msgInput = $('msgInput');

    // ALWAYS clear input + disable button, even on validation failure
    const clearInput = () => {
        msgInput.value = '';
        msgInput.style.height = 'auto';
        $('sendBtn').disabled = true;
    };

    if (!text) {
        clearInput();
        return;
    }
    if (!state.roomKey || !state.network) {
        showToast('Not connected to a room', 'error');
        clearInput();
        return;
    }

    const messageId = randomId();
    const autoDestruct = $('autoDestructCheck').checked;
    const destructTimer = autoDestruct ? parseInt($('destructTimer').value, 10) : 0;

    try {
        const enc = await encryptString(text, state.roomKey);
        const payload = {
            type: 'message',
            messageId,
            from: state.userId,
            fromUsername: state.username,
            senderId: state.userId,
            text: { ciphertext: enc.ciphertext, iv: enc.iv },
            autoDestruct,
            destructTimer,
            timestamp: Date.now(),
        };
        state.network.broadcast(payload);
        state.seenMessages.add(messageId);

        renderMessage({
            messageId,
            userId: state.userId,
            username: state.username,
            text,
            timestamp: payload.timestamp,
            autoDestruct,
            destructTimer,
            sent: true,
        });

        // Persist (fire and forget — don't block UI on IndexedDB)
        messageStore.save({
            id: messageId,
            roomId: state.roomId,
            userId: state.userId,
            username: state.username,
            timestamp: payload.timestamp,
            autoDestruct,
            destructTimer,
            text: { ciphertext: enc.ciphertext, iv: enc.iv },
        }).catch((e) => console.warn('Persist sent failed', e));

        state.encryptedCount++;
        $('encryptedCount').textContent = state.encryptedCount;
        addAudit('Message sent (AES-256-GCM encrypted)', 'success');

        clearInput();
    } catch (e) {
        showToast('Encryption failed: ' + e.message, 'error');
        clearInput();
    }
}

/* ============================================
   Send media (image / video / file)
   ============================================ */
async function sendMedia(file) {
    if (!state.roomKey || !state.network) return;
    if (file.size > MAX_FILE_SIZE) {
        showToast(`File too large (max ${MAX_FILE_SIZE / 1024 / 1024} MB)`, 'error');
        return;
    }

    const isImage = file.type.startsWith('image/');
    const isVideo = file.type.startsWith('video/');
    const isAudio = file.type.startsWith('audio/');

    const messageId = randomId();
    let preparedBlob = file;
    let displayBlob = file;
    let previewDataUrl = null;

    if (isImage) {
        try {
            const compressed = await compressImage(file, MAX_IMAGE_DIM, 0.82);
            preparedBlob = compressed.blob;
            displayBlob = compressed.blob;
            previewDataUrl = compressed.dataUrl;
        } catch (e) {
            // Fall back to sending the original if compression fails.
            console.warn('Compression failed, sending original', e);
        }
    }

    const autoDestruct = $('autoDestructCheck').checked;
    const destructTimer = autoDestruct ? parseInt($('destructTimer').value, 10) : 0;

    const kind = isImage ? 'image' : isVideo ? 'video' : isAudio ? 'audio' : 'file';
    const meta = {
        kind,
        filename: file.name,
        size: displayBlob.size,
        mimeType: displayBlob.type || 'application/octet-stream',
        totalChunks: Math.ceil(displayBlob.size / CHUNK_SIZE),
    };

    // Show local preview immediately (sender side)
    const blobUrl = createObjectUrl(displayBlob);
    renderMessage({
        messageId,
        userId: state.userId,
        username: state.username,
        text: '',
        timestamp: Date.now(),
        autoDestruct,
        destructTimer,
        sent: true,
        media: {
            kind: meta.kind,
            filename: meta.filename,
            size: meta.size,
            mimeType: meta.mimeType,
            blobUrl,
            dataUrl: previewDataUrl,
        },
    });
    state.seenMessages.add(messageId);

    // Announce the message header
    const headerPayload = {
        type: 'message',
        messageId,
        from: state.userId,
        fromUsername: state.username,
        senderId: state.userId,
        autoDestruct,
        destructTimer,
        timestamp: Date.now(),
        mediaMeta: meta,
    };
    state.network.broadcast(headerPayload);

    // Show progress bar
    $('transferBar').classList.remove('hidden');
    const totalChunks = meta.totalChunks;
    let cancelled = false;
    $('transferCancel').onclick = () => {
        cancelled = true;
        $('transferBar').classList.add('hidden');
        showToast('Transfer cancelled', 'warning');
    };

    try {
        // Read + encrypt whole blob, then chunk the ciphertext.
        const buf = await displayBlob.arrayBuffer();
        const enc = await encryptBytes(buf, state.roomKey);

        // Decode base64 ciphertext → bytes for chunking
        const cipherBytes = base64ToBytes(enc.ciphertext);

        for (let i = 0; i < totalChunks; i++) {
            if (cancelled) return;
            const start = i * CHUNK_SIZE;
            const end = Math.min(start + CHUNK_SIZE, cipherBytes.length);
            const sliceBuf = cipherBytes.slice(start, end).buffer;

            // Encrypt each chunk's "metadata + bytes" so each chunk is opaque
            const chunkObj = { i, total: totalChunks, data: arrayBufferToBase64(sliceBuf) };
            const chunkEnc = await encryptString(JSON.stringify(chunkObj), state.roomKey);

            state.network.broadcast({
                type: 'media-chunk',
                messageId,
                chunkIndex: i,
                totalChunks,
                isLast: i === totalChunks - 1,
                encrypted: { ciphertext: chunkEnc.ciphertext, iv: chunkEnc.iv },
                senderId: state.userId,
            });

            // Update progress
            const pct = Math.round(((i + 1) / totalChunks) * 100);
            $('transferFill').style.width = pct + '%';
            $('transferText').textContent = `Sending ${meta.filename}… ${pct}%`;

            // Small delay to avoid saturating the channel
            await new Promise((r) => setTimeout(r, 8));
        }

        // Persist media locally (fire-and-forget)
        messageStore.save({
            id: messageId,
            roomId: state.roomId,
            userId: state.userId,
            username: state.username,
            timestamp: Date.now(),
            autoDestruct,
            destructTimer,
            media: {
                ...meta,
                ciphertext: enc.ciphertext,
                iv: enc.iv,
            },
        }).catch((e) => console.warn('Persist media failed', e));

        state.encryptedCount++;
        $('encryptedCount').textContent = state.encryptedCount;
        addAudit(`Sent encrypted ${kind}: ${meta.filename}`, 'success');
        showToast(`${kind[0].toUpperCase() + kind.slice(1)} sent`, 'success');
    } catch (e) {
        showToast('Failed to send media: ' + e.message, 'error');
        addAudit('Media send failed: ' + e.message, 'error');
    } finally {
        $('transferBar').classList.add('hidden');
        $('transferFill').style.width = '0%';
    }
}

/* ============================================
   Handle media chunks (decrypt + reassemble)
   ============================================ */
function handleIncomingChunk(d) {
    // handleMediaChunk handles pre-registration via _ensureMediaEntry.
    handleMediaChunk(d);
}

/* ============================================
   Leave / Panic
   ============================================ */
function leaveRoom() {
    if (state.network) {
        state.network.leave();
        state.network = null;
    }
    cleanupState();
    showScreen('login');
    initParticles();
    showToast('You left the room — all local keys cleared', 'info');
}

function panicWipe() {
    if (state.network) {
        state.network.leave();
        state.network = null;
    }
    if (state.roomId) messageStore.clearRoom(state.roomId).catch(() => {});
    cleanupState();
    // Wipe form fields
    $('usernameInput').value = '';
    $('roomInput').value = '';
    $('passwordInput').value = '';
    $('strengthFill').style.width = '0%';
    showScreen('login');
    initParticles();
    showToast('PANIC — All session data wiped', 'error');
}

function cleanupState() {
    // Revoke any outstanding object URLs in messages before clearing DOM
    try {
        document.querySelectorAll('#messagesArea img, #messagesArea video, #messagesArea audio').forEach(el => {
            if (el.src && el.src.startsWith('blob:')) {
                try { URL.revokeObjectURL(el.src); } catch {}
            }
        });
    } catch {}

    state.username = null;
    state.roomId = null;
    state.roomKey = null;
    state.fingerprint = null;
    state.verifyCode = null;
    state.sessionStart = null;
    state.encryptedCount = 0;
    state.seenMessages.clear();
    state.typingTimers.forEach((t) => clearTimeout(t));
    state.typingTimers.clear();
    state.incomingMedia.clear();
    state.outgoingMedia = null;

    $('messagesArea').innerHTML = '';
    $('auditLog').innerHTML = '';
    $('encryptedCount').textContent = '0';
    $('msgCount').textContent = '0 messages';
    $('msgInput').value = '';
    $('msgInput').style.height = 'auto';
    $('sendBtn').disabled = true;
    $('typingIndicator').innerHTML = '';
    $('transferBar')?.classList.add('hidden');
    $('transferFill') && ($('transferFill').style.width = '0%');
    $('verifyCode').textContent = '——';
    $('keyFingerprint').textContent = '—';
    $('sessionStart').textContent = '—';

    // Close any open modals
    $('imagePreviewModal')?.classList.add('hidden');
    $('mediaViewerModal')?.classList.add('hidden');
    _pendingImage = null;

    setConnectionStatus('connecting');
    $('myPeerId').textContent = '—';
    $('myRole').textContent = '—';
    updateParticipants();
}

/* ============================================
   Password strength meter
   ============================================ */
function updatePasswordStrength(pw) {
    let s = 0;
    if (pw.length >= 4) s++;
    if (pw.length >= 8) s++;
    if (pw.length >= 12) s++;
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
    if (/\d/.test(pw)) s++;
    if (/[^a-zA-Z0-9]/.test(pw)) s++;
    const pct = (s / 6) * 100;
    const colors = ['#ff3356', '#ff3356', '#ffaa00', '#ffaa00', '#00ff88', '#00ff88'];
    const fill = $('strengthFill');
    fill.style.width = pct + '%';
    fill.style.background = colors[Math.min(s, 5)];
}

/* ============================================
   Image preview modal flow
   ============================================ */
let _pendingImage = null;
function showImagePreview(file) {
    _pendingImage = file;
    const url = URL.createObjectURL(file);
    $('previewImage').src = url;
    $('previewImage').onload = () => {
        $('previewDimensions').textContent = `${$('previewImage').naturalWidth} × ${$('previewImage').naturalHeight}`;
        $('previewSize').textContent = `${(file.size / 1024).toFixed(1)} KB`;
    };
    $('imagePreviewModal').classList.remove('hidden');
    $('confirmSendImage').focus();
}

function closeImagePreview() {
    const img = $('previewImage');
    if (img.src && img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
    img.src = '';
    _pendingImage = null;
    $('imagePreviewModal').classList.add('hidden');
}

/* ============================================
   Media viewer modal
   ============================================ */
function openMediaViewer({ src, kind, filename, blob }) {
    const body = $('mediaViewerBody');
    body.innerHTML = '';
    if (kind === 'image') {
        const img = document.createElement('img');
        img.src = src;
        body.appendChild(img);
    } else if (kind === 'video') {
        const v = document.createElement('video');
        v.src = src;
        v.controls = true;
        v.autoplay = true;
        body.appendChild(v);
    } else if (kind === 'audio') {
        const a = document.createElement('audio');
        a.src = src;
        a.controls = true;
        a.autoplay = true;
        body.appendChild(a);
    } else {
        const p = document.createElement('p');
        p.textContent = filename || 'file';
        body.appendChild(p);
    }
    $('mediaViewerTitle').textContent = filename || 'Media';

    $('downloadMediaBtn').onclick = () => {
        if (!blob) return;
        const a = document.createElement('a');
        a.href = src;
        a.download = filename || 'download';
        document.body.appendChild(a);
        a.click();
        a.remove();
    };

    $('mediaViewerModal').classList.remove('hidden');
}

function closeMediaViewer() {
    const body = $('mediaViewerBody');
    body.innerHTML = '';
    $('mediaViewerModal').classList.add('hidden');
}

/* ============================================
   Particle background (login screen)
   ============================================ */
let _particleAnimId = null;
function initParticles() {
    // Cancel any existing animation to prevent multiple loops
    if (_particleAnimId) {
        cancelAnimationFrame(_particleAnimId);
        _particleAnimId = null;
    }
    const canvas = $('bgCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    ctx.scale(dpr, dpr);

    const W = window.innerWidth;
    const H = window.innerHeight;
    const particles = Array.from({ length: 70 }, () => ({
        x: Math.random() * W,
        y: Math.random() * H,
        vx: (Math.random() - 0.5) * 0.4,
        vy: (Math.random() - 0.5) * 0.4,
        size: Math.random() * 1.8 + 0.6,
    }));

    function animate() {
        ctx.clearRect(0, 0, W, H);
        for (const p of particles) {
            p.x += p.vx;
            p.y += p.vy;
            if (p.x < 0 || p.x > W) p.vx *= -1;
            if (p.y < 0 || p.y > H) p.vy *= -1;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(0,255,136,0.4)';
            ctx.fill();
        }
        for (let i = 0; i < particles.length; i++) {
            for (let j = i + 1; j < particles.length; j++) {
                const dx = particles[i].x - particles[j].x;
                const dy = particles[i].y - particles[j].y;
                const dist = Math.sqrt(dx * dx + dy * dy);
                if (dist < 140) {
                    ctx.beginPath();
                    ctx.moveTo(particles[i].x, particles[i].y);
                    ctx.lineTo(particles[j].x, particles[j].y);
                    ctx.strokeStyle = `rgba(0,255,136,${0.15 * (1 - dist / 140)})`;
                    ctx.lineWidth = 0.5;
                    ctx.stroke();
                }
            }
        }
        _particleAnimId = requestAnimationFrame(animate);
    }
    animate();
}

function stopParticles() {
    if (_particleAnimId) {
        cancelAnimationFrame(_particleAnimId);
        _particleAnimId = null;
    }
    // Clear canvas
    const canvas = $('bgCanvas');
    if (canvas) {
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
}

/* ============================================
   Event wiring
   ============================================ */
function init() {
    initParticles();

    // Login form
    $('loginForm').addEventListener('submit', (e) => {
        e.preventDefault();
        enterRoom($('passwordInput').value);
    });
    ['usernameInput', 'roomInput'].forEach((id) => {
        $(id).addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); enterRoom($('passwordInput').value); }
        });
    });

    // Password strength
    $('passwordInput').addEventListener('input', (e) => updatePasswordStrength(e.target.value));

    // Message input
    const msgInput = $('msgInput');
    msgInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendMessage();
        }
    });
    msgInput.addEventListener('input', () => {
        // Disable send button for whitespace-only or empty input
        $('sendBtn').disabled = !msgInput.value.trim();
        msgInput.style.height = 'auto';
        msgInput.style.height = Math.min(msgInput.scrollHeight, 120) + 'px';
        // Typing indicator (throttled)
        const now = Date.now();
        if (state.network && msgInput.value.trim() && now - state.lastTypingSent > TYPING_THROTTLE_MS) {
            state.lastTypingSent = now;
            state.network.broadcastTyping();
        }
    });

    // Send button
    $('sendBtn').addEventListener('click', sendMessage);

    // Auto-destruct toggle — click anywhere on the toggle row flips it
    $('destructToggle').addEventListener('click', (e) => {
        // Ignore clicks on the timer select dropdown
        if (e.target.tagName === 'SELECT') return;
        // Ignore clicks that already toggled the input directly
        if (e.target.id === 'autoDestructCheck') return;
        const cb = $('autoDestructCheck');
        cb.checked = !cb.checked;
        showToast('Auto-destruct ' + (cb.checked ? 'enabled' : 'disabled'), 'info', 1500);
    });

    // Leave / panic
    $('leaveBtn').addEventListener('click', leaveRoom);
    $('panicBtn').addEventListener('click', () => {
        if (confirm('Wipe all session data and leave the room?')) panicWipe();
    });

    // Mobile menu toggle
    $('mobileMenuBtn').addEventListener('click', (e) => {
        e.stopPropagation();
        const sb = document.querySelector('.sidebar');
        if (sb) sb.classList.toggle('open');
    });

    // Close mobile sidebar when clicking the chat area (but not the menu button itself)
    document.querySelector('.chat-area')?.addEventListener('click', (e) => {
        if (e.target.closest('#mobileMenuBtn')) return;
        const sb = document.querySelector('.sidebar');
        if (sb?.classList.contains('open')) sb.classList.remove('open');
    });

    // Attach file
    $('attachBtn').addEventListener('click', () => $('fileInput').click());
    $('fileInput').addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        // Reset the input so the same file can be re-selected later
        e.target.value = '';
        if (file.type.startsWith('image/')) {
            showImagePreview(file);
        } else {
            await sendMedia(file);
        }
    });

    // Image preview modal
    $('imagePreviewModal').querySelectorAll('[data-close]').forEach((el) => {
        el.addEventListener('click', closeImagePreview);
    });
    $('confirmSendImage').addEventListener('click', async () => {
        const f = _pendingImage;
        if (f) {
            // Clear modal state but keep _pendingImage for safety
            const img = $('previewImage');
            if (img.src && img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
            img.src = '';
            $('imagePreviewModal').classList.add('hidden');
            _pendingImage = null;
            await sendMedia(f);
        }
    });

    // Media viewer modal
    $('mediaViewerModal').querySelectorAll('[data-close]').forEach((el) => {
        el.addEventListener('click', closeMediaViewer);
    });

    // Media viewer (click on inline media to expand)
    $('messagesArea').addEventListener('click', (e) => {
        const img = e.target.closest('img[data-view="image"]');
        if (img) {
            const msgEl = img.closest('.chat-msg');
            openMediaViewer({
                src: img.src,
                kind: 'image',
                filename: msgEl?.dataset?.filename || 'image',
                blob: null,
            });
            return;
        }
        const att = e.target.closest('.msg-attachment');
        if (att) {
            const msgEl = att.closest('.chat-msg');
            const msgId = att.dataset.id || msgEl?.id?.replace('msg-', '');
            // Find the video/audio in this message
            const media = msgEl?.querySelector('video, audio');
            const fileName = msgEl?.querySelector('.att-name')?.textContent || 'file';
            if (media) {
                openMediaViewer({
                    src: media.src,
                    kind: media.tagName.toLowerCase(),
                    filename: fileName,
                    blob: null,
                });
            } else {
                // Generic file — open download link
                const a = document.createElement('a');
                a.href = '#';
                a.textContent = 'Downloading ' + fileName;
                showToast('Use the Download button in the viewer', 'info');
            }
        }
    });

    // Window resize → canvas
    window.addEventListener('resize', () => {
        if ($('loginScreen').style.display !== 'none') initParticles();
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
        if (e.ctrlKey && e.shiftKey && (e.key === 'D' || e.key === 'd')) {
            e.preventDefault();
            $('autoDestructCheck').checked = !$('autoDestructCheck').checked;
            showToast('Auto-destruct ' + ($('autoDestructCheck').checked ? 'enabled' : 'disabled'), 'info', 1500);
        }
        if (e.ctrlKey && e.shiftKey && (e.key === 'X' || e.key === 'x')) {
            e.preventDefault();
            if (state.roomKey && confirm('PANIC — wipe all session data?')) panicWipe();
        }
        if (e.key === 'Escape') {
            if (!$('mediaViewerModal').classList.contains('hidden')) closeMediaViewer();
            else if (!$('imagePreviewModal').classList.contains('hidden')) closeImagePreview();
        }
    });

    // Friendly boot info
    addAudit('App initialized', 'info');
}

/* ============================================
   Bootstrap
   ============================================ */
document.addEventListener('DOMContentLoaded', init);
