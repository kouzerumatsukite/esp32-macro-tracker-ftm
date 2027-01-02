# What is converted, and how

In the tracker, **Open → Import file** takes modules as well as project files. A module with several songs asks which one. Nothing is uploaded: the importer runs in the browser, and is only loaded when it is needed.

## What is converted

- Chips: 2A03, VRC6, VRC7, MMC5, N163 and 5B, NTSC or PAL, also with a custom engine speed. Every channel with notes becomes a voice, in the module's order and with its name in the Mixer. The DPCM channel is a voice too, when its keys have samples: each sample is decoded and followed tick by tick. A sample with a clear pitch, such as a kick, a tom or a bass, becomes a pulse whose first harmonic is as strong as the sample, up to the loudest a voice can be; hiss becomes noise. A sample starts from the level where the one before it stopped. Its notes stay where they were written, because they are keys and not pitches. Speech and chords will not be understood, except with the expert choice below.
- N163 wavetables and VRC7 FM voices become pulses. The importer works out the wave that sounds in each tick and takes the pulse whose partials come closest: a sine becomes 50 %, a bright wave a narrow pulse, and a wave that changes becomes a changing duty. An FM voice has both envelopes, feedback, key scaling and all 15 patches of the chip, and it rings on after `---` like the real one. Its slow vibrato is left out.
- 5B: squares, noise, both at once, and the envelope: a slow one is a fade, a fast one that repeats is a sound of its own.
- Instruments: volume, arpeggio (absolute, fixed, relative, scheme), pitch, hi-pitch and duty sequences with loop and release points, and 64-step VRC6 saw volumes. An instrument may play on another chip than the one it was made for; its duties are translated the way FamiTracker does it. Modules may still have instruments for VRC7, FDS, N163 or S5B when that chip is switched off: those of N163 and 5B play their sequences, the others a plain tone.
- Effects: 0xy, 1xx, 2xx, 3xx, 4xy, 7xy, Axy, Bxx, Cxx, Dxx, Fxx, Gxx, Mxy, Pxx, Qxy, Rxy, Sxx, Vxx, and of 0CC and Dn Kxx, Lxx, Nxy, Txy, echo notes and `&&`; Oxx and grooves; Wxx on the DPCM channel; Hxx, Ixx, Jxx and Wxx of the 5B, Hxx and Ixx of the VRC7. Exx is ignored, and so are Xxx and Yxx on the DPCM channel; the import says so.
- The 2A03 sweeps Hxx and Ixx: the chip bends the pitch 120 times a second, twice in each of FamiTracker's ticks, and on short notes that is a way to get two pitches out of one channel. A song that uses them runs at twice the engine clock. Voices without a sweep keep each step of their macros for two ticks (rate 1/2).
- Zxx on the DPCM channel as the volume control of triangle and noise that it is often used as: 7F makes them 7 dB quieter. After a sample the usual loudness counts again.
- Frames become patterns in the order in which they play; Bxx sets where the song loops. Frames that never play are kept as patterns outside the order.
- Linear pitch of 0CC and Dn, where slides and vibrato count in 1/32 semitones, the tuning of a whole song, and the levels of the chips that Dn saves.
- Tempo 0, which 0CC and Dn use for no tempo at all: a row is as many ticks as the speed says, and Fxx is always a speed.
- Speed and tempo: a speed for whole frames becomes the groove or slot grooves. Changes inside a frame, and tempos the tracker does not have, become row lengths.

Files from FamiTracker 0.3.5 on can be opened, and text exports of FamiTracker, 0CC and Dn. If something in a text is wrong, the message says in which line. Modules with the FDS are refused with a message. If a module has more than 16 channels with notes, those with the fewest notes are left out.

## Expert conversion

Four choices, each of them independent. The usual one changes nothing.

- **Samples as they are.** The song runs at 1920 steps a second (or the fastest multiple of its own clock below that), and the DPCM voice draws the sample: for every half millisecond the importer looks for the piece of a pulse wave, with its pitch, duty, phase and volume, that comes closest. With one voice the error is 10–20 dB below the sample, and most of it lies above 4 kHz; a second voice that draws what is left takes off another 5 dB. It should do for speech as well. It takes about 7 KB per second of sample, or twice that. Other voices keep every step for 32 ticks.
- **Rich waves.** A channel whose wave is no pulse gets up to four voices: triangle, VRC6 saw, N163 wavetables, VRC7, fast 5B envelopes, and the short noise mode, which is a tone and becomes one. Their pulses have the same pitch, and duties, volumes and phases that add up to the partials of the wave. The third partial of a triangle is at −19 dB; a square has it at −9.5, two pulses at −12, three at −16. Voices are handed out while there are any of the 16 left, first to what is heard most. The phases are only set after silence or with a new note of a chip that does the same; slides and volume changes move on without a click.
- **Envelopes with 8 steps per tick.** For VRC7 and 5B, which move by themselves between the ticks. The song runs at 480 Hz or more.
- **Up to 1024 macros**, so that hardly anything has to be shared. The other choices need it and switch it on.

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
- VRC7, N163 and 5B can be much louder than a 2A03. In such songs the loudest moment decides what a full macro volume is, so the balance stays and the 2A03 gets smaller numbers. On VRC7 and 5B the volume column shows how loud the sound is, because their own volumes are decibels.
- Every voice is as loud as in FamiTracker's mixer, within about 1 dB: VRC6 and MMC5 a little louder than the 2A03 pulses, and the noise pushed down by the triangle and the samples, which share its output.
- Noise above 32 kHz is played at 32 kHz and quieter. The short, metallic noise mode is played as ordinary noise, except with rich waves.
- After a loop, FamiTracker keeps effects from the end of the song (such as Pxx) that the first pass did not have. Here every pass sounds like the first.

`tests/text.mjs` writes modules as text the way Dn-FamiTracker does and compares both forms; with `TEXT=/path/to/modules` it does so with all modules in a folder. The [FamiTracker archive](https://github.com/LTVA1/famitracker-archive) was converted as a whole: all of its modules without the FDS open, in the usual way and with all expert choices.

Tests: `tests/driver.mjs` and `tests/chips.mjs` play random songs and compare every tick with what Dn-FamiTracker's own code wrote to the chips, and the FM patches with emu2413. `tests/import.mjs` builds modules byte by byte, converts them and plays the projects in the tracker, and so does `tests/expert.mjs` for the expert conversion.

## Import limits

Expert conversion can generate macros with up to 16,384 steps and a bank of up to 1,024 macros. Those projects require a tracker version that supports both larger limits. Use the ordinary conversion choices with older trackers.

The importer rejects malformed or duplicate blocks, out-of-range indices, input modules over 16 MiB, and excessively expensive conversions rather than accepting truncated or unbounded data. The standalone web converter also cancels a previous conversion when a new file is opened and times out stalled workers (one minute for ordinary options, five minutes for expert options).
