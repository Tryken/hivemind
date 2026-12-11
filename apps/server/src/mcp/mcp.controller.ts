import { All, Controller, Inject, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { OAUTH_SCOPE } from '@ab/shared';
import { Public } from '../auth/public.decorator';
import { OAuthService } from '../oauth/oauth.service';
import { baseUrl, resourceMetadataUrl } from '../oauth/well-known';
import { CONFIG, type AppConfig } from '../config';
import { McpToolsService } from './mcp-tools.service';

/** M9-A: Streamable HTTP MCP endpoint, stateless (one server per request), OAuth bearer only. */
@Controller('mcp')
export class McpController {
  constructor(
    private readonly oauth: OAuthService,
    private readonly tools: McpToolsService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @All()
  async handle(@Req() req: FastifyRequest, @Res() res: FastifyReply) {
    const who = await this.oauth.authenticate(req.headers.authorization);
    if (!who) {
      const meta = resourceMetadataUrl(baseUrl(req, this.config.publicUrl));
      return res
        .code(401)
        .header('www-authenticate', `Bearer resource_metadata="${meta}", scope="${OAUTH_SCOPE}"`)
        .send({ error: 'invalid_token', error_description: 'Anmeldung erforderlich' });
    }
    const server = this.tools.server(who);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.raw.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    res.hijack();
    await transport.handleRequest(req.raw, res.raw, req.body);
  }
}
