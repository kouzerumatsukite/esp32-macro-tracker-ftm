# The FamiTracker text export

*Export → FamiTracker text* in the tracker writes a song that **File → Import text** in Dn-FamiTracker, 0CC-FamiTracker or FamiTracker opens. Save it there as a module, and it is an ordinary one.

The tracker sends the song as it is played ([docs/plugins.md](https://github.com/kouzerumatsukite/esp32-macro-tracker/blob/main/docs/plugins.md)), so grooves, song slots, merged cells and release macros all arrive worked out. `exporter.mjs` turns that into notes, instruments and effects.

| In the tracker | In FamiTracker |
| --- | --- |
| A voice | One channel. A square voice whose volume never changes becomes the triangle; the others go to the two pulses, then to an expansion chip: VRC6 for up to 4 pulses, N163 for up to 10, and VRC6, N163 and MMC5 together for up to 14 |
| Noise in a macro | The noise channel. All voices share it, so the loudest of those that start together is heard |
| A macro | An instrument: volume, arpeggio, pitch, hi-pitch and duty sequences, with the loop. Notes that do the same share one |
| The pitch of a macro step | Whole semitones in the arpeggio sequence, the rest in the pitch sequence. A detune that stays is `Pxx` |
| Duty | The closest one of the chip: 4 on the 2A03, 8 on the VRC6, a pulse as a wave on the N163 |
| Macro volume, mixer volume | The 16 levels of the chip, by the same table as the importer. A song that is too loud for them is made quieter as a whole |
| The volume of a cell | The volume column |
| Row lengths | Speed and tempo, or `Fxx` where it changes |
| The end of a pattern, the loop | `D00`, `Bxx`, or `C00` if the song ends |

What gets lost: panning, and everything between the steps of duty, volume and pitch that a chip has.

## When a song does not fit

- A module holds **64 instruments**. If a song makes more different sounds, the ones that matter least play with the instrument that comes closest. Bends are the usual reason: FamiTracker counts them in steps of the chip, which are of another size on every note, so the same vibrato needs a sequence per note. If that would be heard, the export uses the *linear pitch* of Dn-FamiTracker, where it is the same everywhere. It then needs Dn-FamiTracker, and says so.
- A sequence holds **252 steps**. Longer ones that do not repeat stay on their last step.
- The clock is the one of the song up to 102 ticks a second. Above that the file runs at 60, and quick steps of macros are thinned out. If rows are too short for that, or if *Clock* says so, it runs faster with the tempo off, which 0CC and Dn can do.
- More than 128 frames need 0CC or Dn. More than 256 do not fit at all.

## Choices

| Choice | |
| --- | --- |
| Made for: *What the song needs* | The usual one |
| *Any FamiTracker, one chip* | One expansion chip at most, no linear pitch, 60 ticks a second |
| *Plain NES, no expansion* | Two pulses, triangle and noise. The quietest voices are left out |
| Clock: *Up to 240 ticks a second* | Keeps quick steps of macros |

## How it is checked

`tests/export.mjs` writes songs, reads the text back with the importer, and compares both tick by tick: pitch, loudness, duty and noise. The importer's reading of the text form follows `TextExporter.cpp` of Dn-FamiTracker. A song from a plain 2A03 module comes back the same, apart from rounding.
