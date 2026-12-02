import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'fs';
import path from 'path';
import { Injectable } from '@nestjs/common';
import { newId } from '../common/ids';

const STORED = /^uploads\/[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/;

@Injectable()
export class MediaStore {
  private readonly root: string;

  constructor() {
    const dir = process.env.DATA_DIR || path.join(process.cwd(), 'data');
    this.root = path.join(dir, 'uploads');
    mkdirSync(this.root, { recursive: true });
  }

  isStored(content: string): boolean {
    return STORED.test(content);
  }

  save(bytes: Buffer, ext: string): string {
    const safeExt = /^[a-z0-9]{1,8}$/.test(ext) ? ext : 'bin';
    const name = `${newId('f')}.${safeExt}`;
    const relative = `uploads/${name}`;
    const file = this.absolute(relative);
    if (!file) throw new Error('无法保存文件');
    writeFileSync(file, bytes);
    return relative;
  }

  exists(relative: string): boolean {
    const file = this.absolute(relative);
    return Boolean(file && existsSync(file));
  }

  remove(relative: string): void {
    const file = this.absolute(relative);
    if (!file || !existsSync(file)) return;
    try {
      unlinkSync(file);
    } catch {
      /* 目录已被手动清理时忽略 */
    }
  }

  absolute(relative: string): string | null {
    if (!this.isStored(relative)) return null;
    const name = relative.slice('uploads/'.length);
    const file = path.resolve(this.root, name);
    if (path.dirname(file) !== path.resolve(this.root)) return null;
    return file;
  }

  publicName(relative: string): string {
    return relative.slice('uploads/'.length);
  }

  listFiles(): Array<{ name: string; size: number; mtime: number }> {
    if (!existsSync(this.root)) return [];
    const found: Array<{ name: string; size: number; mtime: number }> = [];
    for (const name of readdirSync(this.root)) {
      if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/.test(name)) continue;
      const file = path.join(this.root, name);
      const stat = statSync(file);
      if (!stat.isFile()) continue;
      found.push({ name, size: stat.size, mtime: stat.mtimeMs });
    }
    return found;
  }
}
