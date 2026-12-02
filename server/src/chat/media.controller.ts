import { Controller, Get, Param, Req, Res, StreamableFile } from '@nestjs/common';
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
