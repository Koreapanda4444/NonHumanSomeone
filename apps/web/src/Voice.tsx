import { useEffect, useRef, useState } from 'react';
import { api, errorText } from './api.js';
export function useVoice(
  roomId: string,
  onTranscript: (text: string) => void,
  onError: (error: string) => void,
) {
  const [capabilities, setCapabilities] = useState({ input: false, output: false }),
    [state, setState] = useState<'idle' | 'permission' | 'recording' | 'transcribing'>('idle'),
    [playing, setPlaying] = useState<string>();
  const recorder = useRef<MediaRecorder | undefined>(undefined),
    stream = useRef<MediaStream | undefined>(undefined),
    cancelled = useRef(false),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    request = useRef<AbortController | undefined>(undefined),
    audio = useRef<HTMLAudioElement | undefined>(undefined),
    url = useRef<string | undefined>(undefined),
    transcript = useRef(onTranscript),
    error = useRef(onError);
  transcript.current = onTranscript;
  error.current = onError;
  const stopPlayback = () => {
    request.current?.abort();
    audio.current?.pause();
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = undefined;
    setPlaying(undefined);
  };
  const cancel = () => {
    cancelled.current = true;
    request.current?.abort();
    clearTimeout(timer.current);
    if (recorder.current?.state === 'recording') recorder.current.stop();
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = undefined;
    setState('idle');
  };
  useEffect(() => {
    void api<{ input: boolean; output: boolean }>('/voice/status')
      .then(setCapabilities)
      .catch(() => {});
    return () => {
      cancel();
      stopPlayback();
    };
  }, [roomId]);
  async function start() {
    cancelled.current = false;
    setState('permission');
    try {
      const input = await navigator.mediaDevices.getUserMedia({
        audio: { noiseSuppression: true },
      });
      if (cancelled.current) {
        input.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = input;
      const mime = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/ogg';
      const r = new MediaRecorder(input, { mimeType: mime, audioBitsPerSecond: 64000 }),
        chunks: Blob[] = [];
      recorder.current = r;
      r.ondataavailable = (e) => {
        if (e.data.size && !cancelled.current) chunks.push(e.data);
      };
      r.onstop = async () => {
        clearTimeout(timer.current);
        input.getTracks().forEach((t) => t.stop());
        if (cancelled.current) {
          chunks.length = 0;
          return;
        }
        setState('transcribing');
        const body = new Blob(chunks, { type: mime });
        chunks.length = 0;
        const abort = new AbortController();
        request.current = abort;
        try {
          const response = await fetch(`/api/v1/rooms/${roomId}/transcribe`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': mime, 'X-NHS-Request': '1' },
            body,
            signal: abort.signal,
          });
          const result = await response.json();
          if (!response.ok) throw Error(result.error ?? '음성을 인식하지 못했어요.');
          if (!cancelled.current) transcript.current(result.text);
        } catch (e) {
          if (!abort.signal.aborted) error.current(errorText(e));
        } finally {
          if (!cancelled.current) setState('idle');
        }
      };
      r.start();
      setState('recording');
      timer.current = setTimeout(() => {
        if (r.state === 'recording') r.stop();
      }, 60000);
    } catch (e) {
      setState('idle');
      error.current(errorText(e));
    }
  }
  async function play(turnId: string) {
    stopPlayback();
    const abort = new AbortController();
    request.current = abort;
    setPlaying(turnId);
    try {
      const response = await fetch(`/api/v1/turns/${encodeURIComponent(turnId)}/speech`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-NHS-Request': '1', 'Content-Type': 'application/json' },
        body: '{}',
        signal: abort.signal,
      });
      if (!response.ok) throw Error('음성 재생을 시작하지 못했어요.');
      url.current = URL.createObjectURL(await response.blob());
      audio.current = new Audio(url.current);
      audio.current.onended = stopPlayback;
      await audio.current.play();
    } catch (e) {
      if (!abort.signal.aborted) error.current(errorText(e));
      setPlaying(undefined);
    }
  }
  return {
    capabilities,
    state,
    playing,
    start,
    stop: () => {
      if (recorder.current?.state === 'recording') recorder.current.stop();
    },
    cancel,
    play,
    stopPlayback,
  };
}
