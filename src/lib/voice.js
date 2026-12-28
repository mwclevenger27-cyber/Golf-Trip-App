// Talking to the caddie out loud: speech output that works on iPhone, and
// a hands-free listen -> answer -> listen loop. Everything here is free and
// uses only what the phone's browser already has.

const synth = () => (typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null);

const PREF = 'caddie-voice';
export const savedVoice = () => { try { return localStorage.getItem(PREF) || ''; } catch { return ''; } };
export const saveVoice = (uri) => { try { localStorage.setItem(PREF, uri); } catch { /* ignore */ } };

const NOVELTY = /novelty|bad news|bahh|bells|boing|bubbles|cellos|deranged|good news|hysterical|jester|organ|trinoids|whisper|zarvox|wobble|albert|fred|junior|ralph|superstar|eddy|flo |grandma|grandpa|reed|rocko|sandy|shelley/i;

// English voices on this phone, best first: calm British male, then other British,
// then American. Enhanced/Premium downloads rank above the basic ones.
export function rankVoices(voices) {
  const score = (v) => {
    let s = 0;
    if (/^en[-_]GB/i.test(v.lang)) s += 10;
    else if (/^en[-_]US/i.test(v.lang)) s += 4;
    if (/daniel|arthur|oliver|google uk english male/i.test(v.name)) s += 6;
    if (/premium|enhanced|siri/i.test(v.name)) s += 5;
    if (/samantha|ava|allison|aaron|evan|google us english/i.test(v.name)) s += 2;
    if (NOVELTY.test(v.name)) s -= 30;
    if (v.localService) s += 1;
    return s;
  };
  return (voices || []).filter((v) => /^en/i.test(v.lang) && !NOVELTY.test(v.name)).sort((a, b) => score(b) - score(a));
}

export function pickVoice(voices) {
  const mine = savedVoice();
  return (mine && (voices || []).find((v) => v.voiceURI === mine)) || rankVoices(voices)[0] || null;
}

export const englishVoices = () => rankVoices(synth()?.getVoices?.() || []);

// iPhone only plays web speech if (a) the first speak() happens inside a tap
// and (b) the audio session is "playback" rather than the ringer-muted default.
export function unlockAudio() {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older browsers */ }
  const s = synth();
  if (!s) return;
  try {
    s.cancel();
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    s.speak(u);
    s.getVoices();
  } catch { /* ignore */ }
}

// After listening, the mic holds the audio session; hand it back for speaking.
function playbackMode(on) {
  try { if (navigator.audioSession) navigator.audioSession.type = on ? 'playback' : 'play-and-record'; } catch { /* ignore */ }
}

let current = null;
export function stopSpeaking() {
  current = null;
  synth()?.cancel();
}

// Speak `text`, then call onDone once (also if the phone never says it finished).
export function speak(text, onDone) {
  const s = synth();
  const token = {};
  current = token;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(guard);
    clearInterval(keep);
    if (current === token) current = null;
    playbackMode(false);
    onDone?.();
  };
  const guard = setTimeout(finish, Math.max(4000, text.length * 85 + 3000));
  let keep = null;
  if (!s || !text) { setTimeout(finish, 0); return; }
  playbackMode(true);
  s.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const v = pickVoice(s.getVoices());
  if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-US';
  u.rate = 0.96;
  u.volume = 1;
  u.onend = finish;
  u.onerror = finish;
  // Chrome silently stops long speech after ~15 seconds unless nudged.
  keep = setInterval(() => { if (s.speaking && !s.paused) { s.pause(); s.resume(); } }, 10000);
  // Small delay after cancel() avoids a dropped first utterance on iOS.
  setTimeout(() => { if (current === token) s.speak(u); }, 60);
}

// What the caddie says out loud: the headline and the first lines. The full
// answer stays on screen.
export function talkText(r, maxLines = 3) {
  const lines = r.lines.slice(0, maxLines);
  const tail = r.lines.length > maxLines ? ' The rest is on your screen.' : '';
  return [r.title, ...lines].join('. ').replace(/\.\s*\./g, '.').replace(/\s+/g, ' ') + tail;
}

export const speechRecognition = () =>
  (typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)) || null;

export const isHomeScreenApp = () =>
  typeof window !== 'undefined' && (window.navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches);
