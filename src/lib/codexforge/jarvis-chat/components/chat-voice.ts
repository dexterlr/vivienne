export type ChatVoiceState = {
  mode: "idle" | "starting" | "listening" | "finishing" | "reading";
  readingId: string | null;
  message: string;
  download?: string;
  installing?: boolean;
};
export const quietVoice: ChatVoiceState = { mode: "idle", readingId: null, message: "" };

export function bindChatVoiceLifecycle(reset: () => void) {
  const onHidden = () => { if (document.hidden) reset(); };
  window.addEventListener("pagehide", reset);
  document.addEventListener("visibilitychange", onHidden);
  return () => {
    window.removeEventListener("pagehide", reset);
    document.removeEventListener("visibilitychange", onHidden);
    reset();
  };
}

type Recognition = {
  processLocally?: boolean;
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onresult: ((event: { resultIndex: number; results: SpeechRecognitionResultList }) => void) | null;
};
type LocalOptions = { langs: string[]; processLocally: true };
type RecognitionClass = {
  new (): Recognition;
  available?: (options: LocalOptions) => Promise<string>;
  install?: (options: LocalOptions) => Promise<boolean>;
};
type VoiceHost = Window & typeof globalThis & {
  SpeechRecognition?: RecognitionClass;
  webkitSpeechRecognition?: RecognitionClass;
};

export function appendVoiceText(draft: string, phrase: string, limit: number): string | null {
  const words = phrase.trim();
  if (!words) return draft;
  const space = draft && !/\s$/u.test(draft) && !/^[.,!?;:]/u.test(words) ? " " : "";
  const next = draft + space + words;
  return next.length <= limit ? next : null;
}

const recognitionErrors: Record<string, string> = {
  "not-allowed": "Microphone permission was denied. Allow it in your browser settings or type your message.",
  "service-not-allowed": "This browser blocks on-device dictation. You can type your message.",
  "audio-capture": "The microphone is unavailable. Check your input device or type your message.",
  "language-not-supported": "On-device dictation is unavailable for your browser language. You can type your message.",
  "no-speech": "No speech was detected. Try dictation again or type your message.",
};

