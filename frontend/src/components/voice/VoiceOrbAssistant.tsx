import React, { useEffect, useState } from 'react';
import { Ear, Keyboard, Mic, MicOff, Send, ShieldCheck, Volume2, VolumeX, X } from 'lucide-react';
import { Shdr18 } from '../ui/shdr-18';
import { useVoiceOrb } from '../../hooks/useVoiceOrb';
import {
  evaluateWebsiteVoiceQuery,
  WAKE_WORD_DISPLAY,
  type VoiceActionResult,
  type WebsiteVoiceContext,
} from '../../lib/voiceAssistant';

interface VoiceOrbAssistantProps {
  context: WebsiteVoiceContext;
  onExecuteResult: (result: VoiceActionResult) => void;
}

const MOBILE_QUICK_COMMANDS: Array<{ label: string; query: string }> = [
  { label: 'Analyze chart', query: 'analyze the chart' },
  { label: 'Gold 15m', query: 'switch to gold 15m' },
  { label: 'My stats', query: 'check my stats' },
  { label: 'Top news', query: 'latest market news' },
  { label: 'Watchlist', query: 'open watchlist' },
];

export const VoiceOrbAssistant: React.FC<VoiceOrbAssistantProps> = ({ context, onExecuteResult }) => {
  const [typing, setTyping] = useState(false);
  const [textInput, setTextInput] = useState('');
  const [permPromptMinimized, setPermPromptMinimized] = useState(false);
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );
  const voice = useVoiceOrb({
    onTranscript: (text) => evaluateWebsiteVoiceQuery(text, context),
    onNavigate: (_path, result) => onExecuteResult(result),
    defaultVoice: 'atlas',
    wakePhraseEnabled: true,
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsCompactViewport(window.innerWidth < 640);
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const { orbVisible, orbState, listening, dismissOrb, speechUnavailable } = voice;

  // If the browser's speech service can't be reached, fall back to typing (replies stay spoken)
  useEffect(() => {
    if (speechUnavailable) setTyping(true);
  }, [speechUnavailable]);

  // Escape hides the orb
  useEffect(() => {
    if (!orbVisible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismissOrb();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [orbVisible, dismissOrb]);

  const handleTextSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const query = textInput.trim();
    if (!query) return;
    voice.unlockSpeech();
    setTextInput('');
    await voice.submitQuery(query);
  };

  // Always bottom-right, lifted above the control strip and dock; tighter offset on mobile so orb never overflows
  const bottomClass =
    context.dockOpen && context.activeView === 'chart'
      ? 'bottom-[216px] sm:bottom-[272px]'
      : 'bottom-[64px] sm:bottom-[60px]';

  const orbSize = isCompactViewport ? 108 : 156;
  const glowSizeClass = isCompactViewport ? 'w-32 h-32' : 'w-44 h-44';

  const showPermissionCard = !orbVisible && voice.micPermission === 'prompt' && !permPromptMinimized;

  const stateLabel = listening
    ? 'Listening'
    : orbState === 'thinking'
    ? voice.taskProgress
      ? `Thinking · ${voice.taskProgress.current > 0 ? `step ${voice.taskProgress.current} of ${voice.taskProgress.total}` : `${voice.taskProgress.total} steps`}`
      : 'Thinking'
    : orbState === 'speaking'
    ? 'Speaking'
    : 'Ready';

  const glow =
    orbState === 'thinking'
      ? 'bg-indigo-400/40'
      : orbState === 'speaking'
      ? 'bg-amber-400/40'
      : listening
      ? 'bg-cyan-400/45'
      : 'bg-blue-400/20';

  // Show reply caption whenever muted, voice output unavailable, or on mobile (in case phone is on silent/vibrate)
  const showReplyText = !!voice.reply && (voice.muted || !voice.voiceOutputAvailable || isCompactViewport);

  return (
    <div
      className={`fixed ${bottomClass} right-3 sm:right-4 z-50 flex flex-col items-end gap-2 max-w-[calc(100vw-24px)] pointer-events-none select-none`}
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      {/* First-time microphone permission */}
      {showPermissionCard && (
        <div
          role="dialog"
          aria-label="Enable TradingView 2.0 voice assistant"
          className="pointer-events-auto w-[min(300px,calc(100vw-24px))] rounded-2xl border border-[#26262b] bg-[#111113]/95 p-4 text-white shadow-[0_20px_60px_rgba(0,0,0,0.75)] backdrop-blur-xl space-y-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck size={16} className="text-orange-400" />
              <span className="text-xs font-semibold">Allow microphone for {WAKE_WORD_DISPLAY}</span>
            </div>
            <button
              type="button"
              onClick={() => setPermPromptMinimized(true)}
              className="w-5 h-5 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10"
              aria-label="Dismiss"
            >
              <X size={13} />
            </button>
          </div>
          <p className="text-[11.5px] leading-relaxed text-zinc-400">
            Allow the microphone once, then say <span className="font-semibold text-white">“{WAKE_WORD_DISPLAY}”</span> anytime for hands-free control.
          </p>
          {voice.micError && (
            <div className="rounded-xl border border-[#f23645]/40 bg-[#f23645]/10 px-2.5 py-1.5 text-[11px] text-[#fca5a5]">
              {voice.micError}
            </div>
          )}
          <button
            type="button"
            onClick={async () => {
              voice.unlockSpeech();
              const ok = await voice.requestMicPermission();
              if (ok) setPermPromptMinimized(true);
            }}
            className="w-full py-2.5 sm:py-2 rounded-full bg-white hover:bg-zinc-200 active:scale-[0.98] text-zinc-950 text-[13px] sm:text-[12px] font-semibold flex items-center justify-center gap-1.5 transition touch-manipulation"
          >
            <Mic size={14} />
            <span>Allow Microphone</span>
          </button>
        </div>
      )}

      {/* The orb itself: SHDR-18, bottom right. Floating speech bubble ABOVE shows user's question. */}
      {orbVisible && (
        <div className="pointer-events-auto flex flex-col items-center gap-1.5" aria-label="TradingView 2.0 voice orb">
          {/* Floating speech bubble showing what Jarvis is listening to / heard */}
          {(voice.transcript || listening) && (
            <div
              role="status"
              aria-live="polite"
              data-testid="orb-transcript-bubble"
              className="relative max-w-[280px] rounded-2xl border border-[#2b2b30] bg-[#111113]/95 px-3.5 py-2 text-center text-[12px] font-medium leading-snug text-white shadow-[0_12px_36px_rgba(0,0,0,0.7)] backdrop-blur-xl"
            >
              <span>
                {voice.transcript ? `“${voice.transcript}”` : 'Listening…'}
              </span>
              <span
                aria-hidden="true"
                className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-3 h-3 rotate-45 bg-[#111113]/95 border-r border-b border-[#2b2b30]"
              />
            </div>
          )}

          {showReplyText && (
            <div className="max-w-[min(280px,calc(100vw-24px))] max-h-[120px] overflow-y-auto rounded-2xl bg-[#0d1424]/95 border border-white/10 px-3 py-2 text-[12px] sm:text-[11.5px] leading-relaxed text-[#e2e8f0] shadow-xl">
              {voice.reply}
            </div>
          )}

          {typing && (
            <div className="flex flex-col items-end gap-1.5 w-[min(290px,calc(100vw-24px))]">
              <div className="flex flex-wrap justify-end gap-1">
                {MOBILE_QUICK_COMMANDS.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={() => {
                      voice.unlockSpeech();
                      void voice.submitQuery(chip.query);
                    }}
                    className="px-2.5 py-1 rounded-full bg-[#0d1424]/90 border border-white/12 text-[11px] text-[#cbd5e1] hover:text-white hover:border-cyan-400/50 active:scale-95 transition touch-manipulation"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
              <form onSubmit={handleTextSubmit} className="flex items-center gap-1.5 w-full">
                <input
                  autoFocus={!isCompactViewport}
                  type="text"
                  enterKeyHint="send"
                  value={textInput}
                  onChange={(e) => setTextInput(e.target.value)}
                  placeholder="Type a command…"
                  className="flex-1 min-w-0 h-10 sm:h-8 rounded-xl bg-[#070b12]/95 border border-white/15 px-3 text-[16px] sm:text-[12px] text-white placeholder-[#64748b] outline-none focus:border-cyan-400/70"
                />
                <button
                  type="submit"
                  disabled={!textInput.trim()}
                  className="w-10 h-10 sm:w-8 sm:h-8 shrink-0 rounded-xl bg-[#2962ff] disabled:opacity-40 text-white flex items-center justify-center active:scale-95 transition touch-manipulation"
                  aria-label="Send"
                >
                  <Send size={14} />
                </button>
              </form>
            </div>
          )}

          <div className="relative flex items-center justify-center">
            <div
              className={`absolute ${glowSizeClass} rounded-full blur-3xl transition-all duration-500 pointer-events-none ${glow} ${
                orbState === 'idle' && !listening ? 'scale-90' : 'scale-110'
              }`}
            />
            <button
              type="button"
              onClick={() => {
                voice.unlockSpeech();
                if (orbState === 'speaking') {
                  voice.stopSpeaking(false);
                  void voice.startListening();
                } else if (orbState !== 'thinking') {
                  void voice.startListening();
                }
              }}
              className="relative rounded-full focus:outline-none active:scale-95 transition-transform touch-manipulation"
              title={listening ? 'Listening… tap to stop' : orbState === 'speaking' ? 'Tap to interrupt' : 'Tap to talk'}
              aria-label="Voice orb"
            >
              <Shdr18
                size={orbSize}
                state={orbState}
                volumes={voice.volumes}
                pauseOffscreen={false}
                ariaLabel="TradingView 2.0 voice orb"
              />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <span
              className={`px-3 py-1 sm:px-2.5 sm:py-0.5 rounded-full text-[11px] sm:text-[10.5px] font-semibold border backdrop-blur ${
                listening
                  ? 'bg-cyan-500/15 text-cyan-200 border-cyan-400/40'
                  : orbState === 'thinking'
                  ? 'bg-indigo-500/15 text-indigo-200 border-indigo-400/40'
                  : orbState === 'speaking'
                  ? 'bg-amber-500/15 text-amber-200 border-amber-400/40'
                  : 'bg-[#0d1422]/80 text-[#94a3b8] border-white/10'
              }`}
            >
              {stateLabel}
            </span>
            <button
              type="button"
              onClick={() => setTyping((t) => !t)}
              className="w-9 h-9 sm:w-7 sm:h-7 rounded-full bg-[#0d1422]/90 border border-white/12 text-[#94a3b8] hover:text-white active:scale-95 flex items-center justify-center transition touch-manipulation"
              title="Type instead"
              aria-label="Type a command"
            >
              <Keyboard size={14} className="sm:w-3 sm:h-3" />
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !voice.muted;
                voice.setMuted(next);
                if (next) voice.stopSpeaking();
              }}
              className="w-9 h-9 sm:w-7 sm:h-7 rounded-full bg-[#0d1422]/90 border border-white/12 text-[#94a3b8] hover:text-white active:scale-95 flex items-center justify-center transition touch-manipulation"
              title={voice.muted ? 'Unmute voice' : 'Mute voice'}
              aria-label={voice.muted ? 'Unmute voice' : 'Mute voice'}
            >
              {voice.muted ? <VolumeX size={14} className="sm:w-3 sm:h-3" /> : <Volume2 size={14} className="sm:w-3 sm:h-3" />}
            </button>
            <button
              type="button"
              onClick={() => dismissOrb()}
              className="w-9 h-9 sm:w-7 sm:h-7 rounded-full bg-[#0d1422]/90 border border-white/12 text-[#94a3b8] hover:text-white active:scale-95 flex items-center justify-center transition touch-manipulation"
              title={`Hide (say “${WAKE_WORD_DISPLAY}” to bring it back)`}
              aria-label="Hide orb"
            >
              <X size={15} className="sm:w-3 sm:h-3" />
            </button>
          </div>

          {voice.micError && (
            <div className="max-w-[260px] rounded-xl border border-[#f59e0b]/35 bg-[#f59e0b]/10 px-2.5 py-1.5 text-[10.5px] text-[#fde68a]">
              {voice.micError}
            </div>
          )}
        </div>
      )}

      {/* Quiet standby chip while the orb is hidden */}
      {!orbVisible && !showPermissionCard && (
        <button
          type="button"
          onClick={() => {
            voice.unlockSpeech();
            if (voice.micPermission === 'prompt') setPermPromptMinimized(false);
            else void voice.summonOrb(true);
          }}
          className="pointer-events-auto h-9 px-3.5 sm:h-7 sm:px-2.5 rounded-full border border-white/15 bg-[#0d1422]/90 backdrop-blur-md shadow-lg flex items-center gap-1.5 text-[12px] sm:text-[10.5px] font-medium text-[#cbd5e1] sm:text-[#8b9bb4] hover:text-white active:scale-95 transition touch-manipulation"
          title={`Say “${WAKE_WORD_DISPLAY}”, or click to open the orb`}
        >
          {voice.wakeStandbyActive ? (
            <span className="w-2 h-2 sm:w-1.5 sm:h-1.5 rounded-full bg-cyan-400 animate-pulse" />
          ) : voice.micPermission === 'denied' ? (
            <MicOff size={13} className="text-[#f23645] sm:w-[11px] sm:h-[11px]" />
          ) : (
            <Ear size={13} className="text-cyan-400 sm:w-[11px] sm:h-[11px]" />
          )}
          <span>{voice.micPermission === 'prompt' ? `Enable “${WAKE_WORD_DISPLAY}”` : `Say “${WAKE_WORD_DISPLAY}”`}</span>
        </button>
      )}
    </div>
  );
};
