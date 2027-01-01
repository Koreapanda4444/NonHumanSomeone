import { useEffect, useRef, useState } from 'react';
import { api, errorText } from './api.js';
export function useVoice(
  roomId: string,
  onTranscript: (text: string) => void,
  onError: (error: string) => void,
) {
  const [capabilities, setCapabilities] = useState({ input: false, output: false }),
    [state, setState] = useState<'idle' | 'permission' | 'recording' | 'transcribing'>('idle'),
    [playing, setPlaying] = useState<string>(),
    [playbackState, setPlaybackState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const recorder = useRef<MediaRecorder | undefined>(undefined),
    stream = useRef<MediaStream | undefined>(undefined),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    captureRequest = useRef<AbortController | undefined>(undefined),
    playbackRequest = useRef<AbortController | undefined>(undefined),
    captureEpoch = useRef(0),
    playbackEpoch = useRef(0),
    audio = useRef<HTMLAudioElement | undefined>(undefined),
    url = useRef<string | undefined>(undefined),
    transcript = useRef(onTranscript),
    error = useRef(onError);
  transcript.current = onTranscript;
  error.current = onError;
  function releasePlayback() {
    const previous = audio.current;
    audio.current = undefined;
    if (previous) {
      previous.onended = null;
      previous.onerror = null;
      previous.pause();
      previous.removeAttribute('src');
      previous.load();
    }
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = undefined;
  }
  function stopPlayback() {
    playbackEpoch.current++;
    playbackRequest.current?.abort();
    playbackRequest.current = undefined;
    releasePlayback();
    setPlaying(undefined);
    setPlaybackState('idle');
  }
  function cancel() {
    captureEpoch.current++;
    captureRequest.current?.abort();
    captureRequest.current = undefined;
    clearTimeout(timer.current);
    if (recorder.current?.state === 'recording') recorder.current.stop();
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = undefined;
    setState('idle');
  }
  useEffect(() => {
    const abort = new AbortController();
    void api<{ input: boolean; output: boolean }>('/voice/status', 'GET', undefined, abort.signal)
      .then(setCapabilities)
      .catch(() => {});
    return () => {
      abort.abort();
      cancel();
      stopPlayback();
    };
  }, [roomId]);
  async function start() {
    cancel();
    const epoch = ++captureEpoch.current;
    setState('permission');
    let input: MediaStream | undefined;
    try {
      input = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: true } });
      if (epoch !== captureEpoch.current) {
        input.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = input;
      const mime = ['audio/webm', 'audio/ogg'].find((m) => MediaRecorder.isTypeSupported(m));
      if (!mime)
        throw Error('이 브라우저의 녹음 형식을 지원하지 않아요. 텍스트 입력을 이용해 주세요.');
      const r = new MediaRecorder(input, { mimeType: mime, audioBitsPerSecond: 64000 }),
        chunks: Blob[] = [];
      recorder.current = r;
      r.ondataavailable = (e) => {
        if (e.data.size && epoch === captureEpoch.current) chunks.push(e.data);
      };
      r.onstop = async () => {
        if (recorder.current === r) clearTimeout(timer.current);
        input!.getTracks().forEach((t) => t.stop());
        if (epoch !== captureEpoch.current) {
          chunks.length = 0;
          return;
        }
        setState('transcribing');
        const body = new Blob(chunks, { type: mime });
        chunks.length = 0;
        const abort = new AbortController();
        captureRequest.current = abort;
        try {
          const response = await fetch(`/api/v1/rooms/${roomId}/transcribe`, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': mime, 'X-NHS-Request': '1' },
              body,
              signal: abort.signal,
            }),
            result = await response.json();
          if (!response.ok) throw Error(result.error ?? '음성을 인식하지 못했어요.');
          if (!abort.signal.aborted && epoch === captureEpoch.current)
            transcript.current(result.text);
        } catch (e) {
          if (!abort.signal.aborted && epoch === captureEpoch.current) error.current(errorText(e));
        } finally {
          if (epoch === captureEpoch.current) setState('idle');
        }
      };
      r.start();
      setState('recording');
      timer.current = setTimeout(() => {
        if (r.state === 'recording') r.stop();
      }, 60000);
    } catch (e) {
      input?.getTracks().forEach((t) => t.stop());
      if (epoch === captureEpoch.current) {
        setState('idle');
        error.current(errorText(e));
      }
    }
  }
  async function play(turnId: string) {
    stopPlayback();
    const epoch = playbackEpoch.current,
      abort = new AbortController();
    playbackRequest.current = abort;
    setPlaying(turnId);
    setPlaybackState('loading');
    try {
      const response = await fetch(`/api/v1/turns/${encodeURIComponent(turnId)}/speech`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-NHS-Request': '1', 'Content-Type': 'application/json' },
        body: '{}',
        signal: abort.signal,
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw Error(
          result.error ?? '음성을 재생할 수 없어요. 만료·권한·음성 설정을 확인해 주세요.',
        );
      }
      const bytes = await response.blob();
      if (abort.signal.aborted || epoch !== playbackEpoch.current) return;
      url.current = URL.createObjectURL(bytes);
      const player = new Audio(url.current);
      audio.current = player;
      player.onended = () => {
        if (epoch === playbackEpoch.current) stopPlayback();
      };
      player.onerror = () => {
        if (epoch === playbackEpoch.current) {
          error.current('이 브라우저에서 음성을 재생하지 못했어요.');
          stopPlayback();
        }
      };
      await player.play();
      if (epoch === playbackEpoch.current) setPlaybackState('playing');
    } catch (e) {
      if (!abort.signal.aborted && epoch === playbackEpoch.current) {
        error.current(errorText(e));
        stopPlayback();
      }
    }
  }
  return {
    capabilities,
    state,
    playing,
    playbackState,
    start,
    stop: () => {
      if (recorder.current?.state === 'recording') recorder.current.stop();
    },
    cancel,
    play,
    stopPlayback,
  };
}
