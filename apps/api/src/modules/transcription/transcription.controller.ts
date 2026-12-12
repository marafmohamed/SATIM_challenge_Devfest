import {
  BadRequestException, Controller, GatewayTimeoutException, HttpCode, HttpException, HttpStatus,
  Inject, Post, Req, Res, ServiceUnavailableException, UnprocessableEntityException, UnsupportedMediaTypeException,
  UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { TRANSCRIPTION_PROVIDER, TranscriptionProviderError, type TranscriptionProvider } from './transcription.provider';

interface AudioUpload {
  buffer: Buffer;
  mimetype: string;
}

function audioExtension({ buffer, mimetype }: AudioUpload): string | undefined {
  switch (mimetype) {
    case 'audio/webm':
      return buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) ? 'webm' : undefined;
    case 'audio/mp4':
      return buffer.toString('ascii', 4, 8) === 'ftyp' ? 'm4a' : undefined;
    case 'audio/ogg':
      return buffer.toString('ascii', 0, 4) === 'OggS' ? 'ogg' : undefined;
  }
}

@Controller('ai')
@UseGuards(AuthGuard)
export class TranscriptionController {
  private readonly activeUsers = new Set<string>();

  constructor(@Inject(TRANSCRIPTION_PROVIDER) private readonly provider: TranscriptionProvider | null) {}

  @Post('transcribe')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('audio', { limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 0 } }))
  async transcribe(
    @UploadedFile() file: AudioUpload | undefined,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ text: string }> {
    if (!this.provider || process.env.AI_ASSISTANT_ENABLED !== 'true' || process.env.AI_AGENT_ENABLED !== 'true') {
      throw new ServiceUnavailableException('Voice input is unavailable.');
    }
    if (!file?.buffer.length) throw new BadRequestException('A recording is required.');
    const extension = audioExtension(file);
    if (!extension) throw new UnsupportedMediaTypeException('Use a WebM, MP4 or Ogg recording.');

    const userId = request.user!.id;
    if (this.activeUsers.has(userId)) {
      throw new HttpException('A transcription is already in progress.', HttpStatus.TOO_MANY_REQUESTS);
    }

    const disconnect = new AbortController();
    const abort = () => disconnect.abort();
    const timeout = AbortSignal.timeout(10_000);
    const signal = AbortSignal.any([disconnect.signal, timeout]);
    response.once('close', abort);
    this.activeUsers.add(userId);
    let text: string;
    try {
      const audio = new Blob([new Uint8Array(file.buffer)], { type: file.mimetype });
      text = await this.provider.transcribe(audio, `voice.${extension}`, signal);
    } catch (error) {
      if (timeout.aborted) throw new GatewayTimeoutException('Transcription timed out.');
      if (error instanceof TranscriptionProviderError && error.reason === 'rate-limit') {
        throw new HttpException('Voice input is busy. Try again shortly.', HttpStatus.TOO_MANY_REQUESTS);
      }
      throw new ServiceUnavailableException('Voice input is unavailable.');
    } finally {
      this.activeUsers.delete(userId);
      response.removeListener('close', abort);
    }
    if (!text) throw new UnprocessableEntityException('No speech detected.');
    return { text };
  }
}
