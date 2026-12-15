# Generate a MOTIVATIONAL background music loop (uplifting, clean, no distortion)
# Output: public/music.wav — seamless 16 s loop, 22050 Hz mono 16-bit, ~120 BPM
import numpy as np, wave

SR = 22050
BPM = 118
BEAT = 60.0 / BPM              # ~0.508 s
BAR = BEAT * 4
BARS = 8                       # 8 bars ≈ 16.3 s loop
TOTAL = int(SR * BAR * BARS) + SR  # +1s tail room for decays (trimmed at loop build)
out = np.zeros(TOTAL, dtype=np.float64)

def place(sig, t0, amp=1.0):
    i = int(t0 * SR)
    n = min(len(sig), TOTAL - i)
    if n > 0 and i >= 0:
        out[i:i + n] += sig[:n] * amp

# ---------- drum voices ----------
def kick():
    n = int(0.16 * SR)
    t = np.arange(n) / SR
    f = 120 * np.exp(-t * 22) + 48
    ph = 2 * np.pi * np.cumsum(f) / SR
    e = np.exp(-t * 16)
    return np.sin(ph) * e

def hat():
    n = int(0.05 * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(7)
    noise = rng.standard_normal(n)
    # crude highpass: differentiate
    noise = np.diff(noise, prepend=0.0)
    return noise * np.exp(-t * 90)

def clap():
    n = int(0.10 * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(21)
    noise = rng.standard_normal(n)
    e = np.exp(-t * 30)
    return noise * e

# ---------- tonal voices ----------
def pluck(freq, dur=0.28, amp=0.10):
    n = int(dur * SR)
    t = np.arange(n) / SR
    s = np.sin(2 * np.pi * freq * t) + 0.30 * np.sin(2 * np.pi * freq * 2 * t) + 0.12 * np.sin(2 * np.pi * freq * 3 * t)
    return s * np.exp(-t * 11) * amp

def bassnote(freq, dur=0.42, amp=0.20):
    n = int(dur * SR)
    t = np.arange(n) / SR
    s = np.sin(2 * np.pi * freq * t) + 0.35 * np.sin(2 * np.pi * freq * 2 * t)
    e = np.minimum(1, t * 60) * np.exp(-t * 4.5)
    return s * e * amp

def chord(freqs, dur=0.75, amp=0.085):
    n = int(dur * SR)
    t = np.arange(n) / SR
    s = np.zeros(n)
    for f in freqs:
        s += np.sin(2 * np.pi * f * t) + 0.25 * np.sin(2 * np.pi * f * 2 * t)
    e = np.minimum(1, t * 25) * np.exp(-t * 3.2)
    return s / len(freqs) * e * amp

def melody(freq, dur=0.55, amp=0.13):
    n = int(dur * SR)
    t = np.arange(n) / SR
    vib = 1 + 0.004 * np.sin(2 * np.pi * 5.5 * t)
    s = np.sin(2 * np.pi * freq * t * vib) + 0.28 * np.sin(2 * np.pi * freq * 2 * t)
    return s * np.exp(-t * 4.2) * amp

# uplifting progression C – G – Am – F (2 bars each pattern: 8 bars total)
CH = [
    {'bass': 65.41,  'triad': [261.63, 329.63, 392.00], 'arp': [523.25, 392.00, 659.25, 392.00], 'mel': [783.99, 659.25]},
    {'bass': 49.00,  'triad': [246.94, 293.66, 392.00], 'arp': [493.88, 392.00, 587.33, 392.00], 'mel': [783.99, 587.33]},
    {'bass': 55.00,  'triad': [220.00, 261.63, 329.63], 'arp': [440.00, 329.63, 523.25, 329.63], 'mel': [659.25, 523.25]},
    {'bass': 43.65,  'triad': [174.61, 220.00, 261.63], 'arp': [349.23, 261.63, 440.00, 261.63], 'mel': [523.25, 440.00]},
]

for bar in range(BARS):
    t0 = bar * BAR
    c = CH[bar % 4]
    # drums: kick on every beat, hats on 8ths, clap on beats 2 & 4
    for b in range(4):
        place(kick(), t0 + b * BEAT, 0.62)
        place(hat(), t0 + b * BEAT + BEAT / 2, 0.30)
        if b in (1, 3):
            place(clap(), t0 + b * BEAT, 0.32)
    # bass: root on 1 & 3 plus a push on the & of 3
    place(bassnote(c['bass']), t0, 1.0)
    place(bassnote(c['bass']), t0 + 2 * BEAT, 0.9)
    place(bassnote(c['bass'] * 1.5, 0.22), t0 + 2.5 * BEAT, 0.55)
    # chord stab on beat 1
    place(chord(c['triad']), t0, 1.0)
    # bright 16th-ish arpeggio energy
    for i in range(8):
        place(pluck(c['arp'][i % 4], 0.26, 0.085), t0 + i * BEAT / 2, 1.0)
    # melody hook on bars 2,4,6,8 (every even bar)
    if bar % 2 == 1:
        place(melody(c['mel'][0]), t0 + 0.5 * BEAT, 1.0)
        place(melody(c['mel'][1]), t0 + 2.0 * BEAT, 1.0)

# ---------- gentle master chain: soft lowpass + soft clip + normalize ----------
def lowpass(x, cutoff=6500.0):
    a = np.exp(-2 * np.pi * cutoff / SR)
    y = np.empty_like(x)
    acc = 0.0
    for i in range(len(x)):
        acc = (1 - a) * x[i] + a * acc
        y[i] = acc
    return y

print('filter...')
out = lowpass(out)
out = np.tanh(out * 1.15) * 0.72          # soft saturation — punch without harshness

# wrap tail beyond the 16s loop point back to the start (keeps decays, loop stays seamless)
loop_n = int(SR * BAR * BARS)
tail = out[loop_n:].copy()
out = out[:loop_n]
out[:len(tail)] += tail

peak = np.max(np.abs(out)) or 1.0
out = out / peak * 0.62
f = int(0.015 * SR)
out[:f] *= np.linspace(0, 1, f)
out[-f:] *= np.linspace(1, 0, f)

data = (np.clip(out, -1, 1) * 32767).astype(np.int16)
with wave.open('public/music.wav', 'wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes(data.tobytes())
print('DONE public/music.wav', loop_n / SR, 'seconds')
