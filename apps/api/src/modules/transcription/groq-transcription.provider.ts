import { TranscriptionProviderError, type TranscriptionProvider } from './transcription.provider';

export class GroqTranscriptionProvider implements TranscriptionProvider {
  constructor(private readonly apiKey: string) {}

  async transcribe(audio: Blob, filename: string, signal: AbortSignal): Promise<string> {
    const form = new FormData();
    form.set('file', audio, filename);
    form.set('model', 'whisper-large-v3-turbo');
    form.set('response_format', 'verbose_json');
    form.set('temperature', '0');
    form.set('prompt', 'Bank A, Bank B, Bank C, Bank D, Bank E. Banque A, Banque B, Banque C, Banque D, Banque E. SATIM, AADL, CIB, GAB, TPE.');

    const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}` },
      body: form,
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new TranscriptionProviderError(response.status === 429 ? 'rate-limit' : 'unavailable');
    }

    const result = await response.json() as { text?: string; segments?: { no_speech_prob?: number }[] };
    if (result.segments?.length && result.segments.every((segment) => (segment.no_speech_prob ?? 0) >= 0.8)) {
      return '';
    }
    if (typeof result.text !== 'string') throw new TranscriptionProviderError('unavailable');
    return result.text.trim();
  }
}
