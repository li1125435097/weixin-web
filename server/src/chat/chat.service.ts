import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { statSync } from 'fs';
import { displayNameOf, FILE_QUOTA, IMAGE_QUOTA, isAdminUsername, TEXT_QUOTA, textUnits, VOICE_QUOTA } from '../common/admin';
import { newId } from '../common/ids';
import { DatabaseService } from '../db/database.service';
import { ChatDraft } from '../messages/chat-policy';
import { StoredUser } from '../users/users.types';
import { UsersService } from '../users/users.service';
import { MediaStore } from './media-store';

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  type: 'text' | 'voice' | 'image' | 'file';
  content: string;
  createdAt: number;
  durationMs?: number;
  mime?: string;
  name?: string;
  read: boolean;
  missing?: boolean;
}

export interface ConversationSummary {
  id: string;
  kind: 'direct' | 'invite';
  createdBy: string;
  title: string;
  peerId: string | null;
  preview: string;
  updatedAt: number;
  unread: number;
}

export interface FriendCard {
  id: string;
  username: string;
  nickname: string;
  displayName: string;
  system: boolean;
}

export interface FriendRequestCard {
  id: string;
  fromId: string;
  username: string;
  displayName: string;
  createdAt: number;
}

export interface FriendLookup {
  id: string;
  username: string;
  nickname: string;
  displayName: string;
  relation: 'none' | 'friend' | 'outgoing' | 'incoming';
}

@Injectable()
export class ChatService {
  private readonly friendHits = new Map<string, number[]>();

  constructor(
    private readonly database: DatabaseService,
    private readonly users: UsersService,
    private readonly media: MediaStore,
  ) {
    this.relocateMedia();
  }

  backfillAdmin(): void {
    const admin = this.users.findByUsername('lijinke');
    if (!admin) return;
    for (const id of this.users.listIds()) this.linkAdmin(id, admin.id);
  }

  ensureAdmin(userId: string): void {
    const admin = this.users.findByUsername('lijinke');
    if (!admin) return;
    this.linkAdmin(userId, admin.id);
  }

  openInvite(ownerId: string): string {
    const id = newId('c');
    const now = Date.now();
    this.database.tx(() => {
      this.database.run(
        `INSERT INTO conversations (id, kind, created_by, created_at, updated_at) VALUES (?, 'invite', ?, ?, ?)`,
        id,
        ownerId,
        now,
        now,
      );
      this.database.run(
        `INSERT INTO members (conversation_id, user_id, last_read_at, joined_at) VALUES (?, ?, 0, ?)`,
        id,
        ownerId,
        now,
      );
    });
    return id;
  }

  addMember(conversationId: string, userId: string): void {
    const now = Date.now();
    this.database.run(
      `INSERT OR IGNORE INTO members (conversation_id, user_id, last_read_at, joined_at) VALUES (?, ?, 0, ?)`,
      conversationId,
      userId,
      now,
    );
  }

  memberIds(conversationId: string): string[] {
    return this.database.all('SELECT user_id FROM members WHERE conversation_id = ?', conversationId).map((row) => String(row.user_id));
  }

  assertMember(conversationId: string, userId: string): void {
    const row = this.database.get('SELECT 1 AS ok FROM members WHERE conversation_id = ? AND user_id = ?', conversationId, userId);
    if (!row) throw new ForbiddenException('你不在这个聊天里');
  }

  list(userId: string): ConversationSummary[] {
    const rows = this.database.all(
      `SELECT c.id, c.kind, c.created_by, c.updated_at, m.last_read_at
       FROM conversations c
       JOIN members m ON m.conversation_id = c.id AND m.user_id = ?
       ORDER BY c.updated_at DESC`,
      userId,
    );
    return rows.map((row) => {
      const id = String(row.id);
      const peer = this.peer(id, userId);
      const last = this.database.get(
        `SELECT sender_id, type, content, name FROM messages WHERE conversation_id = ? ORDER BY created_at DESC, id DESC LIMIT 1`,
        id,
      );
      const unread = this.database.get(
        `SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND sender_id != ? AND created_at > ?`,
        id,
        userId,
        Number(row.last_read_at) || 0,
      );
      return {
        id,
        kind: row.kind === 'direct' ? 'direct' : 'invite',
        createdBy: String(row.created_by),
        title: peer ? displayNameOf(peer) : '等待对方加入',
        peerId: peer?.id ?? null,
        preview: previewOf(last, Boolean(peer)),
        updatedAt: Number(row.updated_at),
        unread: Number(unread?.n || 0),
      };
    });
  }

