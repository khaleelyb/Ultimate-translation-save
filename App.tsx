import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { SUPPORTED_LANGUAGES } from './constants';
import { Language } from './types';
import LanguageSelector from './components/LanguageSelector';
import TextArea from './components/TextArea';
import IconButton from './components/IconButton';
import { translateAndTransliterateText, generateSpeech } from './services/geminiService';

// For TypeScript support for the Web Speech API
declare global {
  interface Window {
    SpeechRecognition: any;
    webkitSpeechRecognition: any;
  }
  interface SpeechRecognitionEvent extends Event {
    results: SpeechRecognitionResultList;
    resultIndex: number;
  }
  interface SpeechRecognitionErrorEvent extends Event {
    error: string;
  }
}


// --- Audio Utility Functions ---

// Helper function to write a string to a DataView
const writeString = (view: DataView, offset: number, str: string) => {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
};

// Creates a WAV header for PCM audio data
const createWavHeader = (dataLength: number, sampleRate: number = 24000): ArrayBuffer => {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const buffer = new ArrayBuffer(44);
  const view = new DataView(buffer);

  // RIFF identifier
  writeString(view, 0, 'RIFF');
  // RIFF chunk size
  view.setUint32(4, 36 + dataLength, true);
  // WAVE identifier
  writeString(view, 8, 'WAVE');
  // FMT identifier
  writeString(view, 12, 'fmt ');
  // FMT chunk size
  view.setUint32(16, 16, true);
  // Audio format (1 is PCM)
  view.setUint16(20, 1, true);
  // Number of channels
  view.setUint16(22, numChannels, true);
  // Sample rate
  view.setUint32(24, sampleRate, true);
  // Byte rate
  view.setUint32(28, byteRate, true);
  // Block align
  view.setUint16(32, blockAlign, true);
  // Bits per sample
  view.setUint16(34, bitsPerSample, true);
  // DATA identifier
  writeString(view, 36, 'data');
  // DATA chunk size
  view.setUint32(40, dataLength, true);

  return buffer;
};

// Decodes a base64 string into a Uint8Array
const base64ToUint8Array = (base64: string): Uint8Array => {
  const binaryString = window.atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
};

// Encodes a Uint8Array into a base64 string
const uint8ArrayToBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
};

/**
 * Downsamples 16-bit PCM audio data using nearest-neighbor interpolation.
 * @param pcmData The raw PCM audio data.
 * @param originalRate The original sample rate (e.g., 24000).
 * @param targetRate The target sample rate (e.g., 12000).
 * @returns A new Uint8Array containing the downsampled PCM data.
 */
const downsamplePcm = (pcmData: Uint8Array, originalRate: number, targetRate: number): Uint8Array => {
    if (targetRate >= originalRate || originalRate <= 0 || targetRate <= 0) {
      return pcmData;
    }
  
    // Data is 16-bit PCM, so each sample is 2 bytes (Int16)
    const input = new Int16Array(pcmData.buffer);
    
    const ratio = originalRate / targetRate;
    const outputLength = Math.floor(input.length / ratio);
    const output = new Int16Array(outputLength);
  
    for (let i = 0; i < outputLength; i++) {
      // A simple approach: pick the nearest sample
      const nearestInputIndex = Math.round(i * ratio);
      output[i] = input[nearestInputIndex];
    }
  
    return new Uint8Array(output.buffer);
};

/**
 * Converts raw PCM audio data (base64) to a WAV file (base64).
 * The Gemini TTS API provides 16-bit PCM mono audio at a 24000Hz sample rate.
 * @param pcmBase64 The base64 encoded string of raw PCM audio data.
 * @returns A base64 encoded string representing a complete WAV file.
 */
const convertPcmToWav = (pcmBase64: string): string => {
  const pcmData = base64ToUint8Array(pcmBase64);
  const header = new Uint8Array(createWavHeader(pcmData.length));
  const wavData = new Uint8Array(header.length + pcmData.length);
  
  wavData.set(header, 0);
  wavData.set(pcmData, header.length);
  
  return uint8ArrayToBase64(wavData);
};