export function createChatVoice(getHost: () => VoiceHost, notify: (state: ChatVoiceState) => void) {
  let release: ((interrupt: boolean) => void) | null = null;
  let finishListening: (() => void) | null = null;
  let download: (() => Promise<boolean>) | null = null;
  const idle = (message = "", readingId: string | null = null) => notify(message ? { ...quietVoice, message, readingId } : quietVoice);
  function close(interrupt: boolean) {
    const previous = release;
    release = null;
    download = null;
    finishListening = null;
    previous?.(interrupt);
  }
  function reset() {
    close(true);
    idle();
  }
  async function install() {
    const start = download;
    if (!start) return;
    close(true);
    const cancel = () => { /* Browser owns the language download. */ };
    release = cancel;
    notify({ ...quietVoice, installing:true, message:"Downloading the speech pack. Your microphone is off." });
    let installed = false;
    try { installed = await start(); } catch { /* Keep manual entry available. */ }
    if (release !== cancel) return;
    close(false);
    idle(installed ? "Speech pack installed. Choose Dictate to start." : "Speech pack unavailable. Check browser settings or type your message.");
  }
  async function dictate(append: (phrase: string) => boolean) {
    close(true);
    try {
      const host = getHost();
      const Recognizer = host.SpeechRecognition ?? host.webkitSpeechRecognition;
      const unavailable = "On-device dictation is unavailable here. You can type your message.";
      if (!host.isSecureContext || !Recognizer) return idle(unavailable);
      const mic = new Recognizer();
      // Assigning an unknown property to a legacy recognizer would leave its remote default active.
      if (!("processLocally" in mic)) return idle(unavailable);
      mic.processLocally = true;
      if (mic.processLocally !== true) return idle(unavailable);
      mic.lang = host.navigator.language;
      if (Recognizer.available) {
        const checking = () => { /* Ignore a late availability result. */ };
        release = checking;
        notify({mode:"starting",readingId:null,message:"Checking on-device dictation…"});
        const options: LocalOptions = { langs:[mic.lang],processLocally:true };
        const state = await Recognizer.available(options).catch(()=>"unavailable");
        if (release !== checking) return;
        close(false);
        if (state === "downloadable" && Recognizer.install) {
          download = () => Recognizer.install!(options);
          notify({ ...quietVoice, download:mic.lang,
            message:"Your browser needs a speech pack for on-device dictation. Download it here or keep typing." });
          return;
        }
        if (state === "downloading") return idle("Speech pack downloading. Try Dictate again when ready.");
        if (state !== "available") return idle("On-device dictation is unavailable for this language. Try Chrome on this PC or type your message.");
      }
      mic.continuous = true;
      mic.interimResults = false;
      let nextFinal = 0;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const detach = (interrupt: boolean) => {
        clearTimeout(timeout);
        mic.onresult = mic.onstart = mic.onend = mic.onerror = null;
        if (interrupt) {
          try { mic.abort(); } catch { try { mic.stop(); } catch { /* Already closed by the browser. */ } }
        }
      };
      release = detach;
      mic.onstart = () => {
        if (release !== detach) return;
        notify({ mode: "listening", readingId: null, message: "Listening on this device. Your words go into the draft." });
        finishListening = () => {
          finishListening = null;
          notify({ mode: "finishing", readingId: null, message: "Finishing dictation…" });
          timeout = setTimeout(() => { if (release === detach) reset(); }, 2000);
          mic.stop();
        };
      };
      mic.onresult = event => {
        if (release !== detach) return;
        for (let i = Math.max(nextFinal, event.resultIndex); i < event.results.length; i++) {
          const result = event.results[i];
          if (!result.isFinal) break;
          nextFinal = i + 1;
          if (!append(result[0].transcript)) {
            close(true);
            idle("That phrase exceeds the draft limit. Shorten your draft, then dictate again.");
            break;
          }
        }
      };
      mic.onerror = event => {
        if (release !== detach) return;
        close(true);
        idle(Object.hasOwn(recognitionErrors, event.error) ? recognitionErrors[event.error] : "Dictation stopped. Try again or type your message.");
      };
      mic.onend = () => {
        if (release !== detach) return;
        close(false);
        idle("Dictation stopped. Review your draft before sending.");
      };
      notify({ mode: "starting", readingId: null, message: "Waiting for the microphone. Allow access to dictate on this device." });
      mic.start();
    } catch {
      close(true);
      idle("On-device dictation could not start. Check microphone permission or type your message.");
    }
  }

  function read(messageId: string, text: string) {
    close(true);
    try {
      const host = getHost();
      const synth = host.speechSynthesis;
      const voices = synth?.getVoices().filter(v => v.localService === true) ?? [];
      const locale = host.navigator.language.toLowerCase();
      const voice = voices.find(v => v.lang.toLowerCase() === locale)
        ?? voices.find(v => v.lang.toLowerCase().split("-")[0] === locale.split("-")[0])
        ?? voices.find(v => v.default) ?? voices[0];
      const unavailable = "No on-device voice is available. Check your device’s speech settings and try again.";
      if (!voice || !host.SpeechSynthesisUtterance) return idle(unavailable, messageId);
      // Short chunks avoid platform utterance length limits and allow immediate interruption.
      const chunks = text.trim().match(/[\s\S]{1,240}(?:\s+|$)|[\s\S]{1,240}/gu) ?? [];
      if (!chunks.length) return idle();
      let index = 0;
      let current: SpeechSynthesisUtterance | null = null;
      const detach = (interrupt: boolean) => {
        if (current) current.onend = current.onerror = null;
        if (interrupt && current) {
          try { synth.cancel(); } catch { /* The browser may have discarded the speech session. */ }
        }
        current = null;
      };
      release = detach;
      const speakNext = () => {
        if (release !== detach) return;
        if (index === chunks.length) { close(false); idle("Finished reading."); return; }
        try {
          const localVoice = synth.getVoices().find(v => v.localService === true && v.voiceURI === voice.voiceURI && v.name === voice.name);
          if (!localVoice) { close(false); idle(unavailable, messageId); return; }
          const utterance = new host.SpeechSynthesisUtterance(chunks[index++]);
          utterance.voice = localVoice;
          if (!utterance.voice?.localService) { close(false); idle(unavailable, messageId); return; }
          utterance.lang = localVoice.lang;
          current = utterance;
          utterance.onend = () => { if (current === utterance) speakNext(); };
          utterance.onerror = () => { if (current === utterance) { close(false); idle("The on-device voice stopped. Try reading again.", messageId); } };
          synth.speak(utterance);
        } catch {
          close(true);
          idle("The on-device voice could not read this reply.", messageId);
        }
      };
      notify({ mode: "reading", readingId: messageId, message: "Reading this reply aloud on your device." });
      speakNext();
    } catch {
      close(true);
      idle("Read aloud is unavailable on this device.", messageId);
    }
  }
  function stop() {
    if (finishListening) {
      try { finishListening(); return; } catch { /* Cancel if graceful stop is unavailable. */ }
    }
    close(true);
    idle("Voice stopped.");
  }
  return { dictate, install, read, stop, reset };
}
