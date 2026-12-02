const PALETTE = ['#07c160', '#1485ee', '#fa9d3b', '#e75e58', '#6467f0', '#10aeff'];

export function initial(name: string): string {
  const text = name.trim();
  return text ? [...text][0] : '友';
}

export function avatarColor(name: string): string {
  let hash = 0;
  for (const ch of name || '友') hash = (hash + ch.charCodeAt(0)) % PALETTE.length;
  return PALETTE[hash];
}

export function formatClock(value: number): string {
  if (!value) return '';
  const date = new Date(value);
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

export function messagePreview(message: { type: string; content: string; name?: string }): string {
  if (message.type === 'voice') return '[语音]';
  if (message.type === 'image') return '[图片]';
  if (message.type === 'file') return message.name ? `[文件] ${message.name}` : '[文件]';
  return message.content.replace(/[\r\n]+/g, ' ');
}

export function fileMark(name?: string, mime?: string): { kind: string; label: string } {
  const ext = (name || '').toLowerCase().split('.').pop() || '';
  const type = (mime || '').toLowerCase();
  if (type.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'heic'].includes(ext)) return { kind: 'image', label: '图片' };
  if (type === 'application/pdf' || ext === 'pdf') return { kind: 'pdf', label: 'PDF' };
  if (type.includes('zip') || type.includes('compressed') || ['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return { kind: 'zip', label: '压缩' };
  if (type.includes('word') || ['doc', 'docx'].includes(ext)) return { kind: 'doc', label: 'DOC' };
  if (type.includes('sheet') || type.includes('excel') || ['xls', 'xlsx', 'csv'].includes(ext)) return { kind: 'xls', label: 'XLS' };
  if (type.includes('presentation') || ['ppt', 'pptx'].includes(ext)) return { kind: 'ppt', label: 'PPT' };
  if (type.startsWith('audio/') || ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'].includes(ext)) return { kind: 'audio', label: '音频' };
  if (type.startsWith('video/') || ['mp4', 'mov', 'mkv', 'webm', 'avi'].includes(ext)) return { kind: 'video', label: '视频' };
  if (type.startsWith('text/') || ['txt', 'md', 'json', 'log'].includes(ext)) return { kind: 'txt', label: 'TXT' };
  return { kind: 'file', label: '文件' };
}

export function shortFileName(name: string): string {
  const clean = name.trim() || '文件';
  const dot = clean.lastIndexOf('.');
  const ext = dot > 0 && clean.length - dot <= 8 ? clean.slice(dot) : '';
  const stem = ext ? clean.slice(0, dot) : clean;
  const chars = [...stem];
  if (chars.length <= 8) return clean;
  return `${chars.slice(0, 8).join('')}…${ext}`;
}

export function formatStamp(value: number): string {
  if (!value) return '';
  const date = new Date(value);
  const time = formatClock(value);
  if (date.toDateString() === new Date().toDateString()) return time;
  return `${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}
