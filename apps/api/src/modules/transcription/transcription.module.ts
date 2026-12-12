import { Module } from '@nestjs/common';
import { GroqTranscriptionProvider } from './groq-transcription.provider';
import { TranscriptionController } from './transcription.controller';
import { TRANSCRIPTION_PROVIDER } from './transcription.provider';

@Module({
  controllers: [TranscriptionController],
  providers: [{
    provide: TRANSCRIPTION_PROVIDER,
    useFactory: () => {
      const key = process.env.GROQ_API_KEY?.trim();
      return key ? new GroqTranscriptionProvider(key) : null;
    },
  }],
})
export class TranscriptionModule {}
