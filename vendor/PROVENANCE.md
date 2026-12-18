# Vendored sources

Copied verbatim by scripts/vendor.sh, read with git archive from the release tag of tracker-ff (or a pre-release commit, marked rc below) and from
the module repository tag that the firmware pins in engines/external.lock.json (never from a working tree).
From tracker-ff 1.4.0 on, the firmware tree builds in five engines (ACD FAT VAP WTFM PERC). CHIP and the ten OpenTracker 3.x module engines are card
plugins whose source is in sbialy/tracker-engines-os: their engine tables and DSP (synth-open/engine_<id>.cpp, synth-open/chip_voice.cpp, synth-open/ot-synths/)
come from that repository at the pinned commit and are compiled into the editor's host. vendor.sh checks that the SDK files that repository vendors
equal the firmware's.
The sources of PHZ, PLK and ALCO are not copied: they are our own and not published. They run as runtime wasm modules (modules.lock.json).
The only edits are the hunks of scripts/shim.patch (applied after the copy, header of that file): the held-note registry
(SynthParams::held) with Poly 1 note priority and two EngineDef fields for it (A-Type), the shim voice records lifted from 4 to 8
(open::kEditorMaxVoices, a computer-only preview, the firmware cap stays in EngineDef::maxVoices) and open::voicesHeld(). The CHIP voice storage
of a 64 bit host needs no edit from 1.4.0 on (ChiptuneSynthVoice.h sizes it off __arm__). Everything else is byte for byte the source. vendor/FIRMWARE.json is generated (pin, commit, engine set, the sources to compile).
vendor/ot3 holds only the OpenTracker module manifests (module.toml, flash and CPU budgets), see vendor/ot3/PROVENANCE.md.
Licence of the tracker-ce parts: upstream (polyend/tracker-ce) replaced PolyForm Noncommercial 1.0.0 with Polyend additional permissions by the MIT License with a Wholesale Commercial
Clone Restriction on 2026-11-03 (commit 9cc7aae). tracker-ff carries the new text from 1.1.0 on, vendor/poly/LICENSE-tracker-ce-MIT-clone-restriction is that LICENSE file byte for byte.

- firmware: tracker-ff 1.4.0
- tag: tracker-ff-v1.4.0 (tag object 3ecee342cf9cf61ff97cf02544981c2c546a7308)
- commit: 37bb158492f95a54dd710476d17677fc57559657 (2026-11-18)
- built into the firmware: ACD FAT VAP WTFM PERC
- plugin engines: CHIP JU6 FM4 DTYPE CSTYPE ATYPE TTYPE 8TYPE HANDTYPE BTYPE ARCTYPE PHZ PLK ALCO, and OXIDE added by scripts/firmware-overlay.py (a run time module of tracker-engines-os v1.6.1, nothing of it is vendored)
- plugin engines that engine_list.h does not list (added at run time with the numbers of engines/engines.json): ALCO
- release image: ACD FAT VAP WTFM PERC CHIP JU6 PHZ FM4 DTYPE CSTYPE ATYPE TTYPE 8TYPE HANDTYPE BTYPE ARCTYPE PLK ALCO
- module engines: JU6 FM4 BTYPE DTYPE CSTYPE ATYPE TTYPE 8TYPE HANDTYPE ARCTYPE CHIP from sbialy/tracker-engines-os v1.4.0 (commit b6060d47db8b0b7e2ec52e457b0872ec70dd9440)
- SDK files of sbialy/tracker-engines-os v1.4.0 (sdk/files/) that differ from the firmware's (the editor compiles against the firmware's): core/config/config.h core/synth/engines/ChiptuneSynthVoice.cpp core/synth/engines/ChiptuneSynthVoice.h synth-open/open_engine.h synth-open/plug/emu_plug.py synth-open/plug/plug_abi.h synth-open/plug/strum_ramp.h synth-open/plug/synth_plug.h
- closed source: PHZ PLK ALCO are runtime modules, built from ff-engines engines-v1.4.3 (commit 41955dbf3e2d1ef919da9dc564b7761546778b9f). Their source is not in this repository and not copied here

Contents of vendor/poly:

| Path | Origin | Licence |
|---|---|---|
| synth-open/*.cpp *.h (shim, codec, engine tables of the five built in) | tracker-ff synth-open | Polyend Tracker Community Edition License (MIT License with Wholesale Commercial Clone Restriction): LICENSE-tracker-ce-MIT-clone-restriction (the tag's LICENSE, unchanged) |
| synth-open/engine_{ju6,fm4,dtype,cstype,atype,ttype,eight,hand,btype,arc}.cpp | sbialy/tracker-engines-os v1.4.0 src/synth-open/ | MIT: LICENSE-OpenTracker-synths-MIT |
| synth-open/engine_chip.cpp, chip_voice.cpp (CHIP) | sbialy/tracker-engines-os v1.4.0 src/synth-open/, Polyend's open Chiptune voice (tracker-ce core/synth/engines/ChiptuneSynthVoice.cpp) restructured for the plugin, engine_chip.cpp follows its createMetadata | Polyend Tracker Community Edition License: LICENSE-tracker-ce-MIT-clone-restriction (the hosting code in engine_chip.cpp is our own, MIT, same file) |
| synth-open/chip_share.h (CHIP) | sbialy/tracker-engines-os v1.4.0 src/synth-open/, our own, no upstream counterpart | MIT, Copyright (c) 2026 sbialy (tracker-ff) |
| synth-open/ot/ | OpenTracker (https://github.com/sandlbn/polyend-tracker-re): 2.x commit 927b1516385e, except audio/synth_engine.h, bbd_chorus.h and the chip, fm and va DSP headers from the 3.x branch v3_fixes | Apache-2.0: LICENSE-OpenTracker-Apache-2.0, files keep their provenance line |
| synth-open/ot-synths/ | opentracker-synths (https://github.com/opentracker-fw/opentracker-synths) commit eb150a5f741b, as shipped in sbialy/tracker-engines-os v1.4.0 | MIT: LICENSE-OpenTracker-synths-MIT |
| (no PHZ, PLK or ALCO source) | PHZ, PLK and ALCO are runtime modules built from their own repository (ff-engines, source not published), see modules.lock.json | proprietary freeware (LICENSE.md that ships with the modules), Apache-2.0 for the VAP derived voice skeleton of PHZ |
| synth/include/PolySynth/ (headers only) | tracker-ff | as the shim |
| util/include/PolyUtil/misc.h | tracker-ff | as the shim |
| util/3rdparty/boost, tiny (header closure only) | Boost 1.80.0, tiny::optional | Boost Software License 1.0: LICENSE-Boost-1.0 |
| core/synth/engines/ChiptuneSynthVoice.h | tracker-ff, the open Chiptune engine (CHIP), the header chip_voice.cpp builds against | as the shim |
| util/3rdparty/fmt (headers and format.cc) | {fmt} as shipped in tracker-ff | MIT: LICENSE-fmt-MIT.rst |

The closed libraries synth/lib/*.a are not copied and not linked.

Copyright (c) 2020-2026 Polyend Sp. z o.o. and Polyend Tracker Community Edition Contributors (https://github.com/polyend/tracker-ce), MIT License with Wholesale Commercial Clone Restriction, text in vendor/poly/LICENSE-tracker-ce-MIT-clone-restriction
