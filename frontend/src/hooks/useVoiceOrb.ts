"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { OrbState } from "../components/ui/orbkit-core";
import { assignDistinctVoices, VOICE_PRESETS, type VoicePresetId } from "../lib/orb-voices";
import { parseWakeWord, WAKE_WORD_DISPLAY, type VoiceActionResult } from "../lib/voiceAssistant";

export type { VoiceActionResult };
export type MicPermissionState = "prompt" | "granted" | "denied" | "unsupported";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  readonly resultIndex?: number;
  readonly results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  readonly error?: string;
  readonly message?: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;
type InternalMode = "idle" | "wake_standby" | "command_listening" | "thinking" | "speaking";
type AfterSpeakAction = "standby" | "listen_command" | "dismiss";

const MIC_PERMISSION_STORAGE_KEY = "replaydesk_orb_mic_granted";

function isMobileDevice(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua)) return true;
  if (typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches) return true;
  return false;
}

/**
 * Joins SpeechRecognition results cleanly without Android Chrome's duplicate-segment bug
 * (where consecutive results repeat prefixes like "open" -> "open gold" -> "open gold").
 */
function mergeSpeechResults(results: ArrayLike<SpeechRecognitionResultLike>): string {
  const parts: string[] = [];
  for (let i = 0; i < results.length; i++) {
    const seg = (results[i]?.[0]?.transcript ?? "").replace(/\s+/g, " ").trim();
    if (!seg) continue;
    const prev = parts[parts.length - 1];
    if (prev) {
      const prevLow = prev.toLowerCase();
      const segLow = seg.toLowerCase();
      if (segLow === prevLow) continue;
      if (segLow.startsWith(prevLow)) {
        parts[parts.length - 1] = seg;
        continue;
      }
      if (prevLow.endsWith(segLow)) continue;
    }
    parts.push(seg);
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function describeSpeechNetworkProblem(): string {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return "You appear to be offline. Voice recognition needs an internet connection. You can type a command instead and I'll still answer in voice.";
  }
  const isBrave = typeof navigator !== "undefined" && !!(navigator as unknown as { brave?: unknown }).brave;
  if (isBrave) {
    return "Brave blocks the speech service that voice recognition uses. Use Chrome or Edge for voice, or type a command and I'll still answer in voice.";
  }
  return "Your browser can't reach its speech service (Chrome and Edge send audio to Google's servers). Check your internet, VPN, firewall or ad-blocker. You can type a command instead and I'll still answer in voice.";
}

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function readStoredMicGranted(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(MIC_PERMISSION_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function writeStoredMicGranted(granted: boolean): void {
  try {
    if (typeof window === "undefined") return;
    if (granted) window.localStorage.setItem(MIC_PERMISSION_STORAGE_KEY, "true");
    else window.localStorage.removeItem(MIC_PERMISSION_STORAGE_KEY);
  } catch {
    // storage unavailable
  }
}

export function useVoiceOrb(options: {
  onTranscript: (text: string) => Promise<VoiceActionResult>;
  onNavigate?: (path: string, result: VoiceActionResult) => void;
  onWake?: () => void;
  defaultVoice?: VoicePresetId;
  wakePhraseEnabled?: boolean;
  thinkingDelayMs?: number;
}) {
  const [orbState, setOrbState] = useState<OrbState>("idle");
  const [orbVisible, setOrbVisible] = useState<boolean>(false);
  const orbVisibleRef = useRef<boolean>(false);
  orbVisibleRef.current = orbVisible;
  const [voiceId, setVoiceId] = useState<VoicePresetId>(options.defaultVoice ?? "nova");
  const [inputVol, setInputVol] = useState(0);
  const [outputVol, setOutputVol] = useState(0.15);
  const [transcript, setTranscript] = useState("");
  const [reply, setReply] = useState("");
  const [listening, setListening] = useState(false);
  const [taskProgress, setTaskProgress] = useState<{ current: number; total: number } | null>(null);
  const [speechUnavailable, setSpeechUnavailable] = useState(false);
  const voiceOutputAvailable =
    typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
  const [wakeStandbyActive, setWakeStandbyActive] = useState(false);
  const [wakeEnabled, setWakeEnabled] = useState<boolean>(options.wakePhraseEnabled ?? false);
  const [muted, setMuted] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [speechSupported, setSpeechSupported] = useState<boolean>(() => getSpeechRecognitionCtor() !== null);
  const [micPermission, setMicPermission] = useState<MicPermissionState>(() => {
    if (typeof navigator === "undefined") return "prompt";
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
      return "unsupported";
    }
    return readStoredMicGranted() ? "granted" : "prompt";
  });

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const modeRef = useRef<InternalMode>("idle");
  const mountedRef = useRef<boolean>(true);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const utterancesRef = useRef<SpeechSynthesisUtterance[]>([]);
  const speakIdRef = useRef<number>(0);
  const networkFailRef = useRef<number>(0);
  const rafRef = useRef<number>(0);
  const pulseRafRef = useRef<number>(0);
  const speakWatchdogRef = useRef<number>(0);
  const wakeRestartTimerRef = useRef<number>(0);
  const silenceTimerRef = useRef<number>(0);
  const wakeBackoffMsRef = useRef<number>(300);
  const gestureRetryAttachedRef = useRef<boolean>(false);

  const latestTranscriptRef = useRef<string>("");
  const handledFinalRef = useRef<boolean>(false);
  const speechActivityUntilRef = useRef<number>(0);
  const speechUnlockedRef = useRef<boolean>(false);

  const voiceMapRef = useRef<Partial<Record<VoicePresetId, SpeechSynthesisVoice>>>({});
  const voiceIdRef = useRef<VoicePresetId>(voiceId);
  voiceIdRef.current = voiceId;
  const mutedRef = useRef<boolean>(muted);
  mutedRef.current = muted;
  const wakeEnabledRef = useRef<boolean>(wakeEnabled);
  wakeEnabledRef.current = wakeEnabled;
  const micPermissionRef = useRef<MicPermissionState>(micPermission);
  micPermissionRef.current = micPermission;

  // Forward-declared callbacks stored in refs so mutually recursive transitions stay stable
  const startWakeStandbyRef = useRef<() => void>(() => {});
  const startCommandListeningRef = useRef<() => Promise<void>>(async () => {});

  const clearWakeTimer = useCallback(() => {
    if (wakeRestartTimerRef.current) {
      window.clearTimeout(wakeRestartTimerRef.current);
      wakeRestartTimerRef.current = 0;
    }
  }, []);

  const stopAudioMeter = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    setInputVol(0);
  }, []);

  const startListeningWave = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    const animate = (t: number) => {
      if (!mountedRef.current || modeRef.current !== "command_listening") {
        setInputVol(0);
        rafRef.current = 0;
        return;
      }
      const speakingNow = Date.now() < speechActivityUntilRef.current;
      const base = speakingNow ? 0.62 : 0.22;
      const swing = speakingNow ? 0.28 : 0.1;
      setInputVol(base + swing * Math.abs(Math.sin(t * (speakingNow ? 0.012 : 0.0045))));
      rafRef.current = requestAnimationFrame(animate);
    };
    rafRef.current = requestAnimationFrame(animate);
  }, []);

  // Unlock iOS/Android Safari speechSynthesis on first user tap/gesture
  const unlockSpeech = useCallback(() => {
    if (speechUnlockedRef.current) return;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    speechUnlockedRef.current = true;
    try {
      if (window.speechSynthesis.paused) window.speechSynthesis.resume();
      if (isMobileDevice() && !window.speechSynthesis.speaking) {
        const silent = new SpeechSynthesisUtterance("");
        silent.volume = 0;
        window.speechSynthesis.speak(silent);
      }
    } catch {
      // ignore
    }
  }, []);

  const clearSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = 0;
    }
  }, []);

  const stopActiveRecognition = useCallback(() => {
    clearWakeTimer();
    clearSilenceTimer();
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        try {
          rec.abort();
        } catch {
          // ignore
        }
      }
    }
    setWakeStandbyActive(false);
  }, [clearSilenceTimer, clearWakeTimer]);

  const scheduleWakeStandby = useCallback(
    (delayMs = 280) => {
      clearWakeTimer();
      if (!mountedRef.current) return;
      if (!wakeEnabledRef.current || micPermissionRef.current !== "granted") return;
      if (typeof document !== "undefined" && document.hidden) return;

      wakeRestartTimerRef.current = window.setTimeout(() => {
        wakeRestartTimerRef.current = 0;
        if (!mountedRef.current) return;
        if (modeRef.current === "idle" && wakeEnabledRef.current && micPermissionRef.current === "granted") {
          startWakeStandbyRef.current();
        }
      }, delayMs);
    },
    [clearWakeTimer]
  );

  const stopSpeaking = useCallback(
    (resumeStandby = true) => {
      if (speakWatchdogRef.current) {
        window.clearTimeout(speakWatchdogRef.current);
        speakWatchdogRef.current = 0;
      }
      cancelAnimationFrame(pulseRafRef.current);
      utteranceRef.current = null;
      speakIdRef.current += 1;
      utterancesRef.current = [];
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
      setOutputVol(0.15);
      if (modeRef.current === "speaking") {
        modeRef.current = "idle";
      }
      setOrbState((prev) => (prev === "speaking" ? "idle" : prev));
      if (resumeStandby) {
        scheduleWakeStandby(240);
      }
    },
    [scheduleWakeStandby]
  );

  const stopMic = useCallback(
    (resumeStandby = true) => {
      stopActiveRecognition();
      stopAudioMeter();
      setListening(false);
      if (modeRef.current === "command_listening" || modeRef.current === "wake_standby") {
        modeRef.current = "idle";
      }
      if (resumeStandby) {
        scheduleWakeStandby(280);
      }
    },
    [scheduleWakeStandby, stopActiveRecognition, stopAudioMeter]
  );

  const finishSpeaking = useCallback(
    (afterAction: AfterSpeakAction) => {
      if (speakWatchdogRef.current) {
        window.clearTimeout(speakWatchdogRef.current);
        speakWatchdogRef.current = 0;
      }
      cancelAnimationFrame(pulseRafRef.current);
      utteranceRef.current = null;
      if (!mountedRef.current) return;

      setOutputVol(0.15);
      setOrbState("idle");
      modeRef.current = "idle";

      if (afterAction === "dismiss") {
        setOrbVisible(false);
        scheduleWakeStandby(260);
      } else if (afterAction === "listen_command") {
        // Short acoustic settle delay so the mic never picks up speaker tail echo
        window.setTimeout(() => {
          if (mountedRef.current && modeRef.current === "idle") {
            void startCommandListeningRef.current();
          }
        }, 90);
      } else {
        scheduleWakeStandby(140);
      }
    },
    [scheduleWakeStandby]
  );

  const speak = useCallback(
    (text: string, overrideVoiceId?: VoicePresetId, afterAction: AfterSpeakAction = "standby") => {
      const id = overrideVoiceId ?? voiceIdRef.current;
      const preset = VOICE_PRESETS.find((v) => v.id === id) ?? VOICE_PRESETS[0];

      stopActiveRecognition();
      stopAudioMeter();
      setListening(false);
      if (speakWatchdogRef.current) {
        window.clearTimeout(speakWatchdogRef.current);
        speakWatchdogRef.current = 0;
      }
      cancelAnimationFrame(pulseRafRef.current);

      modeRef.current = "speaking";
      setOrbState("speaking");
      setReply(text);

      if (mutedRef.current || typeof window === "undefined" || !("speechSynthesis" in window)) {
        setOutputVol(0.65);
        speakWatchdogRef.current = window.setTimeout(() => {
          finishSpeaking(afterAction);
        }, 900);
        return;
      }

      if (!Object.keys(voiceMapRef.current).length) {
        voiceMapRef.current = assignDistinctVoices();
      }

      const wasBusy =
        window.speechSynthesis.speaking || window.speechSynthesis.pending;
      try {
        if (wasBusy) window.speechSynthesis.cancel();
        if (window.speechSynthesis.paused) window.speechSynthesis.resume();
      } catch {
        // ignore
      }

      // Chromium silently stops utterances longer than ~15s, so long answers are queued sentence by sentence.
      const sentences = (text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [text])
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      const chunks: string[] = [];
      for (const s of sentences) {
        const last = chunks[chunks.length - 1];
        if (last !== undefined && last.length + s.length < 90) chunks[chunks.length - 1] = `${last} ${s}`;
        else chunks.push(s);
      }
      if (chunks.length === 0) chunks.push(text);

      let settled = false;
      const myId = ++speakIdRef.current;
      const settle = () => {
        if (settled || speakIdRef.current !== myId) return;
        settled = true;
        utterancesRef.current = [];
        finishSpeaking(afterAction);
      };

      const pulse = (t: number) => {
        setOutputVol(0.55 + 0.35 * Math.abs(Math.sin(t * 0.008)));
        pulseRafRef.current = requestAnimationFrame(pulse);
      };

      const matched = voiceMapRef.current[id];
      const utts = chunks.map((chunk, idx) => {
        const u = new SpeechSynthesisUtterance(chunk);
        u.lang = matched?.lang || "en-GB";
        if (matched) u.voice = matched;
        u.rate = Math.min(1.22, preset.rate + 0.04);
        u.pitch = preset.pitch;
        u.volume = preset.volume;
        if (idx === 0) {
          u.onstart = () => {
            if (speakIdRef.current !== myId) return;
            cancelAnimationFrame(pulseRafRef.current);
            pulseRafRef.current = requestAnimationFrame(pulse);
          };
        }
        if (idx === chunks.length - 1) u.onend = settle;
        u.onerror = (ev) => {
          const errName = (ev as { error?: string } | undefined)?.error;
          if (errName === "canceled" || errName === "interrupted") {
            if (idx === chunks.length - 1) settle();
            return;
          }
          // Fatal TTS error (e.g. mobile audio blocked) — settle immediately instead of hanging
          settle();
        };
        return u;
      });
      // Pin references so Chromium never garbage-collects them before `onend` fires
      utterancesRef.current = utts;
      utteranceRef.current = utts[utts.length - 1];

      // Safety watchdog in case an OS speech driver fails to fire `onend`
      const maxSpeechMs = Math.max(4500, Math.min(150000, text.length * 110));
      speakWatchdogRef.current = window.setTimeout(settle, maxSpeechMs);

      const startBargeInListener = () => {
        // Mobile browsers share one audio session: starting SpeechRecognition during TTS kills voice playback
        if (isMobileDevice()) return;
        const Ctor = getSpeechRecognitionCtor();
        if (!Ctor || micPermissionRef.current !== "granted") return;
        try {
          const rec = new Ctor();
          rec.lang = "en-US";
          rec.continuous = true;
          rec.interimResults = true;
          rec.onresult = (ev: SpeechRecognitionEventLike) => {
            if (speakIdRef.current !== myId || modeRef.current !== "speaking") return;
            for (let i = ev.resultIndex ?? 0; i < ev.results.length; i++) {
              const phrase = (ev.results[i]?.[0]?.transcript || "").trim().toLowerCase();
              // Only interrupt on explicit stop words or wake word — never on Jarvis's own speaker echo
              const isStopOnly =
                /\b(stop|stop\s+talking|stop\s+speaking|be\s+quiet|shut\s+up|quiet|silence|hush|hold\s+on|enough|cancel|hey\s+jarvis|jarvis\s+stop)\b/.test(
                  phrase
                );
              if (isStopOnly) {
                try {
                  rec.onresult = null;
                  rec.onend = null;
                  rec.onerror = null;
                  rec.stop();
                } catch {
                  // ignore
                }
                if (recognitionRef.current === rec) recognitionRef.current = null;
                try {
                  window.speechSynthesis.cancel();
                } catch {
                  // ignore
                }
                window.setTimeout(() => {
                  try {
                    window.speechSynthesis.cancel();
                  } catch {
                    // ignore
                  }
                }, 10);
                if (speakWatchdogRef.current) {
                  window.clearTimeout(speakWatchdogRef.current);
                  speakWatchdogRef.current = 0;
                }
                cancelAnimationFrame(pulseRafRef.current);
                utterancesRef.current = [];
                utteranceRef.current = null;
                speakIdRef.current += 1;
                setOutputVol(0.15);
                modeRef.current = "idle";
                setOrbState("idle");
                setTranscript("Stopped");
                window.setTimeout(() => {
                  if (mountedRef.current && modeRef.current === "idle") {
                    void startCommandListeningRef.current();
                  }
                }, 100);
                return;
              }
            }
          };
          rec.onerror = () => {
            if (recognitionRef.current === rec) recognitionRef.current = null;
          };
          rec.onend = () => {
            if (recognitionRef.current === rec) recognitionRef.current = null;
          };
          recognitionRef.current = rec;
          rec.start();
        } catch {
          // ignore if mic unavailable during TTS
        }
      };

      const dispatchSpeak = () => {
        if (settled || speakIdRef.current !== myId) return;
        try {
          if (window.speechSynthesis.paused) window.speechSynthesis.resume();
          for (const u of utts) window.speechSynthesis.speak(u);
          // Start visual pulsing immediately in case the browser delays `onstart`
          if (!pulseRafRef.current) pulseRafRef.current = requestAnimationFrame(pulse);
          // Allow user to interrupt Orb immediately by saying "stop"
          startBargeInListener();
        } catch {
          settle();
        }
      };

      // Chrome silently drops `speak()` if called on the same tick as `cancel()`
      if (wasBusy) {
        window.setTimeout(dispatchSpeak, 30);
      } else {
        dispatchSpeak();
      }
    },
    [finishSpeaking, stopActiveRecognition, stopAudioMeter]
  );

  const submitQuery = useCallback(
    async (rawText: string, displayTranscript?: string) => {
      const cleaned = rawText.trim();
      if (!cleaned) return;

      stopMic(false);
      stopSpeaking(false);
      setOrbVisible(true);
      setMicError(null);
      setTranscript((displayTranscript ?? cleaned).trim());
      modeRef.current = "thinking";
      setOrbState("thinking");

      const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
      const minThinkMs = optionsRef.current.thinkingDelayMs ?? 0;
      const startedAt = Date.now();
      setTaskProgress(null);

      try {
        const res = await optionsRef.current.onTranscript(cleaned);
        if (!mountedRef.current) return;

        // Bigger tasks (several steps) get a longer, visible thinking phase before anything runs
        const total = res.stepCount ?? 1;
        if (total > 1) setTaskProgress({ current: 0, total });
        const wait = minThinkMs - (Date.now() - startedAt);
        if (wait > 0) await sleep(wait);
        if (!mountedRef.current) return;

        const cmds = res.commands && res.commands.length > 0 ? res.commands : res.command ? [res.command] : [];
        if (cmds.length === 1 && cmds[0].type === "stop_speaking") {
          setTaskProgress(null);
          stopSpeaking(false);
          setOrbState("idle");
          modeRef.current = "idle";
          return;
        }
        const isDismiss = cmds.length === 1 && cmds[0].type === "dismiss_orb";
        if (!isDismiss) {
          if (cmds.length === 0 && res.path) {
            optionsRef.current.onNavigate?.(res.path, res);
          }
          for (let i = 0; i < cmds.length; i++) {
            if (!mountedRef.current) return;
            if (cmds[i].type === "dismiss_orb") continue;
            if (total > 1) setTaskProgress({ current: Math.min(total, i + 1), total });
            optionsRef.current.onNavigate?.(res.path ?? "", { ...res, command: cmds[i], commands: undefined });
            if (cmds.length > 1 && i < cmds.length - 1) await sleep(120);
          }
        }
        setTaskProgress(null);
        // Stay open and keep listening until the user explicitly dismisses Orb ("exit", "go", "thank you, you can leave", etc.)
        speak(res.reply, undefined, isDismiss ? "dismiss" : "listen_command");
      } catch (err) {
        if (!mountedRef.current) return;
        setTaskProgress(null);
        const msg = err instanceof Error ? err.message : "Something went wrong while checking TradingView 2.0.";
        speak(msg, undefined, "listen_command");
      }
    },
    [speak, stopMic, stopSpeaking]
  );

  const startCommandListening = useCallback(async () => {
    stopActiveRecognition();
    stopSpeaking(false);
    stopAudioMeter();
    setMicError(null);
    setOrbVisible(true);
    latestTranscriptRef.current = "";
    handledFinalRef.current = false;

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setMicPermission("unsupported");
      setMicError("Microphone input is unavailable in this browser. Use the command box below.");
      return;
    }

    const SR = getSpeechRecognitionCtor();
    if (!SR) {
      setSpeechSupported(false);
      setMicError(
        "Live speech recognition is not supported by this browser (use Chrome, Edge, or Safari for voice, or type below)."
      );
      return;
    }

    // Ensure microphone permission is granted first
    if (micPermissionRef.current !== "granted") {
      try {
        const permStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        permStream.getTracks().forEach((t) => t.stop());
        writeStoredMicGranted(true);
        micPermissionRef.current = "granted";
        setMicPermission("granted");
      } catch (err) {
        const name = (err as { name?: string })?.name || "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          writeStoredMicGranted(false);
          setMicPermission("denied");
          setMicError(
            "Microphone access was denied. Allow microphone access in your browser settings to use voice commands."
          );
        } else {
          setMicError("Unable to access microphone. Check your audio input device or type a command below.");
        }
        return;
      }
    }

    modeRef.current = "command_listening";
    setTranscript("");
    setListening(true);
    startListeningWave();

    const mobile = isMobileDevice();
    const rec = new SR();
    recognitionRef.current = rec;
    rec.lang = "en-US";
    rec.interimResults = true;
    // Android Chrome duplicates segments & stalls with continuous=true; single-utterance mode is far cleaner on mobile
    rec.continuous = !mobile;

    const scheduleSubmitAfterSilence = (spokenText: string, hasFinal: boolean) => {
      clearSilenceTimer();
      const endsIncomplete =
        /\b(?:open|go|go\s+to|switch|switch\s+to|change|change\s+(?:my|the)|update|set|search|search\s+for|find|read|read\s+(?:me|the)|click|press|tap|buy|sell|zoom|scroll|write|save|from|and|then|to|for|the|my|a|an|with|at|when|it)$/i.test(
          spokenText.trim()
        );
      // Snappy 380ms after a final complete phrase; 850ms interim; 1450ms if pausing on a lead-in word
      const delayMs = endsIncomplete ? 1450 : hasFinal ? 380 : 850;
      silenceTimerRef.current = window.setTimeout(() => {
        silenceTimerRef.current = 0;
        const pending = latestTranscriptRef.current.trim();
        if (!handledFinalRef.current && pending.length > 0 && mountedRef.current) {
          handledFinalRef.current = true;
          try {
            rec.onresult = null;
            rec.onend = null;
            rec.stop();
          } catch {
            // ignore
          }
          void submitQuery(pending);
        }
      }, delayMs);
    };

    rec.onresult = (ev: SpeechRecognitionEventLike) => {
      if (handledFinalRef.current) return;
      const text = mergeSpeechResults(ev.results);
      const last = ev.results[ev.results.length - 1];
      latestTranscriptRef.current = text;
      speechActivityUntilRef.current = Date.now() + 650;
      setTranscript(text);
      if (networkFailRef.current > 0) {
        networkFailRef.current = 0;
        setSpeechUnavailable(false);
        setMicError(null);
      }

      if (text.length > 0) {
        scheduleSubmitAfterSilence(text, Boolean(last?.isFinal));
      }
    };

    rec.onerror = (ev: SpeechRecognitionErrorEventLike) => {
      clearSilenceTimer();
      if (ev?.error === "not-allowed" || ev?.error === "service-not-allowed") {
        writeStoredMicGranted(false);
        setMicPermission("denied");
        setMicError("Microphone or speech recognition permission was blocked by the browser.");
        stopMic(false);
        return;
      }
      if (ev?.error === "network") {
        networkFailRef.current += 1;
        stopMic(false);
        if (networkFailRef.current < 3 && typeof navigator !== "undefined" && navigator.onLine !== false) {
          // Transient hiccup: quietly try again
          window.setTimeout(() => {
            if (mountedRef.current && modeRef.current === "idle") void startCommandListeningRef.current();
          }, 700);
        } else {
          setSpeechUnavailable(true);
          setMicError(describeSpeechNetworkProblem());
        }
        return;
      }
      if (ev?.error === "no-speech" && orbVisibleRef.current) {
        // Stay ready in command mode — onend will smoothly re-arm if orb is still open
        return;
      }
      if (ev?.error && ev.error !== "no-speech" && ev.error !== "aborted") {
        setMicError(`Voice recognition paused (${ev.error}). Tap the orb or say "${WAKE_WORD_DISPLAY}".`);
      }
      stopMic(true);
    };

    rec.onend = () => {
      clearSilenceTimer();
      if (handledFinalRef.current) return;
      const pending = latestTranscriptRef.current.trim();
      if (pending.length > 0) {
        handledFinalRef.current = true;
        void submitQuery(pending);
      } else if (orbVisibleRef.current && modeRef.current === "command_listening") {
        // Keep listening continuously while Orb is open until the user says "exit" / "go" / "thank you, you can leave"
        stopAudioMeter();
        modeRef.current = "idle";
        window.setTimeout(() => {
          if (mountedRef.current && orbVisibleRef.current && modeRef.current === "idle") {
            void startCommandListeningRef.current();
          }
        }, 250);
      } else {
        stopMic(true);
      }
    };

    try {
      rec.start();
    } catch {
      stopMic(true);
    }
  }, [clearSilenceTimer, startListeningWave, stopActiveRecognition, stopAudioMeter, stopMic, stopSpeaking, submitQuery]);

  startCommandListeningRef.current = startCommandListening;

  const startWakeStandby = useCallback(() => {
    clearWakeTimer();
    if (!mountedRef.current) return;
    if (!wakeEnabledRef.current || micPermissionRef.current !== "granted") return;
    if (modeRef.current !== "idle") return;
    if (typeof document !== "undefined" && document.hidden) return;

    const SR = getSpeechRecognitionCtor();
    if (!SR) {
      setSpeechSupported(false);
      return;
    }

    stopActiveRecognition();
    modeRef.current = "wake_standby";

    let wakeMatchedInTurn = false;
    let wakeRemainderInTurn = "";
    let wakeHandled = false;
    let wakeInterimTimer = 0;

    const clearInterimTimer = () => {
      if (wakeInterimTimer) {
        window.clearTimeout(wakeInterimTimer);
        wakeInterimTimer = 0;
      }
    };

    const handleFinalWake = (remainder: string, rawHeard?: string) => {
      clearInterimTimer();
      if (wakeHandled || !mountedRef.current) return;
      wakeHandled = true;
      stopActiveRecognition();
      modeRef.current = "idle";
      setOrbVisible(true);
      optionsRef.current.onWake?.();

      const display = (rawHeard || (remainder ? `${WAKE_WORD_DISPLAY}, ${remainder}` : WAKE_WORD_DISPLAY)).trim();
      if (remainder.length > 0) {
        void submitQuery(remainder, display);
      } else {
        setTranscript(display);
        speak("Yes, I'm here. What do you need?", undefined, "listen_command");
      }
    };

    const rec = new SR();
    recognitionRef.current = rec;
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.continuous = true;

    rec.onresult = (ev: SpeechRecognitionEventLike) => {
      wakeBackoffMsRef.current = 300;
      if (networkFailRef.current > 0) {
        networkFailRef.current = 0;
        setSpeechUnavailable(false);
        setMicError(null);
      }
      const total = ev.results.length;
      if (total === 0) return;

      // Join a rolling 3-segment window so a brief pause between "Hey" and "help me" still matches
      const windowStart = Math.max(0, total - 3);
      const windowChunks: string[] = [];
      for (let i = windowStart; i < total; i++) {
        const piece = (ev.results[i]?.[0]?.transcript ?? "").trim();
        if (piece) windowChunks.push(piece);
      }
      const combined = windowChunks.join(" ").trim();
      if (!combined) return;

      const parsed = parseWakeWord(combined);
      if (parsed.matched) {
        wakeMatchedInTurn = true;
        wakeRemainderInTurn = parsed.remainder;
        // Pop the orb onto the screen immediately on interim wake detection and show exact heard phrase
        setOrbVisible(true);
        optionsRef.current.onWake?.();
        setTranscript(combined);

        const latestSegment = ev.results[total - 1];
        if (latestSegment?.isFinal) {
          handleFinalWake(parsed.remainder, combined);
        } else {
          // Give 850ms settle window when user is speaking a command right after "Jarvis"
          // so sentences like "Hey Jarvis, buy gold at 3500..." stay intact while remaining snappy.
          clearInterimTimer();
          const capturedRemainder = parsed.remainder;
          const capturedRaw = combined;
          const settleMs = capturedRemainder.length > 0 ? 850 : 350;
          wakeInterimTimer = window.setTimeout(() => {
            handleFinalWake(capturedRemainder, capturedRaw);
          }, settleMs);
        }
      }
    };

    rec.onerror = (ev: SpeechRecognitionErrorEventLike) => {
      clearInterimTimer();
      setWakeStandbyActive(false);
      recognitionRef.current = null;
      modeRef.current = "idle";

      if (ev?.error === "not-allowed" || ev?.error === "service-not-allowed") {
        // Distinguish real permission denial from browser requiring one user gesture after tab reload
        if (typeof navigator !== "undefined" && navigator.permissions?.query) {
          navigator.permissions
            .query({ name: "microphone" as PermissionName })
            .then((status) => {
              if (!mountedRef.current) return;
              if (status.state === "denied") {
                writeStoredMicGranted(false);
                setMicPermission("denied");
              } else if (!gestureRetryAttachedRef.current) {
                gestureRetryAttachedRef.current = true;
                const retryOnGesture = () => {
                  gestureRetryAttachedRef.current = false;
                  window.removeEventListener("pointerdown", retryOnGesture);
                  window.removeEventListener("click", retryOnGesture);
                  window.removeEventListener("touchstart", retryOnGesture);
                  window.removeEventListener("keydown", retryOnGesture);
                  scheduleWakeStandby(100);
                };
                window.addEventListener("pointerdown", retryOnGesture, { once: true });
                window.addEventListener("click", retryOnGesture, { once: true });
                window.addEventListener("touchstart", retryOnGesture, { once: true });
                window.addEventListener("keydown", retryOnGesture, { once: true });
              }
            })
            .catch(() => {
              writeStoredMicGranted(false);
              setMicPermission("denied");
            });
        }
        return;
      }

      if (ev?.error === "aborted") return;
      if (ev?.error === "network") {
        networkFailRef.current += 1;
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          setSpeechUnavailable(true);
          setMicError(describeSpeechNetworkProblem());
          return;
        }
        // In background standby, back off gently and keep trying so "Orb" recovers automatically
        wakeBackoffMsRef.current = Math.min(8000, wakeBackoffMsRef.current * 1.8);
        scheduleWakeStandby(wakeBackoffMsRef.current);
        return;
      }
      wakeBackoffMsRef.current = Math.min(2000, wakeBackoffMsRef.current * 1.6);
      scheduleWakeStandby(wakeBackoffMsRef.current);
    };

    rec.onend = () => {
      clearInterimTimer();
      setWakeStandbyActive(false);
      if (recognitionRef.current === rec) {
        recognitionRef.current = null;
      }
      if (wakeMatchedInTurn && !wakeHandled) {
        handleFinalWake(wakeRemainderInTurn);
        return;
      }
      if (modeRef.current === "wake_standby") {
        modeRef.current = "idle";
      }
      if (modeRef.current === "idle") {
        scheduleWakeStandby(wakeBackoffMsRef.current);
      }
    };

    try {
      rec.start();
      setWakeStandbyActive(true);
    } catch {
      setWakeStandbyActive(false);
      recognitionRef.current = null;
      modeRef.current = "idle";
      wakeBackoffMsRef.current = Math.min(2000, wakeBackoffMsRef.current * 1.6);
      scheduleWakeStandby(wakeBackoffMsRef.current);
    }
  }, [clearWakeTimer, scheduleWakeStandby, speak, stopActiveRecognition, submitQuery]);

  startWakeStandbyRef.current = startWakeStandby;

  const requestMicPermission = useCallback(async (): Promise<boolean> => {
    setMicError(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setMicPermission("unsupported");
      setMicError("Microphone access is not supported in this browser. You can still type commands below.");
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      writeStoredMicGranted(true);
      micPermissionRef.current = "granted";
      setMicPermission("granted");
      setMicError(null);
      if (wakeEnabledRef.current && modeRef.current === "idle") {
        scheduleWakeStandby(120);
      }
      return true;
    } catch (err) {
      writeStoredMicGranted(false);
      const name = (err as { name?: string })?.name || "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        micPermissionRef.current = "denied";
        setMicPermission("denied");
        setMicError(
          "Microphone permission was denied. Allow microphone access in your browser's site settings, then try again."
        );
      } else {
        setMicError("Could not access a microphone device. Check that your microphone is connected.");
      }
      return false;
    }
  }, [scheduleWakeStandby]);

  const startListening = useCallback(async () => {
    unlockSpeech();
    if (listening) {
      stopMic(true);
      return;
    }
    networkFailRef.current = 0;
    setSpeechUnavailable(false);
    await startCommandListening();
  }, [listening, startCommandListening, stopMic, unlockSpeech]);

  const summonOrb = useCallback(
    async (listenImmediately = true) => {
      unlockSpeech();
      setOrbVisible(true);
      if (listenImmediately && micPermissionRef.current === "granted" && getSpeechRecognitionCtor() !== null) {
        await startCommandListening();
      }
    },
    [startCommandListening, unlockSpeech]
  );

  const dismissOrb = useCallback(() => {
    stopMic(false);
    stopSpeaking(false);
    setOrbVisible(false);
    modeRef.current = "idle";
    scheduleWakeStandby(220);
  }, [scheduleWakeStandby, stopMic, stopSpeaking]);

  // Sync browser permission status & start wake-word listener automatically once granted
  useEffect(() => {
    setSpeechSupported(getSpeechRecognitionCtor() !== null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setMicPermission("unsupported");
      return;
    }

    let permStatus: PermissionStatus | null = null;
    let alive = true;

    if (navigator.permissions && typeof navigator.permissions.query === "function") {
      navigator.permissions
        .query({ name: "microphone" as PermissionName })
        .then((status) => {
          if (!alive) return;
          permStatus = status;
          const syncState = () => {
            if (!alive) return;
            if (status.state === "granted") {
              writeStoredMicGranted(true);
              micPermissionRef.current = "granted";
              setMicPermission("granted");
              setMicError(null);
              if (wakeEnabledRef.current && modeRef.current === "idle") {
                scheduleWakeStandby(150);
              }
            } else if (status.state === "denied") {
              writeStoredMicGranted(false);
              micPermissionRef.current = "denied";
              setMicPermission("denied");
              stopActiveRecognition();
            } else {
              const stored = readStoredMicGranted() ? "granted" : "prompt";
              micPermissionRef.current = stored;
              setMicPermission(stored);
            }
          };
          syncState();
          status.onchange = syncState;
        })
        .catch(() => {
          if (readStoredMicGranted() && wakeEnabledRef.current && modeRef.current === "idle") {
            scheduleWakeStandby(150);
          }
        });
    } else if (readStoredMicGranted() && wakeEnabledRef.current && modeRef.current === "idle") {
      scheduleWakeStandby(150);
    }

    return () => {
      alive = false;
      if (permStatus) permStatus.onchange = null;
    };
  }, [scheduleWakeStandby, stopActiveRecognition]);

  // Pause background wake listener when browser tab is hidden, and resume when tab becomes visible
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibilityChange = () => {
      if (document.hidden) {
        if (modeRef.current === "wake_standby") {
          stopActiveRecognition();
          modeRef.current = "idle";
        }
      } else if (modeRef.current === "idle" && wakeEnabledRef.current && micPermissionRef.current === "granted") {
        scheduleWakeStandby(200);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [scheduleWakeStandby, stopActiveRecognition]);

  // Retry voice recognition automatically once the connection comes back
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onOnline = () => {
      networkFailRef.current = 0;
      setSpeechUnavailable(false);
      setMicError(null);
      if (modeRef.current === "idle" && wakeEnabledRef.current && micPermissionRef.current === "granted") {
        scheduleWakeStandby(300);
      }
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [scheduleWakeStandby]);

  // React to wakeEnabled toggle changes
  useEffect(() => {
    wakeEnabledRef.current = wakeEnabled;
    if (!wakeEnabled && modeRef.current === "wake_standby") {
      stopActiveRecognition();
      modeRef.current = "idle";
    } else if (wakeEnabled && micPermissionRef.current === "granted" && modeRef.current === "idle") {
      scheduleWakeStandby(150);
    }
  }, [wakeEnabled, scheduleWakeStandby, stopActiveRecognition]);

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const load = () => {
      voiceMapRef.current = assignDistinctVoices();
    };
    load();
    window.speechSynthesis.addEventListener?.("voiceschanged", load);
    return () => {
      window.speechSynthesis.removeEventListener?.("voiceschanged", load);
    };
  }, []);

  useEffect(() => {
    const hardStopSpeech = () => {
      speakIdRef.current += 1;
      utterancesRef.current = [];
      utteranceRef.current = null;
      if (speakWatchdogRef.current) {
        window.clearTimeout(speakWatchdogRef.current);
        speakWatchdogRef.current = 0;
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
      try {
        recognitionRef.current?.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    };

    window.addEventListener("beforeunload", hardStopSpeech);
    window.addEventListener("pagehide", hardStopSpeech);
    return () => {
      window.removeEventListener("beforeunload", hardStopSpeech);
      window.removeEventListener("pagehide", hardStopSpeech);
      hardStopSpeech();
    };
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearWakeTimer();
      stopMic(false);
      stopSpeaking(false);
    };
  }, [clearWakeTimer, stopMic, stopSpeaking]);

  return {
    orbState,
    orbVisible,
    setOrbVisible,
    taskProgress,
    speechUnavailable,
    voiceOutputAvailable,
    summonOrb,
    dismissOrb,
    voiceId,
    setVoiceId,
    volumes: { input: inputVol, output: outputVol },
    transcript,
    reply,
    listening,
    wakeStandbyActive,
    wakeEnabled,
    setWakeEnabled,
    muted,
    setMuted,
    micPermission,
    micError,
    speechSupported,
    requestMicPermission,
    startListening,
    stopMic,
    stopSpeaking,
    submitQuery,
    speak,
    unlockSpeech,
  };
}
