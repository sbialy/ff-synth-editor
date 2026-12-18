# FF Synth Editor for tracker-ff 1.4.0

A patch editor for the synth engines of tracker-ff, the community firmware for the original Polyend Tracker. Shape a sound on your computer with the same engine code the Tracker runs, play it live from the computer keys or a MIDI keyboard and save it as a `.patch` file your Tracker loads.

This release matches tracker-ff 1.4.0. The page says so in its header.

## What is new since the release for tracker-ff 1.2.0

### All 19 engines of tracker-ff 1.4.0

- built into the firmware: ACD, FAT, VAP, WTFM and PERC
- card plugins: CHIP, FM4, JU6, D-Type, CS-Type, A-Type, T-Type, 8-Type, Hand-Type, B-Type and Arc-Type
- the FF-engines PHZ, Pluck and ALCO

ALCO is new. Its wave file mode (A File, B File) plays the curated wave set the firmware release carries in the card's Waves folder (143 AKWF-FREE single cycle waves, CC0, bundled with the editor in `public/waves`, also on the static site). The two controls list the wave names, never numbers: Sine for no file, the file name for a wave, Missing for a number past the list and `? name` for a patch that stores a path the set does not have (the stored name is kept). A patch keeps the wave path it stores (field 101) on load and save, picking a wave in the editor writes its path next to the value. With no readable wave set the two controls are not listed. A control is greyed (it keeps showing its stored wave) while its oscillator is any type but Wave. Randomize picks a wave for an oscillator whose type is Wave after the roll, unless that control is locked: the same seed, Amount and settings give the same waves again.

34 ALCO presets (pads, leads, basses, one of each type and three paraphonic chord presets) come with the editor and are always in the **Stock** list of the Patch box, next to the bundled default patches, whatever folder is set. The stock list is read-only: open a stock patch, change it and Save, it goes into your Folder (the card). The online editor has the bundled defaults only. In Chrome and Edge on the desktop it also has a **Choose folder** button: pick the SD card (or its Patches folder) and Save writes `Patches/<ENGINE>/<name>.patch` straight onto it, after a question when the file exists. Other browsers keep the download.

### Chords on ACD and JU6

ACD has three new controls at the end of its list: Chord Mode, Chord and Strum. JU6 has Chord Mode, Chord, Voicing and Strum in a new Chord section. The new controls start at off (Chord Mode 0, Strum 0), so patches made before keep their sound. A factory ACD patch saved again gets the three new values, as on the Tracker, so the file is no longer byte for byte the original.

### Voices

In tracker-ff 1.4.0 the Voices row of the Instrument Parameters page tops out at 4 for every engine, as in 1.3.0, and playback sounds at most 4. PERC and T-Type play one voice. Only the Synth play page gives a part up to 8. An instrument saved with 5 to 8 voices (a 1.4.0 test build) shows and plays as 4, the file keeps its number. With Strict (match my Tracker) the editor holds each engine to that number, without Strict 5 to 8 stay an editor only preview.

### Macro depth: Add or Scale

tracker-ff 1.4.0 saves how a macro moves its targets in the patch. **Add** adds the depth to the value and stops at the end of the range (how every earlier patch works). **Scale** scales the depth to the room that is left, so a macro never runs into the end early. The switch sits above the macros. Older patches open as Add, a new patch starts as Scale, as on the Tracker.

### The master insert slots

Glue joins Dirt, Tape, Lo-Fi, BBD, Phaser, Console and Tube. Its Makeup reads Auto at the bottom of its range, as the Tracker shows it.

## Plugin files changed since tracker-ff 1.2.0

Copy these to the card again. Every other `.plg` is the same file as in 1.2.0.

| Plugin | 1.2.0 | 1.4.0 |
| --- | --- | --- |
| CHIP | built into the firmware | 1.1.1 (new plugin) |
| JU6 | 1.0.0 | 1.1.0 |
| CS-Type | 1.0.0 | 1.0.1 |
| Pluck | 1.0.0 | 1.1.0 (the file the 1.2.0 release zip already shipped) |
| ALCO | - | 1.1.1 (new) |
| Glue (insert) | - | 1.0.0 (new) |

The `.json` manifests next to them were re-issued for every set, the plugin code in them is unchanged where the table above does not list it.

## Editor changes after the first 1.4.0 release

### OXIDE

OXIDE joins the engine list in the Polyend open source group next to CHIP. It is a tape style sample oscillator with wow and flutter into a diode filter. Its Tape File parameter lists None, the bundled waves and the WAV files of your SD card: Choose folder reads the card's Waves folder and the sample folder in Chrome and Edge, and the WAV button picks one file in any browser. A picked file is stored in the patch with its path, so a saved patch finds its file again. With no file the engine plays its own oscillator. The module is fetched with the other modules when the site is built.

### Smaller changes

- Closing or reloading the tab asks first while there are unsaved edits.
- A failed start of the static site (a dropped connection or a 404 on a start file) is tried again on the next request and a good start is kept.
- Save refuses a patch name with a character a FAT card cannot hold (* ? " < > |).
- The local server starts its host again on the next request after the host exited.
