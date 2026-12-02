// Zero-Typing Browser Web Speech API wrapper (Chrome / Edge / Android)

export function isSpeechSupported() {
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

/**
 * Starts live voice-to-text transcription and returns a controller with .stop().
 */
export function startVoiceDictation({ onInterim, onFinal, onError, onEnd }) {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    onError?.('Voice-to-text is not supported in this browser. Please use Chrome or Edge.');
    return null;
  }

  const recognition = new SpeechRecognition();
  recognition.lang = 'en-US';
  recognition.interimResults = true;
  recognition.continuous = true;

  let finalTranscript = '';

  recognition.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const transcript = event.results[i][0].transcript;
      if (event.results[i].isFinal) {
        finalTranscript += transcript + ' ';
        onFinal?.(finalTranscript.trim());
      } else {
        interim += transcript;
      }
    }
    if (interim) {
      onInterim?.((finalTranscript + interim).trim());
    }
  };

  recognition.onerror = (event) => {
    onError?.(event.error || 'Microphone error');
  };

  recognition.onend = () => {
    onEnd?.(finalTranscript.trim());
  };

  recognition.start();
  return {
    stop: () => recognition.stop(),
  };
}
