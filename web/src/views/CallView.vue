<template>
  <WxFrame mode="chat">
    <template #sessions>
      <SessionList :active-id="conversationId" :live-text="liveText" :live-at="liveAt" />
    </template>

    <section v-if="phase === 'boot'" class="wx-ended"><p>正在连接</p></section>
    <section v-else-if="phase === 'ended'" class="wx-ended">
      <template v-if="!hideReplaced">
        <p>{{ endedReason }}</p>
        <button type="button" @click="router.push('/')">返回消息</button>
      </template>
    </section>
    <section
      v-else
      class="wx-chat"
      @dragover="onDragOver"
      @drop="onDrop"
    >
      <header class="wx-nav">
        <button class="wx-back" type="button" aria-label="返回" @click="leaveChat">
          <WxIcon name="back" />
        </button>
        <h1>{{ peerName || (invitePath ? '等待对方加入' : '聊天') }}</h1>
        <span class="wx-nav-actions">
          <button type="button" aria-label="视频通话" @click="onVideo">
            <WxIcon name="video" />
          </button>
          <button type="button" aria-label="更多" @click.stop="menuOpen = !menuOpen">
            <WxIcon name="more" />
          </button>
        </span>
      </header>
      <div v-if="menuOpen" class="wx-pop-mask" @click="menuOpen = false"></div>
      <div v-if="menuOpen" class="wx-pop">
        <button type="button" @click="askClear('local')">清空本地聊天记录</button>
        <button type="button" @click="askClear('all')">清空全部聊天记录</button>
        <button v-if="invitePath" type="button" @click="copyLink">复制邀请链接</button>
        <button v-if="peerName" type="button" @click="endChat">结束聊天</button>
        <button v-if="invitePath && !peerName" class="danger" type="button" @click="closeChat">结束聊天</button>
      </div>
      <p v-if="peerReconnecting" class="wx-banner">对方正在重连</p>
      <div ref="scroller" class="wx-msgs" @scroll="onMsgsScroll">
        <p v-if="messages.length === 0" class="wx-system">可以发消息、语音，或点右上角视频通话</p>
        <section v-if="invitePath && !peerJoined" class="wx-invite">
          <p>把链接发给对方，打开就能聊天、发语音、打视频。对方不在线也能收到消息。</p>
          <p class="wx-url">{{ link }}</p>
          <button type="button" @click="copyLink">复制邀请链接</button>
        </section>
        <template v-for="(message, index) in messages" :key="message.id">
          <p v-if="showTime(index)" class="wx-time">{{ formatStamp(message.createdAt) }}</p>
          <p v-if="message.recalled" class="wx-system">{{ message.senderId === selfId ? '你撤回了一条消息' : '对方撤回了一条消息' }}</p>
          <p v-else-if="message.type === 'system'" class="wx-system">{{ message.content }}</p>
          <div v-else class="wx-row" :class="{ mine: message.senderId === selfId }">
            <span class="wx-avatar" :style="{ background: avatarColor(avatarName(message)) }">{{ initial(avatarName(message)) }}</span>
            <div class="wx-msg-col">
              <button
                v-if="message.type === 'voice'"
                type="button"
                class="wx-voice"
                :style="{ width: voiceWidth(message) }"
                @click="playVoice(message)"
              >
                <i :class="{ playing: playingId === message.id }"></i>
                <span>{{ voiceSeconds(message) }}"</span>
              </button>
              <button
                v-else-if="message.type === 'image' && message.missing"
                type="button"
                class="wx-photo wx-gone"
                @click="openPreview(message)"
              >
                已删除
              </button>
              <div v-else-if="message.type === 'image'" class="wx-media">
                <img
                  class="wx-photo"
                  :src="mediaSrc(message)"
                  alt="图片"
                  @click="openPreview(message)"
                  @load="stickToBottom"
                />
                <div v-if="xferOf(message)" class="wx-xfer" :class="{ fail: Boolean(xferOf(message)?.error) }">
                  <div class="wx-xfer-bar" :class="{ indeterminate: xferOf(message)?.indeterminate }">
                    <i :style="{ width: `${xferOf(message)?.percent || 0}%` }"></i>
                  </div>
                  <small>{{ xferText(message) }}</small>
                </div>
              </div>
              <div v-else-if="message.type === 'file'" class="wx-media">
                <button type="button" class="wx-file" @click="openPreview(message)">
                  <span class="wx-file-mark" :data-kind="fileMark(message.name, message.mime).kind">{{ fileMark(message.name, message.mime).label }}</span>
                  <span class="wx-file-meta">
                    <strong>{{ message.missing ? '已删除' : message.name || '文件' }}</strong>
                    <small>{{ fileHint(message) }}</small>
                  </span>
                </button>
                <div v-if="xferOf(message)" class="wx-xfer" :class="{ fail: Boolean(xferOf(message)?.error) }">
                  <div class="wx-xfer-bar" :class="{ indeterminate: xferOf(message)?.indeterminate }">
                    <i :style="{ width: `${xferOf(message)?.percent || 0}%` }"></i>
                  </div>
                  <small>{{ xferText(message) }}</small>
                </div>
              </div>
              <p v-else class="wx-bubble">{{ message.content }}</p>
              <span class="wx-msg-actions">
                <button v-if="message.type === 'text'" type="button" class="wx-copy" @click="copyMessage(message)">复制</button>
                <button v-if="canRecall(message)" type="button" class="wx-copy" @click="askAction('recall', message)">撤回</button>
                <button type="button" class="wx-copy" @click="askAction('hide', message)">删除</button>
              </span>
              <em v-if="message.senderId === selfId" class="wx-read" :class="{ on: message.read }">{{ message.read ? '已读' : '未读' }}</em>
            </div>
          </div>
        </template>
      </div>
      <div v-if="dragDepth" class="wx-drop">松开添加到输入框</div>
      <form class="wx-compose" :class="{ safe: !emojiOpen && !plusOpen }" @submit.prevent="send">
        <div v-if="pending.length" class="wx-pending">
          <div v-for="item in pending" :key="item.id" class="wx-pending-item" :title="item.name">
            <div class="wx-pending-face">
              <img v-if="item.kind === 'image'" :src="item.url" alt="" />
              <span v-else class="wx-file-mark" :data-kind="fileMark(item.name, item.mime).kind">{{ fileMark(item.name, item.mime).label }}</span>
              <button type="button" class="wx-pending-x" aria-label="移除" @click="dropPending(item.id)">×</button>
            </div>
            <span v-if="item.kind === 'file'" class="wx-pending-name">{{ shortFileName(item.name) }}</span>
          </div>
        </div>
        <div class="wx-compose-bar">
        <button class="wx-icon-btn" type="button" :aria-label="voiceMode ? '键盘' : '语音'" @click="toggleVoice">
          <WxIcon :name="voiceMode ? 'keyboard' : 'mic'" />
        </button>
        <button
          v-if="voiceMode"
          class="wx-hold"
          :class="{ holding, cancel: canceling }"
          type="button"
          @pointerdown="holdStart"
          @pointermove="holdMove"
          @pointerup="holdEnd"
          @pointercancel="holdEnd"
          @contextmenu.prevent
        >
          {{ holding ? '松开 结束' : '按住 说话' }}
        </button>
        <textarea
          v-else
          ref="inputRef"
          v-model="draft"
          rows="1"
          enterkeyhint="send"
          placeholder=""
          @focus="emojiOpen = false; plusOpen = false"
          @keydown="onDraftKey"
          @paste="onPaste"
          @input="fitDraft"
        />
        <button class="wx-icon-btn" type="button" aria-label="表情" @click="toggleEmoji">
          <WxIcon :name="emojiOpen ? 'keyboard' : 'emoji'" />
        </button>
        <button v-if="canSend" class="wx-send" type="submit">发送</button>
        <button v-else class="wx-icon-btn" type="button" aria-label="更多功能" @click="togglePlus">
          <WxIcon name="plus" />
        </button>
        </div>
      </form>
      <EmojiPanel v-if="emojiOpen" @pick="insertEmoji" @backspace="backspace" />
      <div v-if="plusOpen" class="wx-plus">
        <button type="button" @click="imageInput?.click()">
          <span class="wx-plus-face"><WxIcon name="image" /></span>
          <span>图片</span>
        </button>
        <button type="button" @click="fileInput?.click()">
          <span class="wx-plus-face"><WxIcon name="file" /></span>
          <span>文件</span>
        </button>
      </div>
      <input ref="imageInput" class="wx-file-input" type="file" accept="image/jpeg,image/png,image/gif,image/webp" multiple @change="onPick($event, 'image')" />
      <input ref="fileInput" class="wx-file-input" type="file" multiple @change="onPick($event, 'file')" />
    </section>

    <div v-if="inCall" class="wx-call" :class="phase">
      <video v-show="phase === 'active'" ref="remoteVideo" class="wx-remote" autoplay playsinline />
      <video ref="localVideo" class="wx-local" :class="{ show: showLocal }" autoplay playsinline muted />
      <header v-if="phase === 'active'" class="wx-call-top">
        <strong>{{ peerName || '对方' }}</strong>
        <p>{{ durationText }}</p>
        <p v-if="deviceLine" class="wx-devices">{{ deviceLine }}</p>
        <button v-if="camState === 'ready'" type="button" @click="flipCam">翻转</button>
      </header>
      <div v-if="phase !== 'active' || !hasRemoteVideo" class="wx-peer">
        <span class="wx-avatar xl" :style="{ background: avatarColor(peerName || '对方') }">{{ initial(peerName || '对方') }}</span>
        <template v-if="phase !== 'active'">
          <h2>{{ peerName || '对方' }}</h2>
          <p>{{ phase === 'incoming' ? '邀请你视频通话' : '等待对方接受邀请' }}</p>
          <p v-if="deviceLine" class="wx-devices">{{ deviceLine }}</p>
        </template>
      </div>
      <div class="wx-call-actions">
        <template v-if="phase === 'incoming'">
          <button class="wx-round reject" type="button" :disabled="busy" @click="reject">
            <span class="face"><WxIcon name="phone" /></span>
            <small>拒绝</small>
          </button>
          <button class="wx-round accept" type="button" :disabled="busy" @click="accept">
            <span class="face"><WxIcon name="video" /></span>
            <small>接听</small>
          </button>
        </template>
        <button v-else-if="phase === 'outgoing'" class="wx-round hang" type="button" @click="hangup">
          <span class="face"><WxIcon name="phone" /></span>
          <small>取消</small>
        </button>
        <template v-else>
          <button class="wx-round" :class="deviceClass(micState, micOn)" type="button" @click="toggleMic">
            <span class="face"><WxIcon name="mic" /></span>
            <small>{{ deviceLabel(micState, micOn, '麦克风') }}</small>
          </button>
          <button class="wx-round hang" type="button" @click="hangup">
            <span class="face"><WxIcon name="phone" /></span>
            <small>挂断</small>
          </button>
          <button class="wx-round" :class="deviceClass(camState, camOn)" type="button" @click="toggleCam">
            <span class="face"><WxIcon name="cam" /></span>
            <small>{{ deviceLabel(camState, camOn, '摄像头') }}</small>
          </button>
        </template>
      </div>
    </div>

    <div v-if="holding" class="wx-record" :class="{ cancel: canceling }">
      <strong>{{ canceling ? '松开手指，取消发送' : '手指上滑，取消发送' }}</strong>
    </div>
    <div v-if="previewItem" class="wx-viewer" @click.self="closePreview">
      <button type="button" class="wx-viewer-close" @click="closePreview">关闭</button>
      <button v-if="previewIndex > 0" type="button" class="wx-viewer-nav prev" aria-label="上一张" @click="stepPreview(-1)">‹</button>
      <div class="wx-viewer-stage">
        <p v-if="previewItem.missing" class="wx-viewer-gone">已删除</p>
        <img v-else-if="previewItem.type === 'image'" :src="mediaSrc(previewItem)" alt="图片" />
        <div v-else class="wx-viewer-file">
          <span class="wx-file-mark" :data-kind="fileMark(previewItem.name, previewItem.mime).kind">{{ fileMark(previewItem.name, previewItem.mime).label }}</span>
          <strong>{{ previewItem.name || '文件' }}</strong>
        </div>
      </div>
      <button v-if="previewIndex < gallery.length - 1" type="button" class="wx-viewer-nav next" aria-label="下一张" @click="stepPreview(1)">›</button>
      <button type="button" class="wx-viewer-down" :disabled="previewItem.missing" @click="downloadMessage(previewItem)">下载</button>
    </div>
    <p v-if="toast" class="wx-toast">{{ toast }}</p>

    <div v-if="shareOpen || clearAsk || actionAsk" class="wx-mask" @click.self="closeSheets">
      <div class="wx-sheet">
        <template v-if="shareOpen">
          <h3>对方还没进来</h3>
          <p class="wx-url">{{ link }}</p>
          <button class="wx-green" type="button" @click="copyLink">复制邀请链接</button>
        </template>
        <template v-else-if="actionAsk">
          <h3>{{ actionAsk.kind === 'recall' ? '撤回消息' : '删除消息' }}</h3>
          <p v-if="actionAsk.kind === 'recall'">撤回后聊天双方都看不到这条消息。</p>
          <p v-else>删除后只从你这边的聊天记录去掉，对方仍能看到。</p>
          <button class="danger" type="button" @click="confirmAction">{{ actionAsk.kind === 'recall' ? '撤回' : '删除' }}</button>
        </template>
        <template v-else>
          <h3>{{ clearAsk === 'local' ? '清空本地聊天记录' : '清空全部聊天记录' }}</h3>
          <p v-if="clearAsk === 'local'">只删除这台设备上的记录。服务器上的消息还在，但这台设备不再显示。</p>
          <p v-else>同时删除服务器和这台设备上的记录，对方打开这个聊天也会被清掉。</p>
          <button class="danger" type="button" :disabled="clearing" @click="confirmClear">清空</button>
        </template>
        <button type="button" @click="closeSheets">取消</button>
      </div>
    </div>
  </WxFrame>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import EmojiPanel from '../components/EmojiPanel.vue';
