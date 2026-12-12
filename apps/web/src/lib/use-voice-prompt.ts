"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { API_BASE_URL, requestDemoToken } from "@/lib/demo-accounts";

const RECORDING_LIMIT_MS = 30_000;
const AUDIO_TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

type VoicePhase = "idle" | "requesting" | "recording" | "transcribing";
type VoiceError = "unsupported" | "microphone" | "empty" | "busy" | "unavailable" | "failed";

interface Recording {
  controller: AbortController;
  stream?: MediaStream;
  recorder?: MediaRecorder;
  audio?: Promise<Blob | null>;
  timer?: ReturnType<typeof setTimeout>;
  finishing?: boolean;
}

function stopCapture(recording: Recording) {
  clearTimeout(recording.timer);
  try {
    if (recording.recorder && recording.recorder.state !== "inactive") recording.recorder.stop();
  } finally {
    recording.stream?.getTracks().forEach((track) => track.stop());
    recording.stream = undefined;
  }
}

export function useVoicePrompt({
  scope, email, token, onTranscript,
}: {
  scope: string;
  email: string;
  token: string | null;
  onTranscript: (text: string, send: boolean) => void;
}) {
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [error, setError] = useState<VoiceError>();
  const [elapsed, setElapsed] = useState(0);
  const current = useRef<Recording | null>(null);
  const deliver = useRef(onTranscript);

  useLayoutEffect(() => {
    deliver.current = onTranscript;
  }, [onTranscript]);

  const release = useCallback(() => {
    const recording = current.current;
    current.current = null;
    if (!recording) return;
    recording.controller.abort();
    stopCapture(recording);
  }, []);

  const cancel = useCallback(() => {
    release();
    setPhase("idle");
    setError(undefined);
  }, [release]);

  useLayoutEffect(() => {
    cancel();
    return release;
  }, [scope, cancel, release]);

  useEffect(() => {
    if (phase !== "recording") return;
    const started = performance.now();
    const timer = setInterval(() => setElapsed(Math.floor((performance.now() - started) / 1000)), 250);
    return () => clearInterval(timer);
  }, [phase]);

  const finish = useCallback(async (send: boolean) => {
    const recording = current.current;
    if (!recording?.audio || recording.finishing) return;
    recording.finishing = true;
    setPhase("transcribing");
    try {
      stopCapture(recording);
      const audio = await recording.audio;
      if (current.current !== recording) return;
      if (!audio?.size) {
        setError(audio ? "empty" : "failed");
        return;
      }

      const signal = AbortSignal.any([recording.controller.signal, AbortSignal.timeout(12_000)]);
      const accessToken = token ?? await requestDemoToken(email, signal);
      const body = new FormData();
      body.set("audio", audio);
      const response = await fetch(`${API_BASE_URL}/ai/transcribe`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body,
        signal,
      });
      if (current.current !== recording) return;
      if (!response.ok) {
        setError(response.status === 422 ? "empty" : response.status === 429 ? "busy"
          : response.status === 503 ? "unavailable" : "failed");
        return;
      }
      const { text } = await response.json() as { text?: string };
      if (current.current !== recording) return;
      if (text?.trim()) deliver.current(text.trim(), send);
      else setError("empty");
    } catch {
      if (current.current === recording) setError("failed");
    } finally {
      if (current.current === recording) {
        current.current = null;
        setPhase("idle");
      }
    }
  }, [email, token]);

  const start = useCallback(async () => {
    if (!scope || current.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("unsupported");
      return;
    }
    const mimeType = AUDIO_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {
      setError("unsupported");
      return;
    }

    const recording: Recording = { controller: new AbortController() };
    current.current = recording;
    setError(undefined);
    setPhase("requesting");

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recording.stream = stream;
      if (current.current !== recording) {
        stopCapture(recording);
        return;
      }
      const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64_000 });
      recording.recorder = recorder;
      recording.audio = new Promise<Blob | null>((resolve) => {
        const chunks: Blob[] = [];
        recorder.addEventListener("dataavailable", (event) => {
          if (event.data.size) chunks.push(event.data);
        });
        recorder.addEventListener("stop", () => {
          resolve(new Blob(chunks, { type: recorder.mimeType.split(";")[0] }));
        }, { once: true });
        recorder.addEventListener("error", () => {
          resolve(null);
          void finish(false);
        }, { once: true });
      });
      recorder.start();
      recording.timer = setTimeout(() => void finish(false), RECORDING_LIMIT_MS);
      setElapsed(0);
      setPhase("recording");
    } catch {
      if (current.current !== recording) return;
      release();
      setPhase("idle");
      setError("microphone");
    }
  }, [scope, finish, release]);

  return { phase, error, elapsed, start, finish, cancel };
}
