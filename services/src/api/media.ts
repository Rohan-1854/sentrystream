import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Controller, Get, NotFoundException, Param, Res, ServiceUnavailableException } from '@nestjs/common';
import type { Response } from 'express';

const folder = () => resolve(process.env.MEDIA_DIR ?? '../data/videos');

/** Recorded videos stand in for live cameras. A stream is named after its file. */
@Controller('streams')
export class StreamsController {
  @Get()
  async list(@Res({ passthrough: true }) response?: Response): Promise<string[]> {
    response?.setHeader('X-Replay-Source', process.env.BUNDLED_REPLAY === './demo' ? 'synthetic' : 'recorded');
    const files = await readdir(folder()).catch(() => {
      throw new ServiceUnavailableException('Replay folder unavailable');
    });
    return files.filter((f) => f.endsWith('.mp4')).map((f) => f.slice(0, -4)).sort();
  }

  @Get(':name/video')
  async video(@Param('name') name: string, @Res() res: Response): Promise<void> {
    // Only names from the listing are served, so a crafted path cannot leave the folder.
    if (!(await this.list()).includes(name)) throw new NotFoundException('No such stream');
    res.sendFile(`${name}.mp4`, { root: folder() });
  }
}