import SessionList from '../components/SessionList.vue';
import WxFrame from '../components/WxFrame.vue';
import WxIcon from '../components/WxIcon.vue';
import { apiUrl, clearMessages, downloadBlob, hideConversation, uploadFile } from '../api';
import { useCall, type DeviceState } from '../composables/useCall';
import type { ChatMessage } from '../types';
import { avatarColor, fileMark, formatStamp, initial, messagePreview, shortFileName } from '../ui';

const route = useRoute();
const router = useRouter();
const conversationId = computed(() => String(route.params.conversationId || ''));
const localVideo = ref<HTMLVideoElement | null>(null);
const remoteVideo = ref<HTMLVideoElement | null>(null);
const scroller = ref<HTMLElement | null>(null);
const inputRef = ref<HTMLTextAreaElement | null>(null);
const draft = ref('');
const emojiOpen = ref(false);
const voiceMode = ref(false);
const shareOpen = ref(false);
const menuOpen = ref(false);
const clearAsk = ref<'' | 'local' | 'all'>('');
const plusOpen = ref(false);
const actionAsk = ref<{ kind: 'recall' | 'hide'; message: ChatMessage } | null>(null);
const transfers = ref<Record<string, TransferState>>({});
const pinBottom = ref(true);
const imageInput = ref<HTMLInputElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const pending = ref<PendingMedia[]>([]);
const dragDepth = ref(0);
const previewId = ref('');
const sending = ref(false);
const clearing = ref(false);
const holding = ref(false);
const canceling = ref(false);
const pressed = ref(false);
const toast = ref('');
const playingId = ref<string | null>(null);
const now = ref(Date.now());
const audio = new Audio();
const urls = new Map<string, string>();
const aborts = new Map<string, AbortController>();
let clockTimer = 0;
let maxTimer = 0;
let dragTimer = 0;
let recorder: MediaRecorder | null = null;
let recordStream: MediaStream | null = null;
let chunks: Blob[] = [];
let recordStarted = 0;
let startY = 0;
let holdGen = 0;

