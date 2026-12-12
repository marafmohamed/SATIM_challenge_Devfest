export const TRANSCRIPTION_PROVIDER = Symbol('TRANSCRIPTION_PROVIDER');

export interface TranscriptionProvider {
  transcribe(audio: Blob, filename: string, signal: AbortSignal): Promise<string>;
}

export class TranscriptionProviderError extends Error {
  constructor(readonly reason: 'rate-limit' | 'unavailable') {
    super(reason);
  }
}
