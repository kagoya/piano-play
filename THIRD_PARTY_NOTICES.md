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

## MediaPipe Face Landmarker

The app includes [MediaPipe Tasks Vision 1.5.0](https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-1.5.0.tgz) from Google. The following files were renamed and are otherwise unmodified.

- `vision_bundle.js` → `mp-vision.js`
- `wasm/vision_wasm_internal.js` → `mp-wasm.js`
- `wasm/vision_wasm_internal.wasm` → `mp-vision.wasm`

The unmodified [Face Landmarker float16 model, version 1](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task) is distributed as `face_landmarker.task`. See the [model card](https://huggingface.co/litert-community/MediaPipe-FaceLandmarker), [Apache License 2.0](./MEDIAPIPE_LICENSE.txt) and [third-party notices](./MEDIAPIPE_NOTICE.txt).

The runtime and model are cached locally. Camera frames are processed on the device. The app restricts network connections to its own origin and the dedicated inference worker limits fetches to the packaged model and WebAssembly file.
