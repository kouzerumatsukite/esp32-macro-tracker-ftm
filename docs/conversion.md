# What is converted, and how

In the tracker, **Open → Import file** takes modules as well as project files. A module with several songs asks which one. Nothing is uploaded: the importer runs in the browser, and is only loaded when it is needed.

## What is converted

- Chips: 2A03, VRC6 and MMC5, NTSC or PAL, also with a custom engine speed. Every channel with notes becomes a voice, in the module's order and with its name in the Mixer. The DPCM channel is a voice too, when its keys have samples: each sample is decoded and followed tick by tick. A sample with a clear pitch, such as a kick, a tom or a bass, becomes a pulse whose first harmonic is as strong as the sample, up to the loudest a voice can be; hiss becomes noise. A sample starts from the level where the one before it stopped. Its notes stay where they were written, because they are keys and not pitches. Speech and chords will not be understood.
- Instruments: volume, arpeggio (absolute, fixed, relative, scheme), pitch, hi-pitch and duty sequences with loop and release points, and 64-step VRC6 saw volumes. An instrument may play on another chip than the one it was made for; its duties are translated the way FamiTracker does it. Modules may still have instruments for VRC7, FDS, N163 or S5B when that chip is switched off: those of N163 and S5B play their sequences, the others a plain tone.
- Effects: 0xy, 1xx, 2xx, 3xx, 4xy, 7xy, Axy, Bxx, Cxx, Dxx, Fxx, Gxx, Mxy, Pxx, Qxy, Rxy, Sxx, Vxx, and of 0CC and Dn Kxx, Lxx, Nxy, Txy, echo notes and `&&`. Exx is ignored, and so are Xxx and Yxx on the DPCM channel; the import says so.
- The 2A03 sweeps Hxx and Ixx: the chip bends the pitch 120 times a second, twice in each of FamiTracker's ticks, and on short notes that is a way to get two pitches out of one channel. A song that uses them runs at twice the engine clock. Voices without a sweep keep each step of their macros for two ticks (rate 1/2).
- Zxx on the DPCM channel as the volume control of triangle and noise that it is often used as: 7F makes them 7 dB quieter. After a sample the usual loudness counts again.
- Frames become patterns in the order in which they play; Bxx sets where the song loops. Frames that never play are kept as patterns outside the order.
- Tempo 0, which 0CC and Dn use for no tempo at all: a row is as many ticks as the speed says, and Fxx is always a speed.
- Speed and tempo: a speed for whole frames becomes the groove or slot grooves. Changes inside a frame, and tempos the tracker does not have, become row lengths.

VRC7, FDS, N163 and S5B modules, and files of FamiTracker versions with other block layouts, are refused with a message.

## How

The module is played tick by tick the way the FamiTracker driver works. Every event starts a macro with what the channel does from there on, so notes, rows and the volume column stay where they were written. A macro is therefore not the same as an instrument: one instrument with different slides, vibrato phases or detunes becomes several macros.

Events that sound alike for as long as they are heard, within 2 cents, share one. If a song needs more than 256, the macros that will be missed least are merged until they fit, weighted by how long and how loud they are heard, and the shared macro takes the middle of their pitches. The import says so when that leaves it more than 3 cents off on average.

Effects and sequences work on the same period, effects first, and a few results surprise:

- 3xx on a row without a note aims at the note that sounds, so it pulls a bent pitch back.
- 000 stops an arpeggio where it is, maybe on the third note of the chord.
- After a note cut there is nothing to slide from: 3xx starts right at the new note.
- An arpeggio sequence sets the pitch on every tick and overrules slides until it ends; a pitch sequence adds to them.
- The volume of Mxy lasts until the next note.

- Pitch is that of the chip's period, written in the pitch and fine columns. Notes keep their sound: FamiTracker's A-3 is 440 Hz, which this tracker calls A-4. The triangle sounds an octave lower than it is written there. Notes above D#6 are written an octave lower with a macro that sounds higher.
- PWM has no triangle or saw wave. The triangle becomes a square, the saw a pulse whose harmonics come closest, both at about the same loudness.
- Every voice is as loud as in FamiTracker's mixer, within about 1 dB: VRC6 and MMC5 a little louder than the 2A03 pulses, and the noise pushed down by the triangle and the samples, which share its output.
- Noise above 32 kHz is played at 32 kHz and quieter. The short, metallic noise mode is played as ordinary noise.
- After a loop, FamiTracker keeps effects from the end of the song (such as Pxx) that the first pass did not have. Here every pass sounds like the first.

Tests: `tests/driver.mjs` plays random songs and compares every tick with what Dn-FamiTracker's own code wrote to the chips. `tests/import.mjs` builds modules byte by byte, converts them and plays the projects in the tracker.
