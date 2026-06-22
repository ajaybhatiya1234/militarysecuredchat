/* ============================================
   network.js — Peer-to-peer networking
   ============================================
   Uses PeerJS (WebRTC) with a free public broker
   so users on any device / browser can chat.

   The previous version relied on BroadcastChannel,
   which only works between tabs of the SAME browser
   on the SAME device. That is why "creating a room
   and joining a room produced two different rooms".

   This module:
     • Registers the user as a PeerJS peer
     • First arrival becomes the host (gets the deterministic peer-id)
     • Subsequent users become guests and connect to the host
     • Verifies the room key via an E2EE challenge
     • Shares the peer list with new joiners → forms a mesh
     • Falls back to BroadcastChannel for same-browser tabs
   ============================================ */

import { randomId, arrayBufferToBase64 } from './crypto.js';

/**
 * Generate a short human-readable peer id used for display only.
 * (Different from the PeerJS broker id.)
 */
function shortId() {
    return Math.random().toString(36).substring(2, 8);
}

/* ============================================
   PeerJS broker config (free public broker)
   ============================================ */
const PEER_CONFIG = {
    debug: 0, // silence PeerJS logs in production
    config: {
        iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            { urls: 'stun:stun2.l.google.com:19302' },
            { urls: 'stun:stun3.l.google.com:19302' },
            { urls: 'stun:stun4.l.google.com:19302' },
        ],
    },
};

/* ============================================
   Network — the main class
   ============================================ */
export class Network extends EventTarget {
    /**
     * @param {Object} opts
     * @param {string} opts.roomId
     * @param {string} opts.password   // used to derive the deterministic peer-id
     * @param {CryptoKey} opts.roomKey
     * @param {string} opts.userId
     * @param {string} opts.username
     */
    constructor({ roomId, password, roomKey, userId, username }) {
        super();
        this.roomId = roomId;
        this.password = password;
        this.roomKey = roomKey;
        this.userId = userId;
        this.username = username;
        this.peer = null;
        this.connections = new Map(); // peerId -> DataConnection
        this.peers = new Map();       // peerId -> { userId, username, verified }
        this.role = 'connecting';     // 'host' | 'guest' | 'connecting'
        this.bc = null;               // BroadcastChannel (same-browser fast path)
        this._destroyed = false;
    }

    /* ---------- lifecycle ---------- */

