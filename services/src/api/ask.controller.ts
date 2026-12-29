import { Body, Controller, HttpCode, HttpException, Post, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { z } from 'zod';
import { parse } from './controllers.js';

const Question = z.object({
  question: z.string().trim().min(3).max(300),
  hours: z.number().int().min(1).max(720).default(24),
  stream: z.string().max(64).optional(),
});

/** Passes questions to the assistant service, which has the language model. */
@UseGuards(ThrottlerGuard)
@Controller('ask')
export class AskController {
  @Post() @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async ask(@Body() body: unknown): Promise<unknown> {
    const question = parse(Question, body);
    const url = process.env.ASSISTANT_URL;
    if (!url) throw new ServiceUnavailableException('Questions are turned off');
    let response: Response;
    try {
      response = await fetch(`${url}/ask`, { method: 'POST', body: JSON.stringify(question), signal: AbortSignal.timeout(90_000) });
    } catch {
      throw new ServiceUnavailableException('The assistant is not answering. Try again in a moment.');
    }
    const answer = (await response.json()) as { message?: string };
    if (!response.ok) throw new HttpException(answer.message ?? 'The question could not be answered', response.status);
    return answer;
  }
}
