
import React, { useState, useRef, useCallback, useEffect } from 'react';
import { GoogleGenAI, LiveServerMessage, Modality } from '@google/genai';
import { COURSE_DAYS, SYSTEM_INSTRUCTION } from './constants';
import { CourseDay, SessionState, VoiceName } from './types';
import { decode, decodeAudioData, createPcmBlob } from './utils/audio';

const App: React.FC = () => {
  const [currentDayIndex, setCurrentDayIndex] = useState(0);
  const [sessionState, setSessionState] = useState<SessionState>({
    isActive: false,
    isConnecting: false,
    error: null,
    transcription: '',
  });

  const activeDay = COURSE_DAYS[currentDayIndex];
  
  // Audio context and nodes
  const inputAudioContextRef = useRef<AudioContext | null>(null);
  const outputAudioContextRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const sourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const micStreamRef = useRef<MediaStream | null>(null);
  const sessionRef = useRef<any>(null);

  const stopSession = useCallback(() => {
    if (sessionRef.current) {
      sessionRef.current.close?.();
      sessionRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach(t => t.stop());
      micStreamRef.current = null;
    }
    if (sourcesRef.current) {
      sourcesRef.current.forEach(s => {
        try { s.stop(); } catch (e) {}
      });
      sourcesRef.current.clear();
    }
    setSessionState(prev => ({ ...prev, isActive: false, isConnecting: false }));
  }, []);

  const startSession = async () => {
    if (!process.env.API_KEY) {
      setSessionState(prev => ({ ...prev, error: 'API Key is missing.' }));
      return;
    }

    setSessionState(prev => ({ ...prev, isConnecting: true, error: null, transcription: '' }));

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      
      inputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      outputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;

      const instruction = SYSTEM_INSTRUCTION
        .replace('[DAY_NUMBER]', activeDay.id.toString())
        .replace('[DAY_TITLE]', activeDay.title)
        .replace('[DAY_CONTENT]', activeDay.content);

      const sessionPromise = ai.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-12-2025',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: VoiceName.Charon } },
          },
          systemInstruction: instruction,
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
        callbacks: {
          onopen: () => {
            setSessionState(prev => ({ ...prev, isActive: true, isConnecting: false }));
            
            const source = inputAudioContextRef.current!.createMediaStreamSource(stream);
            const scriptProcessor = inputAudioContextRef.current!.createScriptProcessor(4096, 1, 1);
            
            scriptProcessor.onaudioprocess = (e) => {
              const inputData = e.inputBuffer.getChannelData(0);
              const pcmBlob = createPcmBlob(inputData);
              sessionPromise.then(session => {
                if (sessionRef.current) {
                  session.sendRealtimeInput({ media: pcmBlob });
                }
              });
            };

            source.connect(scriptProcessor);
            scriptProcessor.connect(inputAudioContextRef.current!.destination);
          },
          onmessage: async (message: LiveServerMessage) => {
            const audioData = message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
            if (audioData && outputAudioContextRef.current) {
              const ctx = outputAudioContextRef.current;
              nextStartTimeRef.current = Math.max(nextStartTimeRef.current, ctx.currentTime);
              const buffer = await decodeAudioData(decode(audioData), ctx, 24000, 1);
              const sourceNode = ctx.createBufferSource();
              sourceNode.buffer = buffer;
              sourceNode.connect(ctx.destination);
              sourceNode.addEventListener('ended', () => sourcesRef.current.delete(sourceNode));
              sourceNode.start(nextStartTimeRef.current);
              nextStartTimeRef.current += buffer.duration;
              sourcesRef.current.add(sourceNode);
            }

            if (message.serverContent?.interrupted) {
              sourcesRef.current.forEach(s => {
                try { s.stop(); } catch(e) {}
              });
              sourcesRef.current.clear();
              nextStartTimeRef.current = 0;
            }

            if (message.serverContent?.inputTranscription) {
              setSessionState(prev => ({ ...prev, transcription: `You: ${message.serverContent!.inputTranscription!.text}` }));
            }
            if (message.serverContent?.outputTranscription) {
              setSessionState(prev => ({ ...prev, transcription: `Seth: ${message.serverContent!.outputTranscription!.text}` }));
            }
          },
          onerror: (e) => {
            setSessionState(prev => ({ ...prev, error: 'A connection error occurred.', isActive: false, isConnecting: false }));
          },
          onclose: () => {
            setSessionState(prev => ({ ...prev, isActive: false }));
          }
        }
      });

      sessionRef.current = await sessionPromise;
    } catch (err) {
      setSessionState(prev => ({ ...prev, error: 'Could not access microphone or connect to Gemini.', isConnecting: false }));
    }
  };

  const nextDay = () => {
    if (currentDayIndex < COURSE_DAYS.length - 1) {
      stopSession();
      setCurrentDayIndex(prev => prev + 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const prevDay = () => {
    if (currentDayIndex > 0) {
      stopSession();
      setCurrentDayIndex(prev => prev - 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center bg-slate-950 text-slate-100 overflow-x-hidden selection:bg-blue-500/30">
      {/* Header */}
      <header className="w-full max-w-5xl px-4 md:px-6 py-6 md:py-8 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-slate-800 bg-slate-950/80 backdrop-blur-md sticky top-0 z-40">
        <div className="flex items-center justify-between w-full md:w-auto">
          <div>
            <h1 className="text-xl md:text-2xl font-bold tracking-tight text-white flex items-center gap-2">
              <span className="bg-blue-600 px-1.5 py-0.5 rounded text-sm md:text-base">RM</span>
              Reels Master
            </h1>
            <p className="text-slate-400 text-xs md:text-sm font-medium">Seth Anderson</p>
          </div>
          {/* Mobile Progress dots */}
          <div className="md:hidden flex gap-1">
            {COURSE_DAYS.map((_, i) => (
              <div 
                key={i} 
                className={`h-1.5 w-1.5 rounded-full transition-colors ${i <= currentDayIndex ? 'bg-blue-500' : 'bg-slate-800'}`}
              />
            ))}
          </div>
        </div>
        
        <div className="hidden md:block text-right">
          <p className="text-[10px] text-slate-500 uppercase font-bold tracking-widest mb-1">Course Progress</p>
          <div className="flex gap-1">
            {COURSE_DAYS.map((_, i) => (
              <div 
                key={i} 
                className={`h-1.5 w-8 rounded-full transition-all duration-500 ${i <= currentDayIndex ? 'bg-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.5)]' : 'bg-slate-800'}`}
              />
            ))}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="w-full max-w-5xl px-4 md:px-6 py-8 md:py-12 flex flex-col md:flex-row gap-8 md:gap-12 flex-1 pb-32 md:pb-12">
        {/* Course Info Card */}
        <section className="flex-1 space-y-6 md:space-y-8 animate-in fade-in slide-in-from-bottom md:slide-in-from-left duration-700">
          <div className="space-y-3 md:space-y-4">
            <div className="inline-flex px-3 py-1 bg-blue-500/10 text-blue-400 border border-blue-500/20 rounded-full text-[10px] md:text-xs font-bold uppercase tracking-widest">
              Day {activeDay.id} of 7
            </div>
            <h2 className="text-3xl md:text-5xl font-black leading-tight text-white tracking-tight">
              {activeDay.title}
            </h2>
            <h3 className="text-lg md:text-xl text-slate-400 font-medium leading-relaxed">
              {activeDay.subtitle}
            </h3>
            <p className="text-slate-500 text-sm md:text-base max-w-md leading-relaxed">
              {activeDay.description}
            </p>
          </div>

          <div className="aspect-video w-full rounded-2xl overflow-hidden relative group shadow-2xl border border-slate-800/50">
            <img 
              src={activeDay.poster} 
              alt={activeDay.title} 
              className="w-full h-full object-cover transition-all duration-1000 group-hover:scale-105" 
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/40 to-transparent opacity-90" />
            <div className="absolute bottom-4 left-4 right-4 md:bottom-6 md:left-6 md:right-6">
              <p className="text-[10px] md:text-xs font-bold uppercase tracking-widest text-blue-500 mb-1">Session Target</p>
              <p className="text-xs md:text-sm text-slate-300 line-clamp-2 md:line-clamp-3 italic leading-relaxed">
                "{activeDay.content.slice(0, 160)}..."
              </p>
            </div>
          </div>

          <div className="flex gap-3 md:gap-4">
            <button 
              onClick={prevDay} 
              disabled={currentDayIndex === 0}
              className="flex-1 md:flex-none px-6 py-3 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 font-semibold hover:text-white hover:bg-slate-800 disabled:opacity-20 transition-all active:scale-95"
            >
              Back
            </button>
            <button 
              onClick={nextDay} 
              disabled={currentDayIndex === COURSE_DAYS.length - 1}
              className="flex-1 md:flex-none px-6 py-3 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 font-semibold hover:text-white hover:bg-slate-800 disabled:opacity-20 transition-all active:scale-95"
            >
              Next Day
            </button>
          </div>
        </section>

        {/* Voice Coaching Interface */}
        <section className={`w-full md:w-[380px] flex flex-col gap-4 md:gap-6 transition-all duration-500 ${sessionState.isActive ? 'fixed inset-0 z-50 p-4 md:relative md:inset-auto md:p-0 bg-slate-950 md:bg-transparent' : ''}`}>
          <div className={`bg-slate-900/40 backdrop-blur-xl border border-slate-800/60 rounded-[2.5rem] p-6 md:p-8 flex flex-col items-center justify-center text-center transition-all ${sessionState.isActive ? 'h-full md:h-auto md:min-h-[520px]' : 'min-h-[380px] md:min-h-[500px]'} relative overflow-hidden shadow-2xl`}>
            
            {/* Ambient Background Pulse */}
            <div className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[350px] h-[350px] bg-blue-600/10 rounded-full blur-[100px] transition-opacity duration-1000 pointer-events-none ${sessionState.isActive ? 'opacity-100' : 'opacity-0'}`} />

            {!sessionState.isActive && !sessionState.isConnecting ? (
              <div className="relative z-10 flex flex-col items-center gap-6 animate-in zoom-in fade-in duration-500">
                <button 
                  className="w-20 h-20 md:w-24 md:h-24 bg-blue-600 rounded-full flex items-center justify-center shadow-xl shadow-blue-600/30 group cursor-pointer hover:scale-110 active:scale-95 transition-all duration-300" 
                  onClick={startSession}
                  aria-label="Start Voice Coaching"
                >
                  <svg className="w-8 h-8 md:w-10 md:h-10 text-white fill-current" viewBox="0 0 24 24">
                    <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3z"/><path d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z"/>
                  </svg>
                </button>
                <div className="space-y-2">
                  <h4 className="text-xl font-bold text-white tracking-tight">Start Coaching Session</h4>
                  <p className="text-slate-400 text-sm max-w-[260px] leading-relaxed">
                    Voice-to-voice coaching on Day {activeDay.id} material.
                  </p>
                </div>
              </div>
            ) : sessionState.isConnecting ? (
              <div className="relative z-10 flex flex-col items-center gap-6">
                <div className="relative">
                  <div className="w-20 h-20 rounded-full border-4 border-slate-800" />
                  <div className="w-20 h-20 rounded-full border-4 border-t-blue-500 animate-spin absolute top-0 left-0" />
                </div>
                <p className="text-blue-400 font-bold tracking-widest uppercase text-xs animate-pulse">Connecting to Seth...</p>
              </div>
            ) : (
              <div className="relative z-10 flex flex-col items-center gap-8 md:gap-10 w-full h-full md:h-auto justify-between md:justify-center py-4 md:py-0">
                <div className="flex flex-col items-center gap-4">
                  <div className="flex items-center gap-2 h-20">
                    <div className="w-2.5 h-10 bg-blue-500 rounded-full audio-pulse" style={{ animationDelay: '0ms' }} />
                    <div className="w-2.5 h-20 bg-blue-400 rounded-full audio-pulse" style={{ animationDelay: '150ms' }} />
                    <div className="w-2.5 h-14 bg-blue-500 rounded-full audio-pulse" style={{ animationDelay: '300ms' }} />
                    <div className="w-2.5 h-8 bg-blue-600 rounded-full audio-pulse" style={{ animationDelay: '450ms' }} />
                    <div className="w-2.5 h-16 bg-blue-400 rounded-full audio-pulse" style={{ animationDelay: '600ms' }} />
                  </div>
                  <div className="px-3 py-1 bg-blue-500/20 rounded-lg">
                    <p className="text-[10px] font-black text-blue-400 uppercase tracking-[0.2em]">Live Session</p>
                  </div>
                </div>

                <div className="w-full flex-1 md:flex-none md:h-[180px] bg-slate-950/60 rounded-3xl p-5 border border-slate-800/50 text-left overflow-y-auto shadow-inner">
                  <p className="text-sm md:text-base text-slate-300 font-medium leading-relaxed italic">
                    {sessionState.transcription || "Say something to Seth..."}
                  </p>
                </div>

                <button 
                  onClick={stopSession}
                  className="w-full py-4 bg-red-500/10 hover:bg-red-500 text-red-500 hover:text-white border border-red-500/20 rounded-2xl text-sm font-black uppercase tracking-widest transition-all duration-300 active:scale-95 shadow-lg shadow-red-500/5"
                >
                  End Session
                </button>
              </div>
            )}

            {sessionState.error && (
              <div className="absolute bottom-4 left-4 right-4 p-3 bg-red-950/60 border border-red-500/30 rounded-xl text-[10px] md:text-xs text-red-400 flex items-center gap-2 animate-in slide-in-from-bottom-2">
                <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                {sessionState.error}
              </div>
            )}
          </div>

          <div className={`bg-slate-900/30 border border-slate-800/50 rounded-3xl p-5 md:p-6 transition-opacity ${sessionState.isActive ? 'hidden md:block' : 'block'}`}>
            <h5 className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-3">Mastery Tip</h5>
            <p className="text-xs md:text-sm text-slate-400 italic leading-relaxed">
              "Don't talk to an audience. Talk to ONE real human who is already trying and already frustrated."
            </p>
          </div>
        </section>
      </main>

      {/* Persistent CTA Bar (Mobile only, hidden when session is active) */}
      {!sessionState.isActive && (
        <footer className="w-full p-4 border-t border-slate-800/50 md:hidden fixed bottom-0 left-0 bg-slate-950/90 backdrop-blur-md z-30 flex gap-3">
          <button 
            onClick={startSession}
            disabled={sessionState.isConnecting}
            className="flex-1 py-4 bg-blue-600 disabled:bg-blue-800 rounded-2xl text-white font-black text-sm uppercase tracking-widest shadow-xl shadow-blue-600/20 active:scale-95 transition-all"
          >
            {sessionState.isConnecting ? 'Connecting...' : 'Start Coaching'}
          </button>
        </footer>
      )}
    </div>
  );
};

export default App;
