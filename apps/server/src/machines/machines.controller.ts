import {
  Body,
  Controller,
  Delete,
  GatewayTimeoutException,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  RegisterMachineInputSchema,
  UpdateMachineInputSchema,
  type AppUpdateResult,
  type Machine,
  type MachineCleanupResponse,
  type MachineInfo,
  type PingResult,
  type StoredMachineLog,
} from '@ab/shared';
import { parseBody } from '../common/zod';
import { MachineRpcError } from './machine-hub';
import { MachinesService } from './machines.service';

/** Maps relay failures to HTTP: offline → 503, no answer → 504. */
async function relay<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof MachineRpcError) {
      if (e.code === 'timeout') throw new GatewayTimeoutException(e.message);
      throw new ServiceUnavailableException(e.message);
    }
    throw e;
  }
}

@Controller('machines')
export class MachinesController {
  constructor(private readonly machines: MachinesService) {}

  @Get()
  list(): Promise<Machine[]> {
    return this.machines.list();
  }

  @Post()
  register(@Body() body: unknown): Promise<Machine> {
    const input = parseBody(RegisterMachineInputSchema, body);
    return this.machines.register(input.name, input.token);
  }

  @Patch(':id')
  rename(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown): Promise<Machine> {
    return this.machines.update(id, parseBody(UpdateMachineInputSchema, body));
  }

  @Delete(':id')
  revoke(@Param('id', ParseUUIDPipe) id: string): Promise<Machine> {
    return this.machines.revoke(id);
  }

  @Post(':id/ping')
  ping(@Param('id', ParseUUIDPipe) id: string): Promise<PingResult> {
    return relay(() => this.machines.ping(id));
  }

  /** HIVE-49: a person updates the app from the machines page (no auto-update switch needed) */
  @Post(':id/update')
  @HttpCode(200)
  updateApp(@Param('id', ParseUUIDPipe) id: string): Promise<AppUpdateResult> {
    return relay(() => this.machines.updateApp(id, false));
  }

  /** HIVE-129: tidy-up on the machine; `busy` while an agent runs there */
  @Post(':id/cleanup')
  @HttpCode(200)
  cleanup(@Param('id', ParseUUIDPipe) id: string): Promise<MachineCleanupResponse> {
    return relay(() => this.machines.cleanup(id));
  }

  /** HIVE-155: log stored on the server (needs the app option "Protokoll an den Server senden"); works offline */
  @Get(':id/log')
  log(@Param('id', ParseUUIDPipe) id: string): Promise<StoredMachineLog> {
    return this.machines.storedLog(id);
  }

  @Get(':id/info')
  info(@Param('id', ParseUUIDPipe) id: string): Promise<MachineInfo> {
    return relay(() => this.machines.info(id));
  }
}
