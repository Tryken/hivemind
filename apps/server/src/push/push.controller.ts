import { Body, Controller, Delete, Get, HttpCode, Post, Put, Query } from '@nestjs/common';
import { DEFAULT_PUSH_PREFS, PushEndpointSchema, PushPrefsInputSchema, PushSubscribeInputSchema, PushUnsubscribeInputSchema } from '@ab/shared';
import { parseBody } from '../common/zod';
import { PushService } from './push.service';

@Controller('push')
export class PushController {
  constructor(private readonly push: PushService) {}

  @Get('key')
  async key() {
    return { publicKey: await this.push.publicKey() };
  }

  /** State of one device (`endpoint` = its subscription); without a known endpoint: not subscribed, defaults. */
  @Get('state')
  state(@Query('endpoint') endpoint?: string) {
    const parsed = PushEndpointSchema.safeParse(endpoint);
    return this.push.state(parsed.success ? parsed.data : undefined);
  }

  @Post('subscribe')
  subscribe(@Body() body: unknown) {
    return this.push.subscribe(parseBody(PushSubscribeInputSchema, body));
  }

  @Delete('subscribe')
  @HttpCode(204)
  unsubscribe(@Body() body: unknown) {
    return this.push.unsubscribe(parseBody(PushUnsubscribeInputSchema, body).endpoint);
  }

  @Put('prefs')
  prefs(@Body() body: unknown) {
    const { endpoint, prefs } = parseBody(PushPrefsInputSchema, body);
    return this.push.setPrefs(endpoint, { ...DEFAULT_PUSH_PREFS, ...prefs });
  }
}
