import { BadRequestException, Controller, Get, Param, Post, Req, Res, StreamableFile } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createReadStream } from 'fs';
import { ChatService } from './chat.service';
import { SessionService } from './session.service';

@Controller('media')
export class MediaController {
  constructor(
    private readonly chat: ChatService,
    private readonly session: SessionService,
  ) {}

  @Post()
  async upload(@Req() req: Request) {
    const user = this.session.require(req);
    const headerName = req.header('x-file-name') || '';
    let original = '文件';
    try {
      original = decodeURIComponent(headerName) || '文件';
    } catch {
      original = '文件';
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let overflow = false;
    try {
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buf.length;
        if (size > 100 * 1024 * 1024) {
          overflow = true;
          break;
        }
        chunks.push(buf);
      }
    } catch {
      overflow = true;
    }
    if (overflow) {
      req.resume();
      throw new BadRequestException('文件太大，请换一个小于 100MB 的文件');
    }
    const headerMime = req.header('x-file-mime') || '';
    return this.chat.acceptUpload(user.id, original, headerMime, Buffer.concat(chunks));
  }

  @Get(':name')
  open(@Param('name') name: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): StreamableFile {
    const user = this.session.require(req);
    const file = this.chat.openMedia(user.id, name);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Length', String(file.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', file.disposition);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return new StreamableFile(createReadStream(file.absolute));
  }
}