const {
  phase,
  selfId,
  selfName,
  peerName,
  peerJoined,
  invitePath,
  messages,
  error,
  notice,
  endedReason,
  endedCode,
  micOn,
  camOn,
  micState,
  camState,
  hasRemoteVideo,
  connectedAt,
  peerReconnecting,
  busy,
  inviteCall,
  accept,
  reject,
  hangup,
  closeRoom,
  toggleMic,
  toggleCam,
  flipCam,
  sendChat,
  sendVoice,
  sendMedia,
  appendLocal,
  removeLocal,
  recallMessage,
  hideMessage,
  clearLocalHistory,
  wipeHistory,
} = useCall(conversationId, { local: localVideo, remote: remoteVideo });

const mobileQuery = window.matchMedia('(max-width: 899px), (hover: none) and (pointer: coarse)');
const narrow = ref(mobileQuery.matches);
const hideReplaced = computed(() => narrow.value && endedCode.value === 'replaced');
const inCall = computed(() => phase.value === 'outgoing' || phase.value === 'incoming' || phase.value === 'active');
const showLocal = computed(() => camState.value === 'ready' && camOn.value && (phase.value === 'active' || phase.value === 'outgoing'));
const link = computed(() => {
  if (!invitePath.value) return '';
  const prefix = import.meta.env.BASE_URL.replace(/\/$/, '');
  return `${location.origin}${prefix}${invitePath.value}`;
});
const liveText = computed(() => {
  const last = messages.value[messages.value.length - 1];
  if (!last || last.type === 'system') return '';
  return messagePreview(last);
});
const liveAt = computed(() => messages.value[messages.value.length - 1]?.createdAt || 0);
const durationText = computed(() => {
  if (!connectedAt.value) return '接通中';
  const total = Math.max(0, Math.floor((now.value - connectedAt.value) / 1000));
  const minutes = String(Math.floor(total / 60)).padStart(2, '0');
  const seconds = String(total % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
});
const deviceLine = computed(() => {
  const parts = [devicePhrase('摄像头', camState.value), devicePhrase('麦克风', micState.value)].filter(Boolean);
  return parts.join(' · ');
});
const canSend = computed(() => Boolean(draft.value.trim() || pending.value.length));
const gallery = computed(() =>
  messages.value.filter((item) => !item.recalled && !item.pending && !item.missing && (item.type === 'image' || item.type === 'file')),
);
const previewIndex = computed(() => gallery.value.findIndex((item) => item.id === previewId.value));
const previewItem = computed(() => (previewIndex.value >= 0 ? gallery.value[previewIndex.value] : null));

watch(
  messages,
  (rows) => {
    const ids = new Set(rows.map((item) => item.id));
    for (const id of Object.keys(transfers.value)) {
      const item = transfers.value[id];
      if (item.kind === 'upload' && !item.error && !ids.has(id)) clearTransfer(id);
    }
    for (const [id, url] of [...urls.entries()]) {
      if (!id.startsWith('local_') || ids.has(id)) continue;
      URL.revokeObjectURL(url);
      urls.delete(id);
    }
  },
);

watch(draft, () => {
  void nextTick(fitDraft);
});

watch(conversationId, () => {
  pinBottom.value = true;
  draft.value = '';
  clearPending();
  previewId.value = '';
  dragDepth.value = 0;
  emojiOpen.value = false;
  plusOpen.value = false;
  menuOpen.value = false;
  shareOpen.value = false;
  clearAsk.value = '';
  actionAsk.value = null;
  abortAllTransfers();
  transfers.value = {};
  audio.pause();
  playingId.value = null;
  urls.forEach((url) => URL.revokeObjectURL(url));
  urls.clear();
  if (holding.value || pressed.value) {
    pressed.value = false;
    holding.value = false;
    canceling.value = true;
    holdGen += 1;
    window.clearTimeout(maxTimer);
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    recordStream?.getTracks().forEach((track) => track.stop());
    recorder = null;
    recordStream = null;
  }
});

watch(
  () => [conversationId.value, phase.value, messages.value.length, messages.value[messages.value.length - 1]?.id] as const,
  ([id, current], previous) => {
    if (current === 'boot' || current === 'ended') return;
    const entered = !previous || previous[0] !== id || previous[1] === 'boot' || previous[1] === 'ended';
    if (entered) pinBottom.value = true;
    stickToBottom();
  },
  { flush: 'post' },
);

watch([notice, error], () => {
  const text = error.value || notice.value;
  if (!text) return;
  toast.value = text;
  window.setTimeout(() => {
    if (toast.value === text) toast.value = '';
    if (error.value === text) error.value = '';
    if (notice.value === text) notice.value = '';
  }, text.length > 16 ? 5000 : 2200);
});

function onResize(): void {
  narrow.value = mobileQuery.matches;
}

watch(hideReplaced, (hide) => {
  if (hide) void router.replace('/');
});

onMounted(() => {
  window.addEventListener('resize', onResize);
  window.addEventListener('keydown', onPreviewKey);
  clockTimer = window.setInterval(() => {
    now.value = Date.now();
  }, 1000);
  audio.onended = () => {
    playingId.value = null;
  };
});

onUnmounted(() => {
  window.removeEventListener('resize', onResize);
  window.removeEventListener('keydown', onPreviewKey);
  window.clearInterval(clockTimer);
  window.clearTimeout(maxTimer);
  window.clearTimeout(dragTimer);
  audio.pause();
  abortAllTransfers();
  urls.forEach((url) => URL.revokeObjectURL(url));
  clearPending();
  recordStream?.getTracks().forEach((track) => track.stop());
});

onBeforeRouteLeave(async () => {
  if (phase.value === 'incoming') await reject();
  else if (phase.value === 'active' || phase.value === 'outgoing') await hangup();
});

function avatarName(message: ChatMessage): string {
  if (message.senderId === selfId.value) return selfName.value || '我';
  return message.senderName || peerName.value || '对方';
}

function showTime(index: number): boolean {
  const current = messages.value[index];
  if (!current || current.type === 'system') return false;
  const prev = messages.value
    .slice(0, index)
    .reverse()
    .find((item) => item.type !== 'system');
  if (!prev) return true;
  return current.createdAt - prev.createdAt > 5 * 60 * 1000;
}

function devicePhrase(name: string, state: DeviceState): string {
  if (state === 'missing') return `${name}未找到`;
  if (state === 'denied') return `${name}未授权`;
  if (state === 'unavailable') return `${name}不可用`;
  return '';
}

function deviceLabel(state: DeviceState, on: boolean, name: string): string {
  if (state === 'missing') return '未找到';
  if (state === 'denied') return '未授权';
  if (state === 'unavailable') return '不可用';
  if (state !== 'ready') return '检测中';
  return on ? name : '已关闭';
}

function deviceClass(state: DeviceState, on: boolean): Record<string, boolean> {
  return {
    bad: state === 'missing' || state === 'denied' || state === 'unavailable',
    off: state === 'ready' && !on,
  };
}

function leaveChat(): void {
  void router.push('/');
}

function onVideo(): void {
  if (!peerJoined.value) {
    shareOpen.value = true;
    return;
  }
  void inviteCall();
}

function toggleVoice(): void {
  voiceMode.value = !voiceMode.value;
  emojiOpen.value = false;
  plusOpen.value = false;
}

function toggleEmoji(): void {
  emojiOpen.value = !emojiOpen.value;
  if (emojiOpen.value) {
    plusOpen.value = false;
    voiceMode.value = false;
    inputRef.value?.blur();
  }
}

function togglePlus(): void {
  plusOpen.value = !plusOpen.value;
  if (plusOpen.value) {
    emojiOpen.value = false;
    inputRef.value?.blur();
  }
}

function stickToBottom(): void {
  const el = scroller.value;
  if (!el || !pinBottom.value) return;
  el.scrollTop = el.scrollHeight;
}

function onMsgsScroll(): void {
  const el = scroller.value;
  if (!el) return;
  pinBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
}

function onDraftKey(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  void send();
}

function fitDraft(): void {
  const el = inputRef.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
}

function insertEmoji(emoji: string): void {
  const el = inputRef.value;
  const start = el?.selectionStart ?? draft.value.length;
  const end = el?.selectionEnd ?? start;
  draft.value = `${draft.value.slice(0, start)}${emoji}${draft.value.slice(end)}`;
  void nextTick(() => {
    const pos = start + emoji.length;
    el?.focus();
    el?.setSelectionRange(pos, pos);
  });
}

function backspace(): void {
  draft.value = [...draft.value].slice(0, -1).join('');
}

function onPick(event: Event, force: 'image' | 'file'): void {
  const input = event.target as HTMLInputElement;
  const files = [...(input.files || [])];
  input.value = '';
  plusOpen.value = false;
  addIncoming(files, force);
}

function onPaste(event: ClipboardEvent): void {
  const files = clipboardFiles(event);
  if (!files.length) return;
  event.preventDefault();
  addIncoming(files);
}

function onDragOver(event: DragEvent): void {
  if (!draggingFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  dragDepth.value = 1;
  window.clearTimeout(dragTimer);
  dragTimer = window.setTimeout(() => {
    dragDepth.value = 0;
  }, 120);
}

function onDrop(event: DragEvent): void {
  event.preventDefault();
  window.clearTimeout(dragTimer);
  dragDepth.value = 0;
  addIncoming([...(event.dataTransfer?.files || [])]);
}

function draggingFiles(event: DragEvent): boolean {
  return [...(event.dataTransfer?.types || [])].includes('Files');
}

function clipboardFiles(event: ClipboardEvent): File[] {
  const data = event.clipboardData;
  if (!data) return [];
  const listed = [...data.files];
  if (listed.length) return listed;
  const files: File[] = [];
  for (const item of data.items) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  return files;
}

function addIncoming(files: File[], force?: 'image' | 'file'): void {
  let skipped = '';
  for (const file of files) {
    const imageType = imageMime(file);
    const asImage = force === 'file' ? false : force === 'image' || Boolean(imageType);
    if (asImage && !imageType) {
      skipped = '暂不支持这种图片';
      continue;
    }
    if (!asImage && file.size > FILE_MAX) {
      skipped = '文件太大，请换一个小于 100MB 的文件';
      continue;
    }
    const mime = asImage ? imageType : file.type.split(';')[0].trim().toLowerCase() || 'application/octet-stream';
    const ready = asImage ? asImageFile(file, mime) : file;
    pending.value = [
      ...pending.value,
      {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        kind: asImage ? 'image' : 'file',
        file: ready,
        name: ready.name || (asImage ? '图片' : '文件'),
        mime,
        url: asImage ? URL.createObjectURL(ready) : '',
      },
    ];
  }
  if (skipped) error.value = skipped;
  emojiOpen.value = false;
}

function imageMime(file: File): string {
  const mime = file.type.split(';')[0].trim().toLowerCase();
  if (IMAGE_TYPES.has(mime)) return mime;
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  return '';
}

function asImageFile(file: File, mime: string): File {
  if ((file.type || '').split(';')[0].trim().toLowerCase() === mime) return file;
  return new File([file], file.name || '图片', { type: mime });
}

function dropPending(id: string): void {
  const item = pending.value.find((entry) => entry.id === id);
  if (item?.url) URL.revokeObjectURL(item.url);
  pending.value = pending.value.filter((entry) => entry.id !== id);
}

function clearPending(): void {
  for (const item of pending.value) {
    if (item.url) URL.revokeObjectURL(item.url);
  }
  pending.value = [];
}

async function prepareImage(file: File): Promise<{ content: string; mime: string }> {
  if (!file.type.startsWith('image/')) throw new Error('暂不支持这种图片');
  if (file.type === 'image/gif' && file.size <= 750_000) {
    const content = await blobToBase64(file);
    if (content.length <= 1_000_000) return { content, mime: 'image/gif' };
  }
  const image = await loadImage(file);
  const maxEdge = 1280;
  const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('图片发送失败');
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  let quality = 0.82;
  let blob = await canvasBlob(canvas, quality);
  while (blob.size > 700_000 && quality > 0.45) {
    quality -= 0.12;
    blob = await canvasBlob(canvas, quality);
  }
  const content = await blobToBase64(blob);
  if (content.length > 1_000_000) throw new Error('图片太大');
  return { content, mime: 'image/jpeg' };
}

function canvasBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('图片发送失败'))), 'image/jpeg', quality);
  });
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('暂不支持这种图片'));
      image.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('图片读取失败'));
    reader.readAsDataURL(file);
  });
}

