# FamiTracker importer for ESP32 Macro Tracker

A plugin for [ESP32 Macro Tracker](https://kouzerumatsukite.github.io/esp32-macro-tracker/) that opens FamiTracker modules (`.ftm`, `.0cc`, `.dnm`, and the text export, `.txt`) with 2A03, VRC6, VRC7, MMC5, N163 and Sunsoft 5B. It also opens **NSF files** (`.nsf`, `.nsfe`), the finished songs of any NES music tool, with all these chips and the FDS. And it writes songs of the tracker as FamiTracker text.

**[Open the importer's own page](https://kouzerumatsukite.github.io/esp32-macro-tracker-ftm/)** to convert a module without the tracker.

## Expert conversion

The usual conversion gives a small project with one voice per channel. In the tracker, **Open → Expert conversion** has more, all of it off until you choose it: drum samples as they are, richer waves from up to four voices, and finer envelopes. What they do is in [docs/conversion.md](docs/conversion.md#expert-conversion). It needs a tracker with [huge macros](https://github.com/kouzerumatsukite/esp32-macro-tracker/blob/main/docs/huge-macros.md); an older one just does not show the choices.

## Text exports

FamiTracker, 0CC and Dn can write a module as text (*File → Export text*), and other programs and people can write such a text too. The importer reads it into the same module as the binary form, so it sounds the same. It is known by its first line, `# FamiTracker text export`, whatever the file is called.

## NSF files

An NSF holds the program that plays the song, not its notes. The importer runs that program on a small console of its own, listens to the chips, and works out rows, notes, macros and the loop. How, and what it can not know, is in [docs/nsf.md](docs/nsf.md).

## Back to FamiTracker

**Export → FamiTracker text** in the tracker writes a `.txt` for *File → Import text* in Dn-FamiTracker, 0CC or FamiTracker. What becomes of voices, macros and volumes, and what does not fit, is in [docs/export.md](docs/export.md).

## How the tracker finds it

The tracker looks for `plugin.json` in the folder `esp32-macro-tracker-ftm` next to its own, so both only have to be on the same GitHub Pages account:

```
https://kouzerumatsukite.github.io/esp32-macro-tracker/
https://kouzerumatsukite.github.io/esp32-macro-tracker-ftm/
```

There is nothing to build. In the settings of this repository, under Pages, choose *Deploy from a branch*, `main`, `/ (root)`.

The two are separate programs. The tracker starts `importer.mjs` in a Web Worker, sends it the file, and gets an ordinary project back, the same data as in a project file. The messages are described in the tracker's `docs/plugins.md`.

## Files

- `importer.mjs` — all of the importer, without dependencies: a Web Worker, and a library for Node
- `exporter.mjs` — the same kind of file for the text export
- `plugin.json` — what the tracker needs to know. `extensions` and `start` are the files it opens, and `exports` the ones it writes; the tracker follows them by itself
- `index.html` — the page for converting without the tracker
- `examples/` — songs that were made in FamiTracker, as project files. The tracker shows them in Examples while this plugin is there
- `tools/convert.mjs` — `node tools/convert.mjs MODULE.ftm OUT.esptm [song number] [samples=wave layers=3 steps=fine macros=many]`
- `tools/export.mjs` — `node tools/export.mjs PROJECT.esptm OUT.txt [target=plain|nes] [clock=fast]`
- `docs/conversion.md`, `docs/nsf.md` and `docs/export.md` — what is converted, and how
- `tests/` — `driver.mjs` and `chips.mjs` compare the driver with recordings of the real one; the others need a clone of the tracker next to this one, or `TRACKER=/path/to/esp32-macro-tracker`

```sh
node --test tests/*.mjs
```

## License

Copyright (C) 2026 Kouzerumatsukite

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. It comes without any warranty. See [LICENSE](LICENSE).

The importer behaves like the channel handlers and the mixer of Dn-FamiTracker. It was written in JavaScript in 2026 with their source code at hand, and compared with them tick by tick:

- [Dn-FamiTracker](https://github.com/Dn-Programming-Core-Management/Dn-FamiTracker), Copyright (C) 2020-2026 D.P.C.M., GPL version 3 or later
- 0CC-FamiTracker, Copyright (C) 2014-2018 HertzDevil, GPL version 2 or later
- FamiTracker, Copyright (C) 2005-2020 Jonathan Liss, GPL version 2 or later
- The envelopes of the FM voices follow [emu2413](https://github.com/digital-sound-antiques/emu2413), Copyright (c) 2001-2019 Mitsutaka Okazaki, MIT License ([NOTICE.md](NOTICE.md)), with the VRC7 patches that Nuke.YKT read from the chip

**The songs in `examples/` are not covered by this license.** *Tsukite the Bananafox* and *Adventure's Began* are by Kouzerumatsukite, Copyright (C) 2021-2023, all rights reserved. Please ask before you use them somewhere else.

A project made from your own module is as much yours as the module.