  openDirect(userId: string, friendId: string): string {
    const self = this.requireFormal(userId);
    if (self.id === friendId) throw new BadRequestException('不能和自己聊天');
    if (!this.areFriends(userId, friendId)) throw new ForbiddenException('对方还不是好友');
    const existing = this.database.get(
      `SELECT c.id FROM conversations c
       JOIN members a ON a.conversation_id = c.id AND a.user_id = ?
       JOIN members b ON b.conversation_id = c.id AND b.user_id = ?
       WHERE c.kind = 'direct' LIMIT 1`,
      userId,
      friendId,
    );
    if (existing) return String(existing.id);
    const id = newId('c');
    const now = Date.now();
    this.database.tx(() => {
      this.database.run(
        `INSERT INTO conversations (id, kind, created_by, created_at, updated_at) VALUES (?, 'direct', ?, ?, ?)`,
        id,
        userId,
        now,
        now,
      );
      this.database.run(`INSERT INTO members (conversation_id, user_id, last_read_at, joined_at) VALUES (?, ?, 0, ?)`, id, userId, now);
      this.database.run(`INSERT INTO members (conversation_id, user_id, last_read_at, joined_at) VALUES (?, ?, 0, ?)`, id, friendId, now);
    });
    return id;
  }

  messages(conversationId: string, userId: string): { messages: ChatMessage[]; readAt: number; peerId: string | null } {
    this.assertMember(conversationId, userId);
    const readAt = Date.now();
    this.markRead(conversationId, userId, readAt);
    return { messages: this.loadMessages(conversationId, userId), readAt, peerId: this.peer(conversationId, userId)?.id ?? null };
  }

  markRead(conversationId: string, userId: string, readAt: number): void {
    this.database.run(
      `UPDATE members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ? AND last_read_at < ?`,
      readAt,
      conversationId,
      userId,
      readAt,
    );
  }