    /**
     * Start the network: try to claim the deterministic peer-id (be host),
     * otherwise connect to the existing host.
     * BroadcastChannel is always opened in parallel for same-browser tabs.
     */
    async start() {
        if (typeof Peer === 'undefined') {
            this._emit('error', { message: 'PeerJS failed to load' });
            return;
        }

        const { getPeerId } = await import('./crypto.js');
        const targetId = await getPeerId(this.roomId, this.password);

        // Open BroadcastChannel first (always works for same-browser tabs)
        this._openBroadcastChannel();

        return new Promise((resolve, reject) => {
            let settled = false;
            const timeout = setTimeout(() => {
                if (!settled) {
                    settled = true;
                    this._emit('error', { message: 'Connection timed out' });
                    reject(new Error('Connection timed out'));
                }
            }, 20_000);

            const peer = new Peer(targetId, PEER_CONFIG);

            peer.on('open', (id) => {
                if (id === targetId) {
                    // We got the id we wanted — we are the host.
                    this._setupHost(peer);
                    settled = true;
                    clearTimeout(timeout);
                    resolve();
                }
            });

            peer.on('error', (err) => {
                if (err.type === 'unavailable-id' || err.type === 'invalid-id' || err.type === 'taken') {
                    // Someone else is the host. Connect to them as a guest.
                    this._connectAsGuest(targetId, settled => {
                        if (!settled) {
                            settled = true;
                            clearTimeout(timeout);
                            resolve();
                        }
                    });
                } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error' || err.type === 'socket-closed') {
                    // Broker unreachable — continue with BroadcastChannel only.
                    this.role = 'offline';
                    this._emit('status', { status: 'broker-offline', detail: err.type });
                    if (!settled) {
                        settled = true;
                        clearTimeout(timeout);
                        // Don't reject — BroadcastChannel may still work.
                        resolve();
                    }
                } else if (!settled) {
                    settled = true;
                    clearTimeout(timeout);
                    this._emit('error', { message: err.message || String(err) });
                    reject(err);
                }
            });

            this.peer = peer;
        });
    }

    /** Set up event handlers for host mode. */
    _setupHost(peer) {
        this.role = 'host';
        this._emit('status', { status: 'host', detail: peer.id });

        peer.on('connection', (conn) => {
            this._handleIncomingConnection(conn);
        });

        peer.on('disconnected', () => {
            this._emit('status', { status: 'disconnected' });
            // PeerJS auto-reconnects; nothing else needed.
        });

        peer.on('close', () => {
            this._emit('status', { status: 'closed' });
        });
    }

    /** Connect to the host as a guest. */
    _connectAsGuest(hostId, onSettled) {
        // Use a new Peer with a random id; we just need the data connection.
        const guestPeer = new Peer(undefined, PEER_CONFIG);
        this.peer = guestPeer;
        this.role = 'guest';

        guestPeer.on('open', () => {
            this._emit('status', { status: 'connecting', detail: hostId });
            const conn = guestPeer.connect(hostId, {
                reliable: true,
                serialization: 'json',
            });

            // Backoff & retry once if the first attempt doesn't open
            let triedTwice = false;
            const tryConnect = () => {
                const c = triedTwice ? guestPeer.connect(hostId, { reliable: true, serialization: 'json' }) : conn;
                triedTwice = true;

                const openTimer = setTimeout(() => {
                    if (!c.open) {
                        try { c.close(); } catch {}
                        this._emit('error', { message: 'Could not reach host' });
                        onSettled(true);
                    }
                }, 12_000);

                c.on('open', () => {
                    clearTimeout(openTimer);
                    this.connections.set(hostId, c);
                    this._wireConnection(c, /* isHost */ false);
                    this._emit('status', { status: 'connected-as-guest', detail: hostId });
                    onSettled(false);
                });

                c.on('error', (e) => {
                    clearTimeout(openTimer);
                    // ignore — retry handled by tryConnect
                });
            };

            tryConnect();
        });

        guestPeer.on('error', (err) => {
            // We tolerate some errors during guest connection.
            if (err.type === 'peer-unavailable') {
                this._emit('error', { message: 'Room host is offline' });
                onSettled(true);
            }
        });
    }

    /** Wire up events for an established data connection. */
    _wireConnection(conn, isHost) {
        conn.on('data', (data) => this._onMessage(conn, data, isHost));
        conn.on('close', () => this._onConnectionClosed(conn));
        conn.on('error', (err) => {
            this._emit('error', { message: 'Connection error: ' + (err?.message || err) });
        });
    }

    /** Handle an incoming connection (host side). */
    _handleIncomingConnection(conn) {
        conn.on('open', () => {
            this.connections.set(conn.peer, conn);
            this._wireConnection(conn, /* isHost */ true);

            // First, send a challenge to verify the joiner knows the room key.
            this._sendChallenge(conn, /* isHostInitiator */ true);

            // Also send the current peer list so the new joiner can connect
            // directly to other peers (mesh network).
            const peerList = Array.from(this.peers.entries()).map(([pid, info]) => ({
                peerId: pid,
                userId: info.userId,
                username: info.username,
            }));
            if (peerList.length > 0) {
                this._safeSend(conn, {
                    type: 'peer-list',
                    from: this.userId,
                    peers: peerList,
                });
            }
        });
    }

    /* ---------- E2EE challenge / verification ---------- */

    async _sendChallenge(conn, isHostInitiator) {
        try {
            const nonce = randomId();
            const plaintext = 'CIPHER-CHALLENGE::' + nonce;
            const enc = await encryptString(plaintext, this.roomKey);
            this._safeSend(conn, {
                type: 'challenge',
                from: this.userId,
                username: this.username,
                nonce,
                payload: enc,
                initiatorIsHost: isHostInitiator,
            });
        } catch (e) {
            this._emit('error', { message: 'Challenge send failed' });
        }
    }

    async _handleChallenge(conn, msg) {
        // The other side sent us an encrypted challenge. We must decrypt
        // it to prove we know the room key, then send back the same nonce.
        try {
            const plaintext = await decryptString(msg.payload.ciphertext, msg.payload.iv, this.roomKey);
            if (!plaintext.startsWith('CIPHER-CHALLENGE::')) throw new Error('Bad challenge');

            const nonce = plaintext.slice('CIPHER-CHALLENGE::'.length);

            // Register the peer tentatively; mark verified after they respond.
            this.peers.set(conn.peer, {
                userId: msg.from,
                username: msg.username,
                verified: false,
                conn,
            });
            this._emit('peer-joined', {
                peerId: conn.peer,
                userId: msg.from,
                username: msg.username,
                verified: false,
            });

            // Send back our own challenge so they verify us too.
            await this._sendChallenge(conn, /* initiatorIsHost */ false);

            // Echo the nonce back encrypted to confirm we can decrypt.
            const echoEnc = await encryptString('CIPHER-CHALLENGE-REPLY::' + nonce, this.roomKey);
            this._safeSend(conn, {
                type: 'challenge-reply',
                to: msg.from,
                payload: echoEnc,
                nonce,
            });
        } catch (e) {
            // Decryption failed — wrong password.
            this._safeSend(conn, {
                type: 'reject',
                to: msg.from,
                reason: 'decryption-failed',
            });
            this._emit('peer-rejected', {
                peerId: conn.peer,
                username: msg.username,
                reason: 'wrong-password',
            });
            // Close the bad connection
            try { conn.close(); } catch {}
        }
    }

    async _handleChallengeReply(conn, msg) {
        try {
            const plaintext = await decryptString(msg.payload.ciphertext, msg.payload.iv, this.roomKey);
            if (!plaintext.startsWith('CIPHER-CHALLENGE-REPLY::')) throw new Error('Bad reply');
            const echoedNonce = plaintext.slice('CIPHER-CHALLENGE-REPLY::'.length);
            if (echoedNonce !== msg.nonce) throw new Error('Nonce mismatch');

            // The peer successfully decrypted our challenge — they know the password.
            const peerInfo = this.peers.get(conn.peer);
            if (peerInfo) {
                peerInfo.verified = true;
                this._emit('peer-verified', {
                    peerId: conn.peer,
                    userId: peerInfo.userId,
                    username: peerInfo.username,
                });
            }
        } catch (e) {
            // Reply didn't decrypt — peer doesn't really know the key. Disconnect.
            this._safeSend(conn, { type: 'reject', to: msg.to, reason: 'verification-failed' });
            try { conn.close(); } catch {}
        }
    }

    _handleReject(conn, msg) {
        this._emit('peer-rejected', {
            peerId: conn.peer,
            reason: msg.reason || 'rejected',
        });
        try { conn.close(); } catch {}
    }

    /* ---------- peer list / mesh ---------- */

    _handlePeerList(conn, msg) {
        // Guest receives the host's peer list → connect to each peer in parallel.
        for (const peer of msg.peers) {
            if (peer.userId === this.userId) continue; // skip self
            if (this.connections.has(peer.peerId)) continue; // already connected
            if (peer.peerId === conn.peer) continue; // that's the host
            this._connectToPeer(peer.peerId);
        }
    }

    _connectToPeer(peerId) {
        if (!this.peer || this.peer.destroyed) return;
        const conn = this.peer.connect(peerId, { reliable: true, serialization: 'json' });
        conn.on('open', () => {
            this.connections.set(peerId, conn);
            this._wireConnection(conn, /* isHost */ this.role === 'host');
            // Initiate challenge as the dialing side
            this._sendChallenge(conn, /* initiatorIsHost */ this.role === 'host');
        });
        conn.on('error', () => { /* ignored — we'll retry on next peer-list */ });
    }

    /* ---------- message dispatch ---------- */

    _onMessage(conn, data, isHost) {
        if (!data || typeof data !== 'object') return;
        switch (data.type) {
            case 'challenge':
                this._handleChallenge(conn, data);
                break;
            case 'challenge-reply':
                this._handleChallengeReply(conn, data);
                break;
            case 'reject':
                this._handleReject(conn, data);
                break;
            case 'peer-list':
                // Only relevant on real P2P connections, not the
                // same-browser BroadcastChannel fast path.
                if (this.role === 'guest' && conn && conn.open) {
                    this._handlePeerList(conn, data);
                }
                break;
            case 'message':
                this._emit('message', { conn, ...data });
                break;
            case 'media-chunk':
                this._emit('media-chunk', { conn, ...data });
                break;
            case 'typing':
                this._emit('typing', { conn, ...data });
                break;
            case 'destroy':
                this._emit('destroy', { conn, ...data });
                break;
            case 'leave':
                this._onConnectionClosed(conn);
                break;
            default:
                // Unknown message types are ignored silently.
                break;
        }
    }

    _onConnectionClosed(conn) {
        const info = this.peers.get(conn.peer);
        this.connections.delete(conn.peer);
        this.peers.delete(conn.peer);
        if (info) {
            this._emit('peer-left', {
                peerId: conn.peer,
                userId: info.userId,
                username: info.username,
            });
        }
    }

    /* ---------- send APIs ---------- */

    /**
     * Broadcast a message to every connected peer AND the same-browser
     * BroadcastChannel (so multiple tabs of the same browser sync).
     */
    broadcast(message) {
        // Same-browser tabs
        if (this.bc) {
            try { this.bc.postMessage(message); } catch {}
        }
        // P2P peers
        for (const conn of this.connections.values()) {
            this._safeSend(conn, message);
        }
    }

    _safeSend(conn, msg) {
        try {
            if (conn && conn.open) {
                // Real P2P connection
                conn.send(msg);
            } else if (this.bc) {
                // Synthetic BC conn (no real conn.open). Broadcast back to
                // all same-browser tabs; recipient dedupes by senderId.
                this.bc.postMessage(msg);
            }
        } catch (e) {
            // ignore — connection might be closing
        }
    }

    /* ---------- BroadcastChannel (same-browser fast path) ---------- */

    _openBroadcastChannel() {
        try {
            const channelName = 'CIPHER::' + this.roomId;
            this.bc = new BroadcastChannel(channelName);
            this.bc.onmessage = (event) => {
                // Ignore our own echoes (senderId match)
                const data = event.data;
                if (!data || data.senderId === this.userId) return;
                // Same dispatch as P2P, but we synthesize a `conn`-less event.
                this._onMessage({ peer: 'bc-' + (data.senderId || '?'), open: false }, data, false);
            };
        } catch (e) {
            this.bc = null;
        }
    }

    /* ---------- typing indicator ---------- */

    broadcastTyping() {
        const msg = { type: 'typing', from: this.userId, username: this.username, senderId: this.userId };
        this.broadcast(msg);
    }

    /* ---------- leave / destroy ---------- */

    leave() {
        if (this._destroyed) return;
        this._destroyed = true;
        // Notify others
        const msg = { type: 'leave', from: this.userId, username: this.username, senderId: this.userId };
        this.broadcast(msg);

        // Close connections
        for (const conn of this.connections.values()) {
            try { conn.close(); } catch {}
        }
        this.connections.clear();
        this.peers.clear();

        if (this.bc) {
            try { this.bc.close(); } catch {}
            this.bc = null;
        }
        if (this.peer && !this.peer.destroyed) {
            try { this.peer.destroy(); } catch {}
        }
        this.peer = null;
        this.role = 'closed';
    }

    /* ---------- EventTarget helpers ---------- */
    _emit(type, detail) {
        this.dispatchEvent(new CustomEvent(type, { detail }));
    }

    /** Public event-name → handler map shortcut. */
    on(type, handler) {
        this.addEventListener(type, (e) => handler(e.detail));
    }
}

/* ============================================
   Re-exports of crypto helpers used here
   ============================================ */
import { encryptString, decryptString } from './crypto.js';
