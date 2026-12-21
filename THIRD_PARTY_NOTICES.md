# Piano recording attribution

This application includes individual piano-note recordings from **Salamander Grand Piano v3** by **Alexander Holm**, licensed under the **Creative Commons Attribution 3.0 Unported (CC BY 3.0)** license.

- Author: Alexander Holm
- Instrument: Yamaha C5 grand piano
- Original collection: https://archive.org/details/SalamanderGrandPianoV3
- Author / license reference: https://github.com/sfzinstruments/SalamanderGrandPiano
- MP3 distribution used: https://github.com/Tonejs/audio/tree/master/salamander
- License: https://creativecommons.org/licenses/by/3.0/
- Legal code: https://creativecommons.org/licenses/by/3.0/legalcode

The 30 MP3 files (A0 through C8 in minor thirds) are bundled without audio modification in `piano.bank`. A small JSON index and binary header were added for offline distribution. The app repitches the nearest recording by at most one semitone within the piano range and applies note velocity and release envelopes during playback. The included recording files remain under CC BY 3.0. No endorsement by the author is implied.

These are generic recordings of single piano keys. They do not contain the user's scores, song performances, lyrics, or private library.

## Pako

`pako-inflate.js` includes the inflate-only distribution of pako 1.0.11, with a local ES module adapter. Copyright (C) 2014–2017 Vitaly Puzrin and Andrei Tuputcyn, MIT license. The full notice is included in [PAKO_LICENSE.txt](./PAKO_LICENSE.txt). Source: https://github.com/nodeca/pako

This dependency reads the existing MuseScore ZIP file locally to obtain meter and tempo for count-in. No library CDN or server API is used during operation.
