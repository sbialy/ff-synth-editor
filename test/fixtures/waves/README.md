ALCO patches written by the firmware's own codec: the editor's saved ALCO Init patch decoded by decodePatch and written again by encodePatch of tracker-ff
branch waves-curated (47297011, synth-open/open_patchio.cpp, the call synth-open/tools/wave_ref_compat_test.cpp makes for its field 101 cases). Engine id 0x8E,
74 values (ALCO 1.1.1 layout), A Wave = Wave (10), A Level 1, otherwise Init:

- plain.patch    no wave reference: no field 101
- ref.patch      A File 5 with the path AKWF_0451.wav (index 5), B File 0 with the subfolder path AKWF_0004/AKWF_0151.wav (index 0)
- missing.patch  A File 7 with the path AKWF_gone.wav (index 7), a file the bundled set does not have

test/waves.test.ts loads each one and saves it again: the bytes must be the same.
