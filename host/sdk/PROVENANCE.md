# host/sdk

`plug_abi.h` and `plug_wasm.h` are the public plugin SDK headers of the firmware (`synth-open/plug/` of tracker-ff). They are copied here by
hand for the runtime module build (scripts/build-wasm.ts). When vendor/ moves to a release that ships `synth-open/plug/`,
vendor.sh copies them and this folder goes away. test/modules.test.ts checks the copies against the module manifests' ABI.

ABI 1.4 (tracker-ff 1.4.0, tag tracker-ff-v1.4.0): `plug_abi.h` is PLUG_ABI_MAJOR 1, PLUG_ABI_MINOR 4, PLUG_HOST_LEVEL 2 (host->query
answers PLUG_EXT_FILES, the card file service ALCO's wave mode File uses) and is byte for byte `vendor/poly/synth-open/plug/plug_abi.h` of that pin.
The editor's wasm host answers host->query(PLUG_EXT_FILES) (host/modules.cpp): the files service is the curated wave set the editor bundles (public/waves, handed over with ffm_waves_load), every other extension still answers NULL. Note: the SDK copy in
`sbialy/tracker-engines-os` v1.4.0 (sdk/files/) still differs from the firmware in 8 files and its sdk/VERSION says abi 1.2, the editor compiles
against the firmware's copy.

Licence: `plug_abi.h` and `plug_wasm.h` are MIT, Copyright (c) 2026 sbialy (tracker-ff), the text of `synth-open/plug/LICENSE` of tracker-ff-v1.2.0 is `LICENSE-tracker-ff-plug-sdk-MIT` next to them. `plug_rt_wasm.c` is the wasm twin of `plug_rt.c` of that SDK and states no licence of its own in its header.