  send(conversationId: string, senderId: string, draft: ChatDraft): { message: ChatMessage; deletedIds: string[] } {
    this.assertMember(conversationId, senderId);
    if (!draft.persist) return { message: this.ephemeral(conversationId, senderId, draft), deletedIds: [] };
    const stored = this.keepMedia(draft);
    const now = Date.now();
    const id = newId('msg');
    let deletedIds: string[] = [];
    let removed: string[] = [];
    try {
      const quota = this.database.tx(() => {
        this.database.run(
          `INSERT INTO messages (id, conversation_id, sender_id, type, content, created_at, duration_ms, mime, name)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          id,
          conversationId,
          senderId,
          draft.type,
          stored.content,
          now,
          draft.durationMs ?? null,
          draft.mime ?? null,
          draft.name ?? null,
        );
        this.database.run('UPDATE conversations SET updated_at = ? WHERE id = ?', now, conversationId);
        return this.enforceQuota(senderId);
      });
      deletedIds = quota.ids;
      removed = quota.files;
    } catch (error) {
      if (stored.created) this.media.remove(stored.created);
      throw error;
    }
    this.forget(removed);
    const message = this.loadMessages(conversationId, senderId).find((item) => item.id === id);
    if (!message) throw new NotFoundException('消息没有保存');
    return { message, deletedIds };
  }

  openMedia(userId: string, name: string): { absolute: string; mime: string; size: number; disposition: string } {
    if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/.test(name)) throw new NotFoundException('已删除');
    const relative = `uploads/${name}`;
    const row = this.database.get(
      `SELECT conversation_id, mime, name, type FROM messages WHERE content = ? AND type IN ('image', 'file') LIMIT 1`,
      relative,
    );
    if (!row) throw new NotFoundException('已删除');
    this.assertMember(String(row.conversation_id), userId);
    const absolute = this.media.absolute(relative);
    if (!absolute || !this.media.exists(relative)) throw new NotFoundException('已删除');
    let size = 0;
    try {
      size = statSync(absolute).size;
    } catch {
      throw new NotFoundException('已删除');
    }
    const downloadName = row.name ? String(row.name) : row.type === 'image' ? '图片' : '文件';
    return { absolute, mime: safeMime(row.mime ? String(row.mime) : ''), size, disposition: contentDisposition(downloadName) };
  }

  friends(userId: string): { friends: FriendCard[]; incoming: FriendRequestCard[] } {
    const rows = this.database.all(
      `SELECT u.id, u.username, u.nickname, f.system
       FROM friendships f JOIN users u ON u.id = f.friend_id
       WHERE f.user_id = ? AND u.kind = 'formal'`,
      userId,
    );
    const friends = rows
      .map((row) => ({
        id: String(row.id),
        username: row.username ? String(row.username) : '',
        nickname: String(row.nickname || ''),
        displayName: displayNameOf({ username: row.username ? String(row.username) : null, nickname: String(row.nickname || '') }),
        system: isAdminUsername(row.username ? String(row.username) : null),
      }))
      .sort((a, b) => Number(b.system) - Number(a.system) || a.displayName.localeCompare(b.displayName, 'zh'));
    const incomingRows = this.database.all(
      `SELECT r.id, r.from_id, r.created_at, u.username, u.nickname
       FROM friend_requests r JOIN users u ON u.id = r.from_id
       WHERE r.to_id = ? AND r.status = 'pending'
       ORDER BY r.created_at DESC`,
      userId,
    );
    const incoming = incomingRows.map((row) => ({
      id: String(row.id),
      fromId: String(row.from_id),
      username: row.username ? String(row.username) : '',
      displayName: displayNameOf({ username: row.username ? String(row.username) : null, nickname: String(row.nickname || '') }),
      createdAt: Number(row.created_at),
    }));
    return { friends, incoming };
  }

  lookupUser(userId: string, username: string): FriendLookup {
    this.hitFriend(userId);
    const self = this.requireFormal(userId);
    if (self.username === username) throw new BadRequestException('不能添加自己');
    const target = this.users.findByUsername(username);
    if (!target || target.kind !== 'formal') throw new NotFoundException('没有这个用户');
    let relation: FriendLookup['relation'] = 'none';
    if (this.areFriends(userId, target.id)) relation = 'friend';
    else if (this.pendingRequest(userId, target.id)) relation = 'outgoing';
    else if (this.pendingRequest(target.id, userId)) relation = 'incoming';
    return {
      id: target.id,
      username: target.username || username,
      nickname: target.nickname,
      displayName: displayNameOf(target),
      relation,
    };
  }

  requestFriend(userId: string, username: string): void {
    this.hitFriend(userId);
    const self = this.requireFormal(userId);
    if (self.username === username) throw new BadRequestException('不能添加自己');
    if (isAdminUsername(username)) {
      this.ensureAdmin(userId);
      throw new ConflictException('已经是好友');
    }
    const target = this.users.findByUsername(username);
    if (!target || target.kind !== 'formal') throw new NotFoundException('没有这个用户');
    if (this.areFriends(userId, target.id)) throw new ConflictException('已经是好友');
    const reverse = this.pendingRequest(target.id, userId);
    if (reverse) {
      this.accept(userId, reverse);
      return;
    }
    if (this.pendingRequest(userId, target.id)) throw new ConflictException('申请已发送');
    this.database.run(
      `INSERT INTO friend_requests (id, from_id, to_id, status, created_at) VALUES (?, ?, ?, 'pending', ?)`,
      newId('fr'),
      userId,
      target.id,
      Date.now(),
    );
  }

  accept(userId: string, requestId: string): void {
    this.requireFormal(userId);
    const row = this.database.get(`SELECT id, from_id, to_id, status FROM friend_requests WHERE id = ?`, requestId);
    if (!row || String(row.to_id) !== userId || row.status !== 'pending') throw new NotFoundException('申请不存在');
    const fromId = String(row.from_id);
    const now = Date.now();
    this.database.tx(() => {
      this.database.run(`UPDATE friend_requests SET status = 'accepted' WHERE id = ?`, requestId);
      this.database.run(
        `UPDATE friend_requests SET status = 'accepted' WHERE from_id = ? AND to_id = ? AND status = 'pending'`,
        userId,
        fromId,
      );
      this.linkPair(userId, fromId, 0, now);
    });
  }

  reject(userId: string, requestId: string): void {
    this.requireFormal(userId);
    const row = this.database.get(`SELECT to_id, status FROM friend_requests WHERE id = ?`, requestId);
    if (!row || String(row.to_id) !== userId || row.status !== 'pending') throw new NotFoundException('申请不存在');
    this.database.run(`UPDATE friend_requests SET status = 'rejected' WHERE id = ?`, requestId);
  }

  mergeTemp(tempId: string, formalId: string): void {
    this.database.tx(() => {
      this.database.run('UPDATE messages SET sender_id = ? WHERE sender_id = ?', formalId, tempId);
      const memberships = this.database.all('SELECT conversation_id FROM members WHERE user_id = ?', tempId);
      for (const membership of memberships) {
        const conversationId = String(membership.conversation_id);
        const exists = this.database.get('SELECT 1 AS ok FROM members WHERE conversation_id = ? AND user_id = ?', conversationId, formalId);
        if (exists) this.database.run('DELETE FROM members WHERE conversation_id = ? AND user_id = ?', conversationId, tempId);
        else this.database.run('UPDATE members SET user_id = ? WHERE conversation_id = ? AND user_id = ?', formalId, conversationId, tempId);
      }
      this.database.run('DELETE FROM friendships WHERE user_id = ? OR friend_id = ?', tempId, tempId);
      this.database.run('DELETE FROM friend_requests WHERE from_id = ? OR to_id = ?', tempId, tempId);
    });
    const removed: string[] = [];
    this.database.tx(() => {
      removed.push(...this.enforceQuota(formalId).files);
    });
    this.forget(removed);
  }

  purgeUser(userId: string): void {
    const files: string[] = [];
    this.database.tx(() => {
      files.push(...this.storedOf('sender_id = ?', userId));
      this.database.run('DELETE FROM messages WHERE sender_id = ?', userId);
      this.database.run('DELETE FROM members WHERE user_id = ?', userId);
      this.database.run('DELETE FROM friendships WHERE user_id = ? OR friend_id = ?', userId, userId);
      this.database.run('DELETE FROM friend_requests WHERE from_id = ? OR to_id = ?', userId, userId);
      this.database.run('DELETE FROM users WHERE id = ?', userId);
      this.database.run(
        `DELETE FROM conversations WHERE id NOT IN (SELECT conversation_id FROM members)`,
      );
    });
    this.forget(files);
  }

  sweepTemps(): string[] {
    const ids = this.users.expiredTempIds();
    for (const id of ids) this.purgeUser(id);
    return ids;
  }

  isAbandonedInvite(conversationId: string): boolean {
    const conversation = this.database.get(`SELECT kind FROM conversations WHERE id = ?`, conversationId);
    if (!conversation || conversation.kind !== 'invite') return false;
    const members = this.database.get(`SELECT COUNT(*) AS n FROM members WHERE conversation_id = ?`, conversationId);
    const messages = this.database.get(`SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?`, conversationId);
    return Number(members?.n || 0) < 2 && Number(messages?.n || 0) === 0;
  }

  deleteConversation(conversationId: string): void {
    const files: string[] = [];
    this.database.tx(() => {
      files.push(...this.storedOf('conversation_id = ?', conversationId));
      this.database.run('DELETE FROM messages WHERE conversation_id = ?', conversationId);
      this.database.run('DELETE FROM members WHERE conversation_id = ?', conversationId);
      this.database.run('DELETE FROM conversations WHERE id = ?', conversationId);
    });
    this.forget(files);
  }

  clearMessages(conversationId: string, userId: string): void {
    this.assertMember(conversationId, userId);
    const files = this.storedOf('conversation_id = ?', conversationId);
    this.database.run('DELETE FROM messages WHERE conversation_id = ?', conversationId);
    this.forget(files);
  }

  private ephemeral(conversationId: string, senderId: string, draft: ChatDraft): ChatMessage {
    const sender = this.users.findStored(senderId);
    return {
      id: newId('msg'),
      conversationId,
      senderId,
      senderName: sender ? displayNameOf(sender) : '对方',
      type: 'text',
      content: draft.content,
      createdAt: Date.now(),
      read: false,
    };
  }

  private loadMessages(conversationId: string, userId: string): ChatMessage[] {
    const peerRead = this.peerReadAt(conversationId, userId);
    const rows = this.database.all(
      `SELECT id, conversation_id, sender_id, type, content, created_at, duration_ms, mime, name
       FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, id ASC`,
      conversationId,
    );
    return rows.map((row) => {
      const senderId = String(row.sender_id);
      const sender = this.users.findStored(senderId);
      const type = messageType(row.type);
      let content = String(row.content);
      let missing = false;
      if ((type === 'image' || type === 'file') && this.media.isStored(content)) {
        if (this.media.exists(content)) content = `/api/media/${this.media.publicName(content)}`;
        else {
          content = '';
          missing = true;
        }
      }
      const message: ChatMessage = {
        id: String(row.id),
        conversationId,
        senderId,
        senderName: sender ? displayNameOf(sender) : '对方',
        type,
        content,
        createdAt: Number(row.created_at),
        read: senderId === userId && peerRead >= Number(row.created_at),
      };
      if (missing) message.missing = true;
      if (row.duration_ms != null) message.durationMs = Number(row.duration_ms);
      if (row.mime != null) message.mime = String(row.mime);
      if (row.name != null && String(row.name)) message.name = String(row.name);
      return message;
    });
  }

  private peer(conversationId: string, userId: string): StoredUser | null {
    const row = this.database.get('SELECT user_id FROM members WHERE conversation_id = ? AND user_id != ? LIMIT 1', conversationId, userId);
    if (!row) return null;
    return this.users.findStored(String(row.user_id));
  }

  private peerReadAt(conversationId: string, userId: string): number {
    const row = this.database.get(
      'SELECT last_read_at FROM members WHERE conversation_id = ? AND user_id != ? LIMIT 1',
      conversationId,
      userId,
    );
    return row ? Number(row.last_read_at) : 0;
  }

  private pendingRequest(fromId: string, toId: string): string | null {
    const row = this.database.get(
      `SELECT id FROM friend_requests WHERE from_id = ? AND to_id = ? AND status = 'pending'`,
      fromId,
      toId,
    );
    return row ? String(row.id) : null;
  }

  private areFriends(left: string, right: string): boolean {
    const row = this.database.get('SELECT 1 AS ok FROM friendships WHERE user_id = ? AND friend_id = ?', left, right);
    return Boolean(row);
  }

  private requireFormal(userId: string): StoredUser {
    const user = this.users.findStored(userId);
    if (!user || user.kind !== 'formal') throw new ForbiddenException('请先登录');
    return user;
  }

  private linkAdmin(userId: string, adminId: string): void {
    if (!adminId || userId === adminId) return;
    this.linkPair(userId, adminId, 1, Date.now());
  }

  private linkPair(left: string, right: string, system: number, now: number): void {
    this.database.run(
      `INSERT OR IGNORE INTO friendships (user_id, friend_id, system, created_at) VALUES (?, ?, ?, ?)`,
      left,
      right,
      system,
      now,
    );
    this.database.run(
      `INSERT OR IGNORE INTO friendships (user_id, friend_id, system, created_at) VALUES (?, ?, ?, ?)`,
      right,
      left,
      system,
      now,
    );
  }

  private enforceQuota(senderId: string): { ids: string[]; files: string[] } {
    const user = this.users.findStored(senderId);
    if (!user || isAdminUsername(user.username)) return { ids: [], files: [] };
    const ids: string[] = [];
    const files: string[] = [];
    const texts = this.database.all(
      `SELECT id, content FROM messages WHERE sender_id = ? AND type = 'text' ORDER BY created_at ASC, id ASC`,
      senderId,
    );
    let used = 0;
    const keep = new Set<string>();
    for (let index = texts.length - 1; index >= 0; index -= 1) {
      const units = textUnits(String(texts[index].content));
      if (used + units > TEXT_QUOTA) break;
      used += units;
      keep.add(String(texts[index].id));
    }
    for (const row of texts) {
      const id = String(row.id);
      if (keep.has(id)) continue;
      const content = String(row.content || '');
      this.database.run('DELETE FROM messages WHERE id = ?', id);
      ids.push(id);
      if (this.media.isStored(content)) files.push(content);
    }
    for (const type of ['voice', 'image', 'file'] as const) {
      const quota = type === 'voice' ? VOICE_QUOTA : type === 'image' ? IMAGE_QUOTA : FILE_QUOTA;
      const trimmed = this.trimCount(senderId, type, quota);
      ids.push(...trimmed.ids);
      files.push(...trimmed.files);
    }
    return { ids, files };
  }

  private trimCount(senderId: string, type: 'voice' | 'image' | 'file', quota: number): { ids: string[]; files: string[] } {
    const rows = this.database.all(
      `SELECT id, content FROM messages WHERE sender_id = ? AND type = ? ORDER BY created_at ASC, id ASC`,
      senderId,
      type,
    );
    const ids: string[] = [];
    const files: string[] = [];
    const extra = rows.length - quota;
    for (let index = 0; index < extra; index += 1) {
      const id = String(rows[index].id);
      const content = String(rows[index].content || '');
      this.database.run('DELETE FROM messages WHERE id = ?', id);
      ids.push(id);
      if (this.media.isStored(content)) files.push(content);
    }
    return { ids, files };
  }

  private relocateMedia(): void {
    const rows = this.database.all(`SELECT id, type, content, mime, name FROM messages WHERE type IN ('image', 'file')`);
    for (const row of rows) {
      const content = String(row.content || '');
      if (!content || this.media.isStored(content)) continue;
      try {
        const relative = this.writeMedia(row.type === 'file' ? 'file' : 'image', content, row.mime ? String(row.mime) : undefined, row.name ? String(row.name) : undefined);
        if (!relative) continue;
        this.database.run('UPDATE messages SET content = ? WHERE id = ? AND content = ?', relative, String(row.id), content);
      } catch {
        /* 单条旧消息搬不走时继续，仍按原来的内容显示 */
      }
    }
  }

  private keepMedia(draft: ChatDraft): { content: string; created: string } {
    if (draft.type !== 'image' && draft.type !== 'file') return { content: draft.content, created: '' };
    const relative = this.writeMedia(draft.type, draft.content, draft.mime, draft.name);
    if (!relative) throw new BadRequestException(draft.type === 'image' ? '图片无效' : '文件无效');
    return { content: relative, created: relative };
  }

  private writeMedia(type: 'image' | 'file', content: string, mime?: string, name?: string): string | null {
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(content)) return null;
    const bytes = Buffer.from(content, 'base64');
    if (!bytes.length) return null;
    return this.media.save(bytes, type === 'image' ? imageExt(mime) : fileExt(name));
  }

  private storedOf(where: string, ...params: Array<string | number>): string[] {
    return this.database
      .all(`SELECT content FROM messages WHERE ${where}`, ...params)
      .map((row) => String(row.content || ''))
      .filter((content) => this.media.isStored(content));
  }

  private forget(paths: string[]): void {
    for (const item of paths) this.media.remove(item);
  }

  private hitFriend(userId: string): void {
    const now = Date.now();
    const recent = (this.friendHits.get(userId) ?? []).filter((stamp) => now - stamp < 60_000);
    if (recent.length >= 8) throw new BadRequestException('尝试次数过多，请稍后再试');
    recent.push(now);
    this.friendHits.set(userId, recent);
  }
}

function messageType(value: unknown): 'text' | 'voice' | 'image' | 'file' {
  if (value === 'voice' || value === 'image' || value === 'file') return value;
  return 'text';
}

function imageExt(mime?: string): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/gif') return 'gif';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

function fileExt(name?: string): string {
  const ext = (name || '').split('.').pop()?.toLowerCase() || '';
  if (!/^[a-z0-9]{1,8}$/.test(ext)) return 'bin';
  if (ext === 'html' || ext === 'svg' || ext === 'js' || ext === 'mjs') return 'bin';
  return ext;
}

function safeMime(mime: string): string {
  const value = mime.split(';')[0].trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(value)) return 'application/octet-stream';
  if (value === 'text/html' || value === 'image/svg+xml') return 'application/octet-stream';
  return value;
}

function contentDisposition(filename: string): string {
  const cleaned = filename.replace(/[\r\n"]/g, '').slice(0, 120) || '文件';
  const ascii = cleaned.replace(/[^\x20-\x7e]/g, '_') || 'file';
  return `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(cleaned)}`;
}

function previewOf(last: Record<string, unknown> | undefined, hasPeer: boolean): string {
  if (!last) return hasPeer ? '点击开始聊天' : '邀请对方加入';
  if (last.type === 'voice') return '[语音]';
  if (last.type === 'image') return '[图片]';
  if (last.type === 'file') {
    const name = typeof last.name === 'string' ? last.name : '';
    return name ? `[文件] ${name}` : '[文件]';
  }
  return String(last.content || '').replace(/[\r\n]+/g, ' ');
}