async function send(): Promise<void> {
  if (sending.value) return;
  const items = pending.value.slice();
  const text = draft.value;
  if (!items.length && !text.trim()) return;
  sending.value = true;
  pinBottom.value = true;
  pending.value = [];
  draft.value = '';
  void nextTick(fitDraft);
  try {
    for (const item of items) void publishMedia(item);
    if (text.trim()) void sendChat(text);
  } finally {
    sending.value = false;
  }
}

function localMessage(item: PendingMedia): ChatMessage {
  const id = `local_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  if (item.kind === 'image' && item.url) urls.set(id, item.url);
  return {
    id,
    conversationId: conversationId.value,
    senderId: selfId.value,
    senderName: selfName.value,
    type: item.kind,
    content: item.kind === 'image' ? item.url : '',
    createdAt: Date.now(),
    mime: item.mime,
    name: item.name,
    pending: true,
    clientId: id,
  };
}

async function publishMedia(item: PendingMedia): Promise<void> {
  const local = localMessage(item);
  appendLocal(local);
  stickToBottom();
  const controller = new AbortController();
  aborts.set(local.id, controller);
  setTransfer(local.id, { kind: 'upload', percent: item.kind === 'file' ? 0 : 8 });
  try {
    if (item.kind === 'image') {
      const payload = await prepareImage(item.file);
      if (controller.signal.aborted) return;
      setTransfer(local.id, { kind: 'upload', percent: 90 });
      const ok = await sendMedia({
        type: 'image',
        content: payload.content,
        mime: payload.mime,
        name: item.name,
        clientId: local.id,
      });
      if (!ok) throw new Error('发送失败');
      setTransfer(local.id, { kind: 'upload', percent: 100 });
    } else {
      if (item.file.size > FILE_MAX) throw new Error('文件太大，请换一个小于 100MB 的文件');
      const uploaded = await uploadFile(
        item.file,
        (loaded, total) => {
          const percent = total ? Math.min(99, Math.round((loaded / total) * 100)) : 0;
          setTransfer(local.id, { kind: 'upload', percent, indeterminate: !total });
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setTransfer(local.id, { kind: 'upload', percent: 99 });
      const ok = await sendMedia({
        type: 'file',
        content: uploaded.name,
        mime: uploaded.mime || item.mime || 'application/octet-stream',
        name: item.name || '文件',
        clientId: local.id,
      });
      if (!ok) throw new Error('发送失败');
      setTransfer(local.id, { kind: 'upload', percent: 100 });
    }
  } catch (err) {
    if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
    const text = err instanceof Error ? err.message : '发送失败';
    setTransfer(local.id, { kind: 'upload', percent: transfers.value[local.id]?.percent || 0, error: text });
    error.value = text;
  } finally {
    aborts.delete(local.id);
  }
}

function canRecall(message: ChatMessage): boolean {
  return (
    !message.pending &&
    message.senderId === selfId.value &&
    !message.recalled &&
    now.value - message.createdAt <= 3 * 60 * 1000
  );
}

function askAction(kind: 'recall' | 'hide', message: ChatMessage): void {
  actionAsk.value = { kind, message };
}

async function confirmAction(): Promise<void> {
  const ask = actionAsk.value;
  if (!ask) return;
  actionAsk.value = null;
  if (previewId.value === ask.message.id) closePreview();
  if (ask.kind === 'recall') {
    await recallMessage(ask.message.id);
    return;
  }
  abortTransfer(ask.message.id);
  clearTransfer(ask.message.id);
  if (ask.message.pending) {
    removeLocal(ask.message.id);
    return;
  }
  await hideMessage(ask.message.id);
}

async function endChat(): Promise<void> {
  menuOpen.value = false;
  try {
    await hideConversation(conversationId.value);
    window.dispatchEvent(new Event('wx-list-refresh'));
    await router.push('/');
  } catch (err) {
    error.value = err instanceof Error ? err.message : '结束聊天失败';
  }
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const input = document.createElement('textarea');
    input.value = text;
    input.setAttribute('readonly', 'true');
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    document.body.appendChild(input);
    input.select();
    document.execCommand('copy');
    input.remove();
  }
}

async function copyLink(): Promise<void> {
  await copyText(link.value);
  notice.value = '邀请链接已复制';
  shareOpen.value = false;
  menuOpen.value = false;
}

async function copyMessage(message: ChatMessage): Promise<void> {
  if (message.type !== 'text' || !message.content) return;
  await copyText(message.content);
  notice.value = '已复制';
}

function closeSheets(): void {
  shareOpen.value = false;
  clearAsk.value = '';
  actionAsk.value = null;
}

function askClear(mode: 'local' | 'all'): void {
  menuOpen.value = false;
  clearAsk.value = mode;
}

async function confirmClear(): Promise<void> {
  if (clearing.value || !clearAsk.value) return;
  const mode = clearAsk.value;
  clearing.value = true;
  try {
    if (mode === 'local') {
      clearLocalHistory();
      notice.value = '已清空本地聊天记录';
    } else {
      await clearMessages(conversationId.value);
      wipeHistory();
      notice.value = '已清空全部聊天记录';
    }
    clearAsk.value = '';
  } catch (err) {
    error.value = err instanceof Error ? err.message : '清空失败';
  } finally {
    clearing.value = false;
  }
}

async function closeChat(): Promise<void> {
  menuOpen.value = false;
  const ok = await closeRoom();
  if (ok) await router.push('/');
}

function voiceSeconds(message: ChatMessage): number {
  return Math.max(1, Math.round((message.durationMs || 1000) / 1000));
}

function voiceWidth(message: ChatMessage): string {
  return `${Math.min(220, 72 + voiceSeconds(message) * 4)}px`;
}

function openPreview(message: ChatMessage): void {
  if (message.type !== 'image' && message.type !== 'file') return;
  if (message.pending || message.missing) return;
  previewId.value = message.id;
}

function closePreview(): void {
  previewId.value = '';
}

function stepPreview(delta: number): void {
  const next = gallery.value[previewIndex.value + delta];
  if (next) previewId.value = next.id;
}

function onPreviewKey(event: KeyboardEvent): void {
  if (!previewItem.value) return;
  if (event.key === 'Escape') closePreview();
  if (event.key === 'ArrowLeft') stepPreview(-1);
  if (event.key === 'ArrowRight') stepPreview(1);
}

function mediaSrc(message: ChatMessage): string {
  const local = urls.get(message.id);
  if (local) return local;
  if (message.missing || !message.content) return '';
  if (message.content.startsWith('/api/media/')) return apiUrl(message.content);
  if (message.content.startsWith('blob:')) return message.content;
  return binaryUrl(message);
}

function xferOf(message: ChatMessage): TransferState | undefined {
  return transfers.value[message.id];
}

function xferText(message: ChatMessage): string {
  const item = xferOf(message);
  if (!item) return '';
  if (item.error) return item.error;
  if (item.kind === 'upload') return item.indeterminate ? '上传中' : `上传中 ${item.percent}%`;
  return item.indeterminate ? '下载中' : `下载中 ${item.percent}%`;
}

function fileHint(message: ChatMessage): string {
  if (message.missing) return '文件已删除';
  const item = xferOf(message);
  if (item?.error) return item.kind === 'upload' ? '发送失败' : '下载失败';
  if (item?.kind === 'upload') return '正在发送';
  if (item?.kind === 'download') return '正在下载';
  if (message.pending) return '正在发送';
  return '点击查看';
}

function setTransfer(id: string, item: TransferState): void {
  transfers.value = { ...transfers.value, [id]: item };
}

function clearTransfer(id: string): void {
  if (!transfers.value[id]) return;
  const next = { ...transfers.value };
  delete next[id];
  transfers.value = next;
}

function abortTransfer(id: string): void {
  aborts.get(id)?.abort();
  aborts.delete(id);
}

function abortAllTransfers(): void {
  for (const controller of aborts.values()) controller.abort();
  aborts.clear();
}

function downloadName(message: ChatMessage): string {
  if (message.name) return message.name;
  if (message.type !== 'image') return '文件';
  if (message.mime === 'image/png') return '图片.png';
  if (message.mime === 'image/gif') return '图片.gif';
  if (message.mime === 'image/webp') return '图片.webp';
  return '图片.jpg';
}

function binaryUrl(message: ChatMessage): string {
  const cached = urls.get(message.id);
  if (cached) return cached;
  try {
    const binary = atob(message.content);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: message.mime || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    urls.set(message.id, url);
    return url;
  } catch {
    return '';
  }
}

async function downloadMessage(message: ChatMessage): Promise<void> {
  closePreview();
  if (message.missing || !message.content || message.pending) {
    error.value = '已删除';
    return;
  }
  if (transfers.value[message.id]?.kind === 'download' && !transfers.value[message.id]?.error) return;
  const filename = downloadName(message);
  if (message.content.startsWith('/api/media/')) {
    const controller = new AbortController();
    aborts.set(message.id, controller);
    setTransfer(message.id, { kind: 'download', percent: 0, indeterminate: true });
    try {
      const blob = await downloadBlob(
        message.content,
        (loaded, total) => {
          setTransfer(message.id, {
            kind: 'download',
            percent: total ? Math.min(99, Math.round((loaded / total) * 100)) : 30,
            indeterminate: !total,
          });
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setTransfer(message.id, { kind: 'download', percent: 100 });
      saveBlob(blob, filename);
      window.setTimeout(() => clearTransfer(message.id), 800);
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
      setTransfer(message.id, { kind: 'download', percent: 0, error: err instanceof Error ? err.message : '下载失败' });
      error.value = err instanceof Error ? err.message : '下载失败';
    } finally {
      aborts.delete(message.id);
    }
    return;
  }
  const href = binaryUrl(message);
  if (!href) {
    error.value = '已删除';
    return;
  }
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = filename;
  anchor.click();
}

function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function playVoice(message: ChatMessage): void {
  if (message.type !== 'voice') return;
  if (playingId.value === message.id) {
    audio.pause();
    playingId.value = null;
    return;
  }
  audio.src = binaryUrl(message);
  void audio.play();
  playingId.value = message.id;
}

function pickMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/aac'];
  return types.find((type) => MediaRecorder.isTypeSupported(type)) || '';
}

async function holdStart(event: PointerEvent): Promise<void> {
  if (pressed.value) return;
  pressed.value = true;
  canceling.value = false;
  startY = event.clientY;
  const target = event.currentTarget as HTMLElement;
  try {
    target.setPointerCapture(event.pointerId);
  } catch {
    /* pointer capture is optional */
  }
  if (typeof MediaRecorder === 'undefined') {
    pressed.value = false;
    notice.value = '当前浏览器不能发送语音';
    return;
  }
  const gen = ++holdGen;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    pressed.value = false;
    notice.value = err instanceof DOMException && err.name === 'NotAllowedError' ? '未授权使用麦克风' : '没有找到麦克风';
    return;
  }
  if (!pressed.value || gen !== holdGen) {
    stream.getTracks().forEach((track) => track.stop());
    return;
  }
  const mime = pickMime();
  chunks = [];
  recordStream = stream;
  recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
  recorder.ondataavailable = (ev) => {
    if (ev.data.size) chunks.push(ev.data);
  };
  recorder.start();
  recordStarted = Date.now();
  holding.value = true;
  navigator.vibrate?.(15);
  window.clearTimeout(maxTimer);
  maxTimer = window.setTimeout(() => void holdEnd(), 60_000);
}

function holdMove(event: PointerEvent): void {
  if (!holding.value) return;
  canceling.value = startY - event.clientY > 70;
}

async function holdEnd(): Promise<void> {
  pressed.value = false;
  window.clearTimeout(maxTimer);
  if (!holding.value) return;
  holding.value = false;
  const rec = recorder;
  const cancel = canceling.value;
  const elapsed = Date.now() - recordStarted;
  recorder = null;
  canceling.value = false;
  if (rec && rec.state !== 'inactive') {
    await new Promise<void>((resolve) => {
      rec.addEventListener('stop', () => resolve(), { once: true });
      rec.stop();
    });
  }
  recordStream?.getTracks().forEach((track) => track.stop());
  recordStream = null;
  if (cancel) return;
  if (elapsed < 800) {
    notice.value = '说话时间太短';
    return;
  }
  const blob = new Blob(chunks, { type: rec?.mimeType || 'audio/webm' });
  const content = await blobToBase64(blob);
  pinBottom.value = true;
  await sendVoice(content, Math.round(elapsed), blob.type || 'audio/webm');
}

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
const FILE_MAX = 100 * 1024 * 1024;

interface TransferState {
  kind: 'upload' | 'download';
  percent: number;
  error?: string;
  indeterminate?: boolean;
}

interface PendingMedia {
  id: string;
  kind: 'image' | 'file';
  file: File;
  name: string;
  mime: string;
  url: string;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      resolve(text.slice(text.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
</script>