const App: React.FC = () => {
  const [sourceLang, setSourceLang] = useState<string>('en');
  const [targetLang, setTargetLang] = useState<string>('es');
  const [inputText, setInputText] = useState<string>('');
  const [translatedText, setTranslatedText] = useState<string>('');
  const [transliteration, setTransliteration] = useState<string>('');
  const [audioData, setAudioData] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [audioQuality, setAudioQuality] = useState<'high' | 'low'>('high');
  
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recognitionSupported, setRecognitionSupported] = useState<boolean>(true);
  const recognitionRef = useRef<any>(null);

  const wavAudioData = useMemo(() => {
    if (!audioData) return null;
    try {
      return convertPcmToWav(audioData);
    } catch (e) {
      console.error("Failed to convert PCM to WAV:", e);
      setError("Failed to process audio data.");
      return null;
    }
  }, [audioData]);

  const getLangName = useCallback((code: string): string => {
    return SUPPORTED_LANGUAGES.find(lang => lang.code === code)?.name || 'Unknown';
  }, []);

  useEffect(() => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SpeechRecognition) {
      recognitionRef.current = new SpeechRecognition();
    } else {
      setRecognitionSupported(false);
      console.warn("Speech recognition not supported in this browser.");
    }
  }, []);

  useEffect(() => {
    const recognition = recognitionRef.current;
    if (!recognition) return;

    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = sourceLang;

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      const transcript = Array.from(event.results)
        .map(result => result[0].transcript)
        .join('');
      setInputText(transcript);
    };

    recognition.onend = () => {
      setIsRecording(false);
    };

    recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      console.error("Speech recognition error", event.error);
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setError('Microphone access was denied. Please allow microphone access in your browser settings.');
      } else {
        setError(`Speech recognition error: ${event.error}`);
      }
      setIsRecording(false);
    };
  }, [sourceLang, setInputText, setError]);

  const handleTranslate = async () => {
    if (!inputText.trim()) return;

    setIsLoading(true);
    setError(null);
    setTranslatedText('');
    setTransliteration('');
    setAudioData(null);

    try {
      const sourceLangName = getLangName(sourceLang);
      const targetLangName = getLangName(targetLang);

      const translationResult = await translateAndTransliterateText(
        inputText,
        sourceLangName,
        targetLangName
      );

      setTranslatedText(translationResult.translation);
      setTransliteration(translationResult.transliteration);

      if (translationResult.translation) {
        const speechData = await generateSpeech(translationResult.translation);
        setAudioData(speechData);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An unknown error occurred.');
    } finally {
      setIsLoading(false);
    }
  };
  
  const handleToggleRecording = () => {
    if (!recognitionRef.current) return;
    
    if (isRecording) {
      recognitionRef.current.stop();
    } else {
      setInputText(''); 
      setError(null);
      try {
        recognitionRef.current.start();
        setIsRecording(true);
      } catch (e) {
        console.error("Could not start speech recognition:", e);
        setError("Could not start speech recognition.");
        setIsRecording(false);
      }
    }
  };

  const handleSwapLanguages = () => {
    setSourceLang(targetLang);
    setTargetLang(sourceLang);
  };

  const handlePlayAudio = () => {
    if (wavAudioData) {
      const audio = new Audio(`data:audio/wav;base64,${wavAudioData}`);
      audio.play().catch(e => {
        console.error("Error playing audio:", e)
        setError("Could not play audio.");
      });
    }
  };

  const handleDownloadAudio = () => {
    if (!audioData || !translatedText) return;

    let wavBase64: string;
    const targetSampleRate = audioQuality === 'low' ? 12000 : 24000;

    if (audioQuality === 'low') {
        const pcmData = base64ToUint8Array(audioData);
        const lowQualityPcm = downsamplePcm(pcmData, 24000, targetSampleRate);
        const header = new Uint8Array(createWavHeader(lowQualityPcm.length, targetSampleRate));
        const wavData = new Uint8Array(header.length + lowQualityPcm.length);
        
        wavData.set(header, 0);
        wavData.set(lowQualityPcm, header.length);

        wavBase64 = uint8ArrayToBase64(wavData);
    } else {
        // High quality uses the pre-computed memoized value
        if (!wavAudioData) return;
        wavBase64 = wavAudioData;
    }

    const link = document.createElement('a');
    link.href = `data:audio/wav;base64,${wavBase64}`;
    
    const sanitizedFileName = translatedText
      .trim()
      .split(' ')
      .slice(0, 5) // Use first 5 words
      .join('_')
      .replace(/[^\p{L}\p{N}_-]/gu, '') || 'translation';

    link.download = `${sanitizedFileName}_${audioQuality}.wav`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };
  
  const SwapIcon = () => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
      <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 21 3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5" />
    </svg>
  );

  const PlayIcon = () => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
        <path strokeLinecap="round" strokeLinejoin="round" d="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.347c.75.413.75 1.559 0 1.972l-11.54 6.347c-.75.413-1.667-.13-1.667-.986V5.653Z" />
    </svg>
  );

  const DownloadIcon = () => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3" />
    </svg>
  );

  const MicIcon = () => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a3.375 3.375 0 0 0 3.375-3.375V9.375a3.375 3.375 0 0 0-6.75 0v6a3.375 3.375 0 0 0 3.375 3.375Z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 10.5v3.375c0 4.318-3.43 7.875-7.875 7.875S3.75 18.193 3.75 13.875v-3.375" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75v2.25" />
    </svg>
  );

  const StopIcon = () => (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6">
      <path fillRule="evenodd" d="M4.5 7.5a3 3 0 0 1 3-3h9a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3v-9Z" clipRule="evenodd" />
    </svg>
  );


  return (
    <div className="min-h-screen flex flex-col items-center p-4 sm:p-6 lg:p-8">
      <header className="text-center mb-8">
        <h1 className="text-4xl sm:text-5xl font-bold text-slate-800">Gemini Translate</h1>
        <p className="text-slate-600 mt-2">Translate, transliterate, and listen.</p>
      </header>
      
      {error && (
        <div className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded-md relative max-w-4xl w-full mb-4" role="alert">
          <strong className="font-bold">Error: </strong>
          <span className="block sm:inline">{error}</span>
        </div>
      )}

      <main className="w-full max-w-5xl flex flex-col lg:flex-row gap-4">
        {/* Input Panel */}
        <div className="flex-1 flex flex-col gap-4 bg-white/50 backdrop-blur-sm shadow-lg border border-slate-200 p-6 rounded-xl">
          <LanguageSelector id="source-lang" languages={SUPPORTED_LANGUAGES} selectedLanguage={sourceLang} onLanguageChange={setSourceLang} />
          <div className="flex-grow h-64 sm:h-72">
            <TextArea 
              id="input-text" 
              value={inputText} 
              onChange={setInputText} 
              placeholder={recognitionSupported ? "Enter text or use microphone..." : "Enter text..."}
            >
              {recognitionSupported && (
                <IconButton
                  onClick={handleToggleRecording}
                  ariaLabel={isRecording ? 'Stop recording' : 'Start recording'}
                  className={isRecording ? 'bg-red-500 hover:bg-red-600 text-white animate-pulse' : 'bg-slate-100 hover:bg-slate-200 text-slate-600'}
                  disabled={isLoading}
                >
                  {isRecording ? <StopIcon /> : <MicIcon />}
                </IconButton>
              )}
            </TextArea>
          </div>
        </div>

        {/* Swap Button */}
        <div className="flex justify-center items-center">
          <IconButton onClick={handleSwapLanguages} ariaLabel="Swap languages" className="bg-white hover:bg-slate-200 text-slate-600 shadow-md">
            <SwapIcon />
          </IconButton>
        </div>

        {/* Output Panel */}
        <div className="flex-1 flex flex-col gap-4 bg-white/50 backdrop-blur-sm shadow-lg border border-slate-200 p-6 rounded-xl">
          <LanguageSelector id="target-lang" languages={SUPPORTED_LANGUAGES} selectedLanguage={targetLang} onLanguageChange={setTargetLang} />
          <div className="flex-grow h-64 sm:h-72">
            <TextArea id="output-text" value={translatedText} placeholder="Translation..." readOnly isLoading={isLoading} />
          </div>
          {transliteration && (
            <div className="p-3 bg-slate-100 rounded-md">
              <p className="text-sm text-slate-500">Transliteration</p>
              <p className="text-lg text-slate-800 font-mono">{transliteration}</p>
            </div>
          )}
          <div className="flex items-center gap-2">
            <IconButton onClick={handlePlayAudio} disabled={!wavAudioData || isLoading} ariaLabel="Play audio" className="bg-indigo-500 hover:bg-indigo-600 text-white disabled:bg-indigo-300">
                <PlayIcon/>
            </IconButton>
            <IconButton onClick={handleDownloadAudio} disabled={!wavAudioData || isLoading} ariaLabel="Download audio" className="bg-slate-500 hover:bg-slate-600 text-white disabled:bg-slate-300">
                <DownloadIcon />
            </IconButton>
            <div className="relative">
                <select
                    id="quality-selector"
                    value={audioQuality}
                    onChange={(e) => setAudioQuality(e.target.value as 'high' | 'low')}
                    disabled={!wavAudioData || isLoading}
                    className="appearance-none bg-slate-200 border border-slate-300 text-slate-800 text-sm rounded-md focus:ring-indigo-500 focus:border-indigo-500 block p-2 pl-3 pr-8 transition duration-200 disabled:opacity-50"
                    aria-label="Select audio quality for download"
                    >
                    <option value="high">High Quality</option>
                    <option value="low">Low Quality</option>
                </select>
                <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-slate-700">
                    <svg className="fill-current h-4 w-4" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="M9.293 12.95l.707.707L15.657 8l-1.414-1.414L10 10.828 5.757 6.586 4.343 8z"/></svg>
                </div>
            </div>
          </div>
        </div>
      </main>

      <div className="w-full max-w-5xl mt-6">
          <button
              onClick={handleTranslate}
              disabled={isLoading || !inputText.trim()}
              className="w-full bg-indigo-600 text-white font-bold py-3 px-6 rounded-lg shadow-lg hover:bg-indigo-700 transition-transform transform hover:scale-105 duration-300 focus:outline-none focus:ring-4 focus:ring-indigo-300 disabled:bg-indigo-400 disabled:cursor-not-allowed disabled:transform-none"
          >
              {isLoading ? 'Translating...' : 'Translate'}
          </button>
      </div>

    </div>
  );
};

export default App;