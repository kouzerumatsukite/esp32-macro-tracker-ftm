# NSF files

An NSF is not a module. It is the program that plays a song on a NES or Famicom, and it only says where to begin. So the importer has a small console in it: it runs that program, writes down what every sound chip does in each tick, and works out the notes from that. Files made with any tool can be opened, also those from before FamiTracker. `.nsf`, NSF2 and `.nsfe` are known by their first characters.

## The console

- A 6502 with its undocumented instructions, banks, and the extra memory of the FDS and MMC5
- 2A03: pulses with sweep, envelope and length counter, triangle with its linear counter, noise, samples; also the trick with `$4017` that bends a pulse without a click
- VRC6, MMC5, N163 (any number of channels), VRC7, 5B and FDS, also several at once. What they sound like as pulses is the same as for modules, see [conversion.md](conversion.md). The FDS gets the pulse that comes closest to its wave; its modulation bends the pitch, but does not change the sound
- The chips are looked at once per tick, right after the program has run

## From sound to song

- **The end.** When the memory of the console is the same as it was before, everything from there on is known, so that is the loop. Programs that never come back to the same state are heard for up to 16 minutes, and the importer looks for the place where the sound repeats, exactly or nearly. Six seconds of silence are an end. A song that really never repeats is cut after 8 minutes.
- **Rows.** Everything that begins (a sound after silence, a louder one, a new strike with a new pitch) begins a row. The importer looks for the row lengths that explain this with the fewest rows, so a tempo of 6, 7, 6, 7 ticks comes back as that.
- **Notes.** A new pitch without a strike is a note if it stays, and part of an arpeggio if it does not. Slides and vibratos belong to the macro.
- **Macros.** Each note has a macro that plays what was heard, relative to the note. Notes that sound the same share one, also if one of them ends earlier. A project usually has up to 256; if that would be heard, it gets up to 1024 by itself.
- **Patterns.** The length that lets most patterns come back is used, and equal ones are kept once.

What can not be known: names, and how the composer wrote it. Two channels may be one instrument with an echo, and a delayed note may be a row of its own.

Not converted: samples that the program writes by hand to `$4011` (few songs do that), and tones below 19 Hz.

## How it is checked

`tests/nsf.mjs` writes a small program of its own and compares what the project plays tick by tick, tries the processor, and programs that hang or stop. The importer was also run over the first song of 1,464 NSF files from the Famicompo contests of 2003 to 2019, and every project was compared with what the console had heard: 1,459 could be converted. That does not show that the console itself is right, so songs that exist both as a module and as an NSF were compared too.
